import asyncio
import hashlib
import re
import secrets
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, EmailStr, Field, field_validator

from app.database import db, parse_object_id
from app.routers.auth import get_current_owner
from app.routers.bookings import public_booking
from app.timeutil import IST, as_utc_naive, iso_z, to_ist, utcnow

router = APIRouter()

REPORT_BOOKING_CAP = 2000
DIRECTORY_SCAN_CAP = 5000


def _parse_month_bounds(month: str) -> tuple[datetime, datetime]:
    try:
        year_s, month_s = month.split("-")
        year, month_n = int(year_s), int(month_s)
        if month_n < 1 or month_n > 12 or len(year_s) != 4:
            raise ValueError("bad month")
        start_ist = datetime(year, month_n, 1, tzinfo=IST)
    except Exception as error:
        raise HTTPException(status_code=400, detail="Invalid month") from error
    if month_n == 12:
        end_ist = datetime(year + 1, 1, 1, tzinfo=IST)
    else:
        end_ist = datetime(year, month_n + 1, 1, tzinfo=IST)
    return as_utc_naive(start_ist), as_utc_naive(end_ist)


def _payment_taken(booking: dict) -> bool:
    return booking.get("payment_status") in ("collected", "paid")


def _money_due(booking: dict, now: datetime | None = None) -> bool:
    now = now or utcnow()
    status = booking.get("status")
    if status not in ("confirmed", "done"):
        return False
    if _payment_taken(booking):
        return False
    if status == "done":
        return True
    start = booking.get("start_at")
    if start is None:
        return False
    return as_utc_naive(start) <= now


def _amount(booking: dict) -> int:
    try:
        return int(booking.get("price_snapshot") or 0)
    except (TypeError, ValueError):
        return 0


def _summarize_bookings(bookings: list[dict]) -> dict:
    now = utcnow()
    visible = [booking for booking in bookings if booking.get("status") != "cancelled"]
    taken_bookings = [booking for booking in visible if _payment_taken(booking)]
    due_bookings = [booking for booking in visible if _money_due(booking, now)]
    at_salon = sum(_amount(booking) for booking in taken_bookings if booking.get("payment_status") == "collected")
    online = sum(_amount(booking) for booking in taken_bookings if booking.get("payment_status") == "paid")
    return {
        "taken": at_salon + online,
        "at_salon": at_salon,
        "online": online,
        "still_due": sum(_amount(booking) for booking in due_bookings),
        "done_count": sum(1 for booking in visible if booking.get("status") == "done"),
        "no_show_count": sum(1 for booking in visible if booking.get("status") == "no_show"),
        "cancelled_count": sum(1 for booking in bookings if booking.get("status") == "cancelled"),
        "visit_count": len(visible),
    }


def _ist_date_key(value) -> str | None:
    if value is None:
        return None
    return to_ist(value).strftime("%Y-%m-%d")


def _directory_search_clause(directory_type: str, needle: str) -> dict | None:
    text = needle.strip()
    if not text:
        return None
    pattern = re.escape(text)
    regex = {"$regex": pattern, "$options": "i"}
    if directory_type == "salons":
        return {"$or": [{"name": regex}, {"area": regex}, {"address": regex}]}
    return {"$or": [{"name": regex}, {"email": regex}]}


def _shift_month_key(month: str, delta: int) -> str:
    year_s, month_s = month.split("-")
    year, month_n = int(year_s), int(month_s)
    index = (year * 12 + (month_n - 1)) + delta
    year = index // 12
    month_n = (index % 12) + 1
    return f"{year:04d}-{month_n:02d}"


def _invite_status(invite: dict, now: datetime | None = None) -> str:
    now = now or utcnow()
    if invite.get("used_at"):
        return "used"
    if invite.get("revoked_at"):
        return "revoked"
    expires_at = invite.get("expires_at")
    if expires_at is not None and as_utc_naive(expires_at) < now:
        return "expired"
    return "open"


async def _record_admin_action(
    admin: dict,
    action: str,
    *,
    entity_type: str,
    entity_id: str | None = None,
    summary: str,
    detail: dict | None = None,
):
    await db.admin_audit.insert_one({
        "action": action,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "summary": summary,
        "detail": detail or {},
        "actor_id": str(admin.get("_id")),
        "actor_email": admin.get("email"),
        "created_at": utcnow(),
    })


class SalonInviteCreate(BaseModel):
    email: EmailStr
    expires_in_days: int = Field(default=14, ge=1, le=30)


class RefundCompletion(BaseModel):
    refund_reference: str = Field(min_length=1, max_length=120)

    @field_validator("refund_reference")
    @classmethod
    def clean_refund_reference(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Refund reference cannot be blank")
        return value


class SalonReviewRequest(BaseModel):
    reason: str = Field(min_length=5, max_length=500)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value):
        value = value.strip()
        if len(value) < 5:
            raise ValueError("Explain what the salon needs to update")
        return value


async def require_admin(owner=Depends(get_current_owner)):
    if not owner.get("is_admin"):
        raise HTTPException(status_code=403, detail="Admin access required")
    return owner


@router.get("/admin/dashboard")
async def admin_dashboard(_admin=Depends(require_admin)):
    salon_scope = {"is_demo": {"$ne": True}}
    pending_query = {
        **salon_scope,
        "review_status": "pending",
        "is_active": False,
    }
    (
        pending_salons,
        refunds_due,
        support_open,
        salons_onboarded,
        salons_live,
        salons_pending_review,
        owner_emails,
        customer_emails,
    ) = await asyncio.gather(
        db.salons.find(pending_query).sort("created_at", 1).to_list(100),
        db.bookings.find({"payment_status": "refund_due"}).sort("updated_at", 1).to_list(100),
        db.support_requests.find({"status": "open"}).sort("created_at", 1).to_list(100),
        db.salons.count_documents(salon_scope),
        db.salons.count_documents({**salon_scope, "is_active": True}),
        db.salons.count_documents(pending_query),
        db.owners.count_documents({
            "deleted_at": None,
            "is_demo": {"$ne": True},
            "email": {"$ne": None},
        }),
        db.users.count_documents({
            "deleted_at": None,
            "email": {"$ne": None},
        }),
    )

    salons = []
    for salon in pending_salons:
        owner = None
        try:
            owner = await db.owners.find_one({
                "_id": parse_object_id(str(salon.get("owner_id", ""))),
            })
        except HTTPException:
            pass
        salons.append({
            "id": str(salon["_id"]),
            "name": salon.get("name", ""),
            "area": salon.get("area", ""),
            "address": salon.get("address", ""),
            "owner_email": owner.get("email") if owner else None,
            "created_at": iso_z(salon.get("created_at")) if salon.get("created_at") else None,
        })

    refunds = []
    for booking in refunds_due:
        salon = None
        try:
            salon = await db.salons.find_one({
                "_id": parse_object_id(str(booking.get("salon_id", ""))),
            })
        except HTTPException:
            pass
        refunds.append({
            "id": str(booking["_id"]),
            "reference": booking.get("reference"),
            "customer_name": booking.get("customer_name"),
            "customer_phone": booking.get("customer_phone"),
            "salon_name": salon.get("name") if salon else None,
            "amount_inr": booking.get("price_snapshot", 0),
            "razorpay_payment_link_id": booking.get("razorpay_payment_link_id"),
            "updated_at": iso_z(booking.get("updated_at")) if booking.get("updated_at") else None,
        })
    support_requests = []
    for item in support_open:
        support_requests.append({
            "id": str(item["_id"]),
            "category": item.get("category"),
            "category_label": item.get("category_label") or item.get("category"),
            "name": item.get("name"),
            "email": item.get("email"),
            "booking_reference": item.get("booking_reference"),
            "message": item.get("message"),
            "created_at": iso_z(item.get("created_at")) if item.get("created_at") else None,
        })

    return {
        "metrics": {
            "salons_onboarded": salons_onboarded,
            "salons_live": salons_live,
            "salons_pending_review": salons_pending_review,
            "owner_emails": owner_emails,
            "customer_emails": customer_emails,
            "support_open": len(support_requests),
        },
        "pending_salons": salons,
        "refunds_due": refunds,
        "support_requests": support_requests,
    }


@router.get("/admin/directory/{directory_type}")
async def admin_directory(
    directory_type: Literal["salons", "owners", "customers"],
    status: Literal["live", "pending"] | None = None,
    q: str | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    _admin=Depends(require_admin),
):
    if status and directory_type != "salons":
        raise HTTPException(status_code=400, detail="Status filters are only available for salons")
    if q is not None and len(q) > 80:
        raise HTTPException(status_code=400, detail="Search is too long")

    if directory_type == "salons":
        query: dict = {"is_demo": {"$ne": True}}
        if status == "live":
            query["is_active"] = True
        elif status == "pending":
            query.update({"review_status": "pending", "is_active": False})
        collection = db.salons
    elif directory_type == "owners":
        query = {
            "deleted_at": None,
            "is_demo": {"$ne": True},
            "email": {"$ne": None},
        }
        collection = db.owners
    else:
        query = {"deleted_at": None, "email": {"$ne": None}}
        collection = db.users

    search = _directory_search_clause(directory_type, q or "")
    if search:
        query = {"$and": [query, search]}

    total, records = await asyncio.gather(
        collection.count_documents(query),
        collection.find(query).sort("created_at", -1).skip(offset).limit(limit).to_list(limit),
    )
    items = []
    for record in records:
        created_at = iso_z(record.get("created_at")) if record.get("created_at") else None
        if directory_type == "salons":
            owner = None
            try:
                owner = await db.owners.find_one({
                    "_id": parse_object_id(str(record.get("owner_id", ""))),
                })
            except HTTPException:
                pass
            is_active = bool(record.get("is_active"))
            review_status = record.get("review_status")
            if is_active:
                display_status = "live"
            elif review_status:
                display_status = review_status
            else:
                display_status = "inactive"
            items.append({
                "id": str(record["_id"]),
                "name": record.get("name", ""),
                "area": record.get("area", ""),
                "address": record.get("address", ""),
                "status": display_status,
                "is_active": is_active,
                "owner_name": owner.get("name") if owner else None,
                "owner_email": owner.get("email") if owner else None,
                "created_at": created_at,
            })
        else:
            items.append({
                "id": str(record["_id"]),
                "name": record.get("name", ""),
                "email": record.get("email"),
                "phone": record.get("phone"),
                "account_type": (
                    "Admin" if directory_type == "owners" and record.get("is_admin")
                    else "Salon owner" if directory_type == "owners"
                    else "Customer"
                ),
                "created_at": created_at,
            })

    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.get("/admin/salons/{salon_id}")
async def admin_salon_detail(salon_id: str, _admin=Depends(require_admin)):
    salon = await db.salons.find_one({"_id": parse_object_id(salon_id), "is_demo": {"$ne": True}})
    if not salon:
        raise HTTPException(status_code=404, detail="Salon not found")

    owner = None
    try:
        owner = await db.owners.find_one({"_id": parse_object_id(str(salon.get("owner_id", "")))})
    except HTTPException:
        pass

    month_key = to_ist(utcnow()).strftime("%Y-%m")
    start_utc, end_utc = _parse_month_bounds(month_key)
    bookings = await db.bookings.find({
        "salon_id": str(salon["_id"]),
        "start_at": {"$gte": start_utc, "$lt": end_utc},
    }).sort("start_at", -1).to_list(REPORT_BOOKING_CAP)
    recent = await db.bookings.find({
        "salon_id": str(salon["_id"]),
    }).sort("start_at", -1).to_list(20)

    is_active = bool(salon.get("is_active"))
    review_status = salon.get("review_status")
    if is_active:
        display_status = "live"
    elif review_status:
        display_status = review_status
    else:
        display_status = "inactive"

    return {
        "salon": {
            "id": str(salon["_id"]),
            "name": salon.get("name", ""),
            "area": salon.get("area", ""),
            "address": salon.get("address", ""),
            "status": display_status,
            "review_status": review_status,
            "review_note": salon.get("review_note"),
            "is_active": is_active,
            "created_at": iso_z(salon.get("created_at")) if salon.get("created_at") else None,
            "approved_at": iso_z(salon.get("approved_at")) if salon.get("approved_at") else None,
        },
        "owner": {
            "id": str(owner["_id"]) if owner else None,
            "name": owner.get("name") if owner else None,
            "email": owner.get("email") if owner else None,
        },
        "month_key": month_key,
        "month_summary": _summarize_bookings(bookings),
        "recent_bookings": [public_booking(booking) for booking in recent],
    }


@router.get("/admin/reports")
async def admin_reports(
    month: str = Query(..., min_length=7, max_length=7),
    _admin=Depends(require_admin),
):
    start_utc, end_utc = _parse_month_bounds(month)
    salons = await db.salons.find({"is_demo": {"$ne": True}}).to_list(DIRECTORY_SCAN_CAP)
    salon_ids = {str(salon["_id"]) for salon in salons}
    salon_names = {str(salon["_id"]): salon.get("name", "") for salon in salons}

    bookings = await db.bookings.find({
        "start_at": {"$gte": start_utc, "$lt": end_utc},
    }).sort("start_at", 1).to_list(REPORT_BOOKING_CAP)
    scoped = [booking for booking in bookings if str(booking.get("salon_id", "")) in salon_ids]

    summary = _summarize_bookings(scoped)

    by_day: dict[str, list] = {}
    by_salon: dict[str, list] = {}
    for booking in scoped:
        day_key = _ist_date_key(booking.get("start_at"))
        if day_key:
            by_day.setdefault(day_key, []).append(booking)
        salon_id = str(booking.get("salon_id", ""))
        by_salon.setdefault(salon_id, []).append(booking)

    days = []
    for day_key in sorted(by_day.keys(), reverse=True):
        day_summary = _summarize_bookings(by_day[day_key])
        days.append({
            "date": day_key,
            **day_summary,
        })

    salons_rows = []
    for salon_id, salon_bookings in by_salon.items():
        salon_summary = _summarize_bookings(salon_bookings)
        salons_rows.append({
            "salon_id": salon_id,
            "salon_name": salon_names.get(salon_id) or "Salon",
            **salon_summary,
        })
    salons_rows.sort(key=lambda row: (-row["taken"], -row["visit_count"], row["salon_name"]))

    trend_start_key = _shift_month_key(month, -5)
    trend_start_utc, _ = _parse_month_bounds(trend_start_key)
    _, trend_end_utc = _parse_month_bounds(month)
    trend_bookings = await db.bookings.find({
        "start_at": {"$gte": trend_start_utc, "$lt": trend_end_utc},
    }).sort("start_at", 1).to_list(REPORT_BOOKING_CAP * 3)
    trend_scoped = [booking for booking in trend_bookings if str(booking.get("salon_id", "")) in salon_ids]
    trend_buckets: dict[str, list] = { _shift_month_key(month, delta): [] for delta in range(-5, 1) }
    for booking in trend_scoped:
        start = booking.get("start_at")
        if start is None:
            continue
        key = to_ist(start).strftime("%Y-%m")
        if key in trend_buckets:
            trend_buckets[key].append(booking)
    trend = []
    for key in sorted(trend_buckets.keys()):
        month_summary = _summarize_bookings(trend_buckets[key])
        trend.append({
            "month": key,
            **month_summary,
        })

    return {
        "month": month,
        "summary": summary,
        "days": days,
        "salons": salons_rows,
        "bookings": [public_booking(booking) for booking in scoped],
        "trend": trend,
        "truncated": len(scoped) >= REPORT_BOOKING_CAP,
    }


@router.get("/admin/invites")
async def list_salon_invites(
    status: Literal["open", "used", "expired", "revoked", "all"] = "all",
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    _admin=Depends(require_admin),
):
    now = utcnow()
    invites = await db.salon_invites.find({}).sort("created_at", -1).to_list(DIRECTORY_SCAN_CAP)
    items = []
    for invite in invites:
        invite_status = _invite_status(invite, now)
        if status != "all" and invite_status != status:
            continue
        items.append({
            "id": str(invite["_id"]),
            "email": invite.get("email"),
            "status": invite_status,
            "created_at": iso_z(invite.get("created_at")) if invite.get("created_at") else None,
            "expires_at": iso_z(invite.get("expires_at")) if invite.get("expires_at") else None,
            "used_at": iso_z(invite.get("used_at")) if invite.get("used_at") else None,
            "used_by_email": invite.get("used_by_email"),
            "revoked_at": iso_z(invite.get("revoked_at")) if invite.get("revoked_at") else None,
            "created_by": invite.get("created_by"),
        })
    total = len(items)
    page = items[offset:offset + limit]
    return {"items": page, "total": total, "offset": offset, "limit": limit}


@router.post("/admin/invites")
async def create_salon_invite(data: SalonInviteCreate, admin=Depends(require_admin)):
    now = utcnow()
    email = str(data.email).lower()
    code = secrets.token_urlsafe(24)
    expires_at = now + timedelta(days=data.expires_in_days)
    inserted = await db.salon_invites.insert_one({
        "code_hash": hashlib.sha256(code.encode("utf-8")).hexdigest(),
        "email": email,
        "created_by": str(admin["_id"]),
        "created_at": now,
        "expires_at": expires_at,
        "used_at": None,
        "used_by_email": None,
        "owner_id": None,
        "revoked_at": None,
        "revoked_by": None,
    })
    invite_id = str(getattr(inserted, "inserted_id", "") or "")
    await _record_admin_action(
        admin,
        "invite.create",
        entity_type="invite",
        entity_id=invite_id or None,
        summary=f"Created invite for {email}",
        detail={"email": email, "expires_at": iso_z(expires_at)},
    )
    return {"id": invite_id or None, "code": code, "email": email, "expires_at": iso_z(expires_at)}


@router.post("/admin/invites/{invite_id}/revoke")
async def revoke_salon_invite(invite_id: str, admin=Depends(require_admin)):
    invite = await db.salon_invites.find_one({"_id": parse_object_id(invite_id)})
    if not invite:
        raise HTTPException(status_code=404, detail="Invite not found")
    if invite.get("used_at"):
        raise HTTPException(status_code=409, detail="Invite was already used")
    if invite.get("revoked_at"):
        raise HTTPException(status_code=409, detail="Invite is already revoked")
    now = utcnow()
    result = await db.salon_invites.update_one(
        {"_id": invite["_id"], "used_at": None, "revoked_at": None},
        {"$set": {
            "revoked_at": now,
            "revoked_by": str(admin["_id"]),
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=409, detail="Invite can no longer be revoked")
    await _record_admin_action(
        admin,
        "invite.revoke",
        entity_type="invite",
        entity_id=str(invite["_id"]),
        summary=f"Revoked invite for {invite.get('email')}",
        detail={"email": invite.get("email")},
    )
    return {"ok": True}


@router.get("/admin/audit")
async def admin_audit_log(
    action: str | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    _admin=Depends(require_admin),
):
    query: dict = {}
    if action and action.strip():
        query["action"] = action.strip()
    total, records = await asyncio.gather(
        db.admin_audit.count_documents(query),
        db.admin_audit.find(query).sort("created_at", -1).skip(offset).limit(limit).to_list(limit),
    )
    items = []
    for record in records:
        items.append({
            "id": str(record["_id"]),
            "action": record.get("action"),
            "entity_type": record.get("entity_type"),
            "entity_id": record.get("entity_id"),
            "summary": record.get("summary"),
            "detail": record.get("detail") or {},
            "actor_id": record.get("actor_id"),
            "actor_email": record.get("actor_email"),
            "created_at": iso_z(record.get("created_at")) if record.get("created_at") else None,
        })
    return {"items": items, "total": total, "offset": offset, "limit": limit}


@router.post("/admin/salons/{salon_id}/approve")
async def approve_salon(salon_id: str, admin=Depends(require_admin)):
    salon = await db.salons.find_one({
        "_id": parse_object_id(salon_id),
        "review_status": "pending",
        "is_active": False,
    })
    if not salon:
        raise HTTPException(status_code=404, detail="Pending salon not found")
    result = await db.salons.update_one(
        {
            "_id": salon["_id"],
            "review_status": "pending",
            "is_active": False,
        },
        {"$set": {
            "review_status": "approved",
            "is_active": True,
            "review_note": None,
            "approved_at": utcnow(),
            "approved_by": str(admin["_id"]),
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Pending salon not found")
    await _record_admin_action(
        admin,
        "salon.approve",
        entity_type="salon",
        entity_id=str(salon["_id"]),
        summary=f"Approved {salon.get('name') or 'salon'}",
        detail={"name": salon.get("name"), "area": salon.get("area")},
    )
    return {"ok": True}


@router.post("/admin/salons/{salon_id}/reject")
async def reject_salon(salon_id: str, data: SalonReviewRequest, admin=Depends(require_admin)):
    salon = await db.salons.find_one({
        "_id": parse_object_id(salon_id),
        "review_status": "pending",
        "is_active": False,
    })
    if not salon:
        raise HTTPException(status_code=404, detail="Pending salon not found")
    result = await db.salons.update_one(
        {
            "_id": salon["_id"],
            "review_status": "pending",
            "is_active": False,
        },
        {"$set": {
            "review_status": "rejected",
            "is_active": False,
            "review_note": data.reason,
            "reviewed_at": utcnow(),
            "reviewed_by": str(admin["_id"]),
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Pending salon not found")
    await _record_admin_action(
        admin,
        "salon.request_changes",
        entity_type="salon",
        entity_id=str(salon["_id"]),
        summary=f"Requested changes for {salon.get('name') or 'salon'}",
        detail={"name": salon.get("name"), "reason": data.reason},
    )
    return {"ok": True}


@router.post("/admin/refunds/{booking_id}/complete")
async def complete_manual_refund(
    booking_id: str,
    data: RefundCompletion,
    admin=Depends(require_admin),
):
    booking = await db.bookings.find_one({
        "_id": parse_object_id(booking_id),
        "payment_status": "refund_due",
    })
    if not booking:
        raise HTTPException(status_code=409, detail="Refund is no longer awaiting review")
    result = await db.bookings.update_one(
        {
            "_id": booking["_id"],
            "payment_status": "refund_due",
        },
        {"$set": {
            "payment_status": "refunded",
            "refund_reference": data.refund_reference.strip(),
            "refund_completed_at": utcnow(),
            "refund_completed_by": str(admin["_id"]),
            "updated_at": utcnow(),
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=409, detail="Refund is no longer awaiting review")
    await _record_admin_action(
        admin,
        "refund.complete",
        entity_type="booking",
        entity_id=str(booking["_id"]),
        summary=f"Recorded refund for {booking.get('reference') or booking_id}",
        detail={
            "reference": booking.get("reference"),
            "refund_reference": data.refund_reference.strip(),
            "amount_inr": booking.get("price_snapshot"),
        },
    )
    return {"ok": True}


@router.post("/admin/support/{request_id}/resolve")
async def resolve_support_request(request_id: str, admin=Depends(require_admin)):
    now = utcnow()
    request = await db.support_requests.find_one({
        "_id": parse_object_id(request_id),
        "status": "open",
    })
    if not request:
        raise HTTPException(status_code=409, detail="Support request is no longer open")
    result = await db.support_requests.update_one(
        {
            "_id": request["_id"],
            "status": "open",
        },
        {"$set": {
            "status": "resolved",
            "resolved_at": now,
            "resolved_by": str(admin["_id"]),
            "updated_at": now,
        }},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=409, detail="Support request is no longer open")
    await _record_admin_action(
        admin,
        "support.resolve",
        entity_type="support",
        entity_id=str(request["_id"]),
        summary=f"Resolved support from {request.get('email') or 'customer'}",
        detail={
            "category": request.get("category"),
            "email": request.get("email"),
            "booking_reference": request.get("booking_reference"),
        },
    )
    return {"ok": True}

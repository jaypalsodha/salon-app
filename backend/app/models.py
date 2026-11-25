from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator
from typing import Optional, List, Literal
from datetime import datetime


def validate_phone(value: str) -> str:
    if not (value.isdigit() and len(value) == 10 and value[0] in "6789"):
        raise ValueError("Phone must be 10 digits starting with 6-9")
    return value


class OwnerCreate(BaseModel):
    name: str = Field(min_length=2)
    email: EmailStr
    password: str
    invite_code: Optional[str] = Field(default=None, max_length=128)

    @field_validator("password")
    @classmethod
    def password_length(cls, value):
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters")
        return value

    @field_validator("invite_code")
    @classmethod
    def clean_invite_code(cls, value):
        return value.strip() if value and value.strip() else None


class OwnerLogin(BaseModel):
    email: EmailStr
    password: str


class GuestCreate(BaseModel):
    name: str = Field(min_length=2)
    phone: str

    @field_validator("name")
    @classmethod
    def clean_name(cls, value):
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter your name")
        return value

    @field_validator("phone")
    @classmethod
    def phone_valid(cls, value):
        return validate_phone(value)


class OtpRequest(BaseModel):
    phone: str
    name: Optional[str] = Field(default=None, max_length=80)

    @field_validator("phone")
    @classmethod
    def otp_phone(cls, value: str) -> str:
        return validate_phone(value)

    @field_validator("name")
    @classmethod
    def otp_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = " ".join(value.split())
        return value or None


class OtpVerify(BaseModel):
    phone: str
    code: str = Field(min_length=4, max_length=8)
    name: str = Field(min_length=2, max_length=80)

    @field_validator("phone")
    @classmethod
    def verify_phone(cls, value: str) -> str:
        return validate_phone(value)

    @field_validator("name")
    @classmethod
    def verify_name(cls, value: str) -> str:
        value = " ".join(value.split())
        if len(value) < 2:
            raise ValueError("Enter your name")
        return value

    @field_validator("code")
    @classmethod
    def verify_code(cls, value: str) -> str:
        digits = "".join(ch for ch in value.strip() if ch.isdigit())
        if len(digits) < 4:
            raise ValueError("Enter the code from your SMS")
        return digits


def validate_hhmm(value: str) -> str:
    parts = value.split(":")
    if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
        raise ValueError("Time must be HH:MM")
    hour, minute = int(parts[0]), int(parts[1])
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ValueError("Time must be HH:MM")
    return f"{hour:02d}:{minute:02d}"


class DayHours(BaseModel):
    day: Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    closed: bool = False
    open_time: str
    close_time: str

    @field_validator("open_time", "close_time")
    @classmethod
    def hhmm(cls, value):
        return validate_hhmm(value)

    @model_validator(mode="after")
    def close_after_open(self):
        if not self.closed and self.close_time <= self.open_time:
            raise ValueError("Close time must be after open time")
        return self


class SalonService(BaseModel):
    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    category: str = Field(min_length=1)
    price_inr: int = Field(ge=0, le=100000)
    duration_min: int = Field(ge=15, le=240)


class SalonCreate(BaseModel):
    name: str = Field(min_length=2)
    tagline: str = ""
    address: str = Field(min_length=4)
    area: str = Field(min_length=2)
    lat: float
    lng: float
    chairs: int = Field(ge=1, le=20)
    open_time: str
    close_time: str
    photo_url: Optional[str] = None
    hours: Optional[List[DayHours]] = None
    services: List[SalonService] = Field(min_length=1)
    # Live queue timing — omit to leave existing salon values unchanged on update.
    grace_no_show_min: Optional[int] = Field(default=None, ge=1, le=120)
    leave_ahead_min: Optional[int] = Field(default=None, ge=5, le=120)
    default_service_id: Optional[str] = Field(default=None, max_length=80)

    @field_validator("open_time", "close_time")
    @classmethod
    def hhmm(cls, value):
        return validate_hhmm(value)

    @field_validator("default_service_id")
    @classmethod
    def clean_default_service(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @model_validator(mode="after")
    def close_after_open(self):
        if self.close_time <= self.open_time:
            raise ValueError("Close time must be after open time")
        if self.hours is not None:
            days = [row.day for row in self.hours]
            if len(days) != 7 or set(days) != {"mon", "tue", "wed", "thu", "fri", "sat", "sun"}:
                raise ValueError("Set hours for every day")
            if all(row.closed for row in self.hours):
                raise ValueError("Open at least one day")
        ids = [service.id for service in self.services]
        if len(ids) != len(set(ids)):
            raise ValueError("Service ids must be unique")
        if self.default_service_id and self.default_service_id not in ids:
            raise ValueError("Default service must be one of your prices")
        return self


class BookingCreate(BaseModel):
    salon_id: str
    service_id: str
    start_at: datetime
    customer_name: str
    customer_phone: str
    payment_mode: Literal["online", "at_salon"]

    @field_validator("customer_name")
    @classmethod
    def clean_name(cls, value):
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter your name")
        return value

    @field_validator("customer_phone")
    @classmethod
    def phone_valid(cls, value):
        return validate_phone(value)


class WalkInCreate(BaseModel):
    service_id: str = Field(min_length=1)
    start_at: datetime
    customer_name: str
    customer_phone: str
    staff_id: Optional[str] = None

    @field_validator("customer_name")
    @classmethod
    def clean_name(cls, value):
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Enter the customer name")
        return value

    @field_validator("customer_phone")
    @classmethod
    def phone_valid(cls, value):
        return validate_phone(value)


class StaffLeave(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    start_date: str
    end_date: str

    @field_validator("start_date", "end_date")
    @classmethod
    def valid_date(cls, value: str) -> str:
        try:
            return datetime.strptime(value, "%Y-%m-%d").date().isoformat()
        except ValueError as exc:
            raise ValueError("Leave dates must use YYYY-MM-DD") from exc

    @model_validator(mode="after")
    def end_not_before_start(self):
        if self.end_date < self.start_date:
            raise ValueError("Leave end date must be on or after the start date")
        return self


class StaffMember(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=40)
    leaves: List[StaffLeave] = Field(default_factory=list, max_length=50)

    @field_validator("id")
    @classmethod
    def id_ok(cls, value: str) -> str:
        value = value.strip()
        if not value or any(ch not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_" for ch in value):
            raise ValueError("Invalid person")
        return value

    @field_validator("name")
    @classmethod
    def name_ok(cls, value: str) -> str:
        value = " ".join(value.split())
        if len(value) < 2 or len(value) > 40:
            raise ValueError("Enter a name between 2 and 40 characters")
        return value


class StaffUpdate(BaseModel):
    staff: List[StaffMember] = Field(max_length=8)

    @model_validator(mode="after")
    def unique_people(self):
        ids = [person.id for person in self.staff]
        if len(ids) != len(set(ids)):
            raise ValueError("Each person needs their own id")
        names = [person.name.casefold() for person in self.staff]
        if len(names) != len(set(names)):
            raise ValueError("That name is already on the team")
        for person in self.staff:
            leave_ids = [leave.id for leave in person.leaves]
            if len(leave_ids) != len(set(leave_ids)):
                raise ValueError("Each leave period needs its own id")
            ordered = sorted(person.leaves, key=lambda leave: leave.start_date)
            for previous, current in zip(ordered, ordered[1:]):
                if current.start_date <= previous.end_date:
                    raise ValueError("Leave periods for one person cannot overlap")
        return self


class StaffAssign(BaseModel):
    staff_id: Optional[str] = None


class RescheduleCreate(BaseModel):
    start_at: datetime


class RatingCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: Optional[str] = Field(default=None, max_length=280)


class GoogleSession(BaseModel):
    session_id: str = Field(min_length=8, max_length=512)


class SupportRequestCreate(BaseModel):
    category: Literal[
        "privacy_deletion",
        "privacy_access",
        "privacy_correction",
        "booking",
        "refund",
        "listing",
        "signin",
        "other",
    ]
    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    booking_reference: Optional[str] = Field(default=None, max_length=32)
    message: str = Field(min_length=10, max_length=2000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value):
        value = " ".join(value.split())
        if len(value) < 2:
            raise ValueError("Enter your name")
        return value

    @field_validator("booking_reference")
    @classmethod
    def clean_reference(cls, value):
        if value is None:
            return None
        value = value.strip().upper()
        return value or None

    @field_validator("message")
    @classmethod
    def clean_message(cls, value):
        value = value.strip()
        if len(value) < 10:
            raise ValueError("Add a short description of your request")
        return value


# --- Live wait-time queue (Phase 2+) API shapes; routes land in later phases ---

LiveSalonStatus = Literal["open", "busy", "closed"]


class QueueJoinCreate(BaseModel):
    salon_id: str = Field(min_length=1)
    service_ids: List[str] = Field(min_length=1, max_length=5)
    customer_name: str = Field(min_length=2, max_length=80)
    customer_phone: str
    idempotency_key: Optional[str] = Field(default=None, max_length=80)

    @field_validator("customer_name")
    @classmethod
    def clean_join_name(cls, value: str) -> str:
        value = " ".join(value.split())
        if len(value) < 2:
            raise ValueError("Enter your name")
        return value

    @field_validator("customer_phone")
    @classmethod
    def join_phone(cls, value: str) -> str:
        return validate_phone(value)

    @field_validator("service_ids")
    @classmethod
    def clean_services(cls, value: List[str]) -> List[str]:
        cleaned = [item.strip() for item in value if item and item.strip()]
        if not cleaned:
            raise ValueError("Choose a service")
        if len(cleaned) != len(set(cleaned)):
            raise ValueError("Remove duplicate services")
        return cleaned


class QueueWalkInCreate(BaseModel):
    service_id: str = Field(min_length=1)
    customer_name: Optional[str] = Field(default=None, max_length=80)
    customer_phone: Optional[str] = Field(default=None, max_length=10)
    idempotency_key: Optional[str] = Field(default=None, max_length=80)

    @field_validator("customer_name")
    @classmethod
    def clean_walk_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = " ".join(value.split())
        return value or None

    @field_validator("customer_phone")
    @classmethod
    def walk_phone(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return None
        return validate_phone(value)


class QueueCollectBody(BaseModel):
    """Optional final amount when guest added services beyond the booked item."""
    amount_inr: Optional[int] = Field(default=None, ge=0, le=100000)


class QueueStartBody(BaseModel):
    """Chair number for multi-chair salons (1..chairs). Optional when salon has 1 chair."""
    chair_no: Optional[int] = Field(default=None, ge=1, le=20)
    staff_id: Optional[str] = Field(default=None, max_length=40)


class OwnerChangePassword(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def new_password_length(cls, value: str) -> str:
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters")
        return value


class OwnerForgotPassword(BaseModel):
    email: EmailStr


class OwnerResetPassword(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=12)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("code")
    @classmethod
    def clean_reset_code(cls, value: str) -> str:
        digits = "".join(ch for ch in value.strip() if ch.isdigit())
        if len(digits) < 4:
            raise ValueError("Enter the code from your email")
        return digits

    @field_validator("new_password")
    @classmethod
    def reset_password_length(cls, value: str) -> str:
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters")
        return value


class LiveStatusUpdate(BaseModel):
    live_status: LiveSalonStatus

from datetime import date


def staff_on_leave(person: dict, target_date: date) -> bool:
    target = target_date.isoformat()
    return any(
        leave.get("start_date", "") <= target <= leave.get("end_date", "")
        for leave in person.get("leaves", [])
    )


def available_capacity(salon: dict, target_date: date) -> int:
    chairs = max(0, int(salon.get("chairs") or 0))
    staff = {
        person["id"]: person
        for person in salon.get("staff") or []
        if person.get("id")
    }
    away = sum(staff_on_leave(person, target_date) for person in staff.values())
    if not away:
        return chairs
    return max(0, min(chairs, len(staff) - away))

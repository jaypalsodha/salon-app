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

    @field_validator("password")
    @classmethod
    def password_length(cls, value):
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters")
        return value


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
    tagline: str = Field(min_length=2)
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

    @field_validator("open_time", "close_time")
    @classmethod
    def hhmm(cls, value):
        return validate_hhmm(value)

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


class StaffMember(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=40)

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
        return self


class StaffAssign(BaseModel):
    staff_id: Optional[str] = None


class RescheduleCreate(BaseModel):
    start_at: datetime


class RatingCreate(BaseModel):
    rating: int = Field(ge=1, le=5)


class GoogleSession(BaseModel):
    session_id: str = Field(min_length=8, max_length=512)

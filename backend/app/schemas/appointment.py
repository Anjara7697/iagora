from datetime import UTC, datetime
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator

from app.models.enums import AppointmentStatus


class AppointmentData(BaseModel):
    calendar_event_id: str | None
    zoom_meeting_id: str | None
    meeting_url: str | None
    start_at: datetime
    end_at: datetime


class AppointmentProspect(BaseModel):
    id: int
    first_name: str | None
    last_name: str | None
    email: str | None


class AppointmentRead(BaseModel):
    id: int
    prospect: AppointmentProspect
    advisor_id: int | None
    advisor_name: str | None
    start_at: datetime
    end_at: datetime
    status: AppointmentStatus
    meeting_url: str | None
    status_reason: str | None = None
    status_changed_at: datetime | None = None
    status_changed_by_name: str | None = None

    @field_validator("start_at", "end_at", "status_changed_at")
    @classmethod
    def aware_date(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value

    @field_validator("meeting_url")
    @classmethod
    def web_link(cls, value: str | None) -> str | None:
        if not value:
            return None
        try:
            parsed = urlparse(value)
            return value if parsed.scheme in {"http", "https"} and parsed.hostname else None
        except ValueError:
            return None


class AppointmentCancel(BaseModel):
    reason: str = Field(min_length=1, max_length=500, description="Motif, gardé dans IAGORA")

    @field_validator("reason")
    @classmethod
    def not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Le motif de l'annulation est obligatoire")
        return value.strip()


class AppointmentClose(BaseModel):
    outcome: Literal["done", "no_show"]
    reason: str | None = Field(None, max_length=500)
    notify_prospect: bool = Field(
        True, description="Absent : écrire au prospect pour proposer un autre rendez-vous"
    )


class AppointmentAction(BaseModel):
    appointment: AppointmentRead
    prospect_notified: bool = Field(description="Un message part au prospect sur sa conversation")
    notes: list[str] = Field([], description="Ce qui reste à faire à la main, s'il y a lieu")


class AppointmentSlot(BaseModel):
    start_at: datetime
    end_at: datetime


class AppointmentSlots(BaseModel):
    """Créneaux libres de l'agenda du conseiller, pour déplacer un rendez-vous (D-60)."""

    items: list[AppointmentSlot]
    timezone: str = Field(description="Fuseau des rendez-vous (Paramètres)")


class AppointmentReschedule(BaseModel):
    start_at: datetime
    end_at: datetime
    reason: str | None = Field(None, max_length=400)

    @field_validator("start_at", "end_at")
    @classmethod
    def with_zone(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("L'heure doit préciser son fuseau horaire")
        return value

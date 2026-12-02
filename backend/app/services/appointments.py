"""Rendez-vous réservés (F-19) et leur suivi par le conseiller (D-60).

Le conseiller du prospect (ou un administrateur) peut :
- **annuler** un rendez-vous à venir, avec un motif : l'événement est supprimé de l'agenda (Google
  prévient le prospect invité), la réunion Zoom aussi, et un court message écrit par le code part
  au prospect sur sa conversation ;
- **clôturer** un rendez-vous commencé : « Réalisé » (ses parcours passent à « Rendez-vous
  réalisé ») ou « Absent » (message au prospect pour proposer un autre rendez-vous, au choix).

Si l'agenda refuse la suppression, rien ne change dans IAGORA (`ExternalServiceError`). Si
l'agenda n'est plus branché, l'annulation est enregistrée et la réponse dit ce qui reste à faire
à la main.
"""

import logging
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.graph import prompts
from app.graph.ports import CalendarError, CalendarNotConfiguredError, Slot
from app.models import Appointment, CampaignProspect, Prospect, User
from app.models.enums import AppointmentStatus, ConsentStatus, ConversionStage, SenderType
from app.schemas.appointment import (
    AppointmentAction,
    AppointmentData,
    AppointmentProspect,
    AppointmentRead,
)
from app.schemas.common import Page
from app.schemas.conversation import MessageCreate
from app.services import conversations, pipeline
from app.services import scope as scope_service
from app.services.demo import demo_filter
from app.services.errors import (
    ConflictError,
    ExternalServiceError,
    NotFoundError,
    ValidationFailure,
)

logger = logging.getLogger(__name__)

CANCELLED_MODE = "appointment_cancelled"
MISSED_MODE = "appointment_missed"
_ChangedBy = aliased(User)


async def create_appointment(
    session: AsyncSession, prospect_id: int, advisor_id: int | None, data: AppointmentData
) -> Appointment:
    appointment = Appointment(
        prospect_id=prospect_id,
        advisor_id=advisor_id,
        calendar_event_id=data.calendar_event_id,
        zoom_meeting_id=data.zoom_meeting_id,
        meeting_url=data.meeting_url,
        start_at=data.start_at,
        end_at=data.end_at,
        status=AppointmentStatus.SCHEDULED,
    )
    session.add(appointment)
    await session.commit()
    return appointment


async def list_appointments(
    session: AsyncSession,
    *,
    when: Literal["upcoming", "past"],
    status: AppointmentStatus | None,
    advisor_id: int | None,
    demo: Literal["all", "exclude"],
    limit: int,
    offset: int,
    scope: scope_service.Scope = scope_service.EVERYTHING,
) -> Page[AppointmentRead]:
    """Période fondée sur la fin du rendez-vous, sans déduire son statut de sa date."""
    now = datetime.now(UTC)
    filters = [
        Appointment.end_at >= now if when == "upcoming" else Appointment.end_at < now,
        scope_service.condition(scope, Appointment.prospect_id),
    ]
    if status is not None:
        filters.append(Appointment.status == status)
    if advisor_id is not None:
        filters.append(Appointment.advisor_id == advisor_id)
    if demo == "exclude":
        filters.append(~demo_filter())
    base = (
        select(Appointment).join(Prospect, Prospect.id == Appointment.prospect_id).where(*filters)
    )
    total = await session.scalar(select(func.count()).select_from(base.subquery())) or 0
    order = (
        (Appointment.start_at.asc(), Appointment.id.asc())
        if when == "upcoming"
        else (Appointment.start_at.desc(), Appointment.id.desc())
    )
    rows = await session.execute(
        _read_query().where(*filters).order_by(*order).limit(limit).offset(offset)
    )
    return Page[AppointmentRead](
        items=[_read(row[0], row[1], row[2], row[3]) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


def _read_query() -> Any:
    return (
        select(Appointment, Prospect, User.username, _ChangedBy.username)
        .join(Prospect, Prospect.id == Appointment.prospect_id)
        .outerjoin(User, User.id == Appointment.advisor_id)
        .outerjoin(_ChangedBy, _ChangedBy.id == Appointment.status_changed_by)
    )


def _read(
    a: Appointment, p: Prospect, advisor_name: str | None, changed_by: str | None
) -> AppointmentRead:
    return AppointmentRead(
        id=a.id,
        prospect=AppointmentProspect(
            id=p.id, first_name=p.first_name, last_name=p.last_name, email=p.email
        ),
        advisor_id=a.advisor_id,
        advisor_name=advisor_name,
        start_at=a.start_at,
        end_at=a.end_at,
        status=a.status,
        meeting_url=a.meeting_url,
        status_reason=a.status_reason,
        status_changed_at=a.status_changed_at,
        status_changed_by_name=changed_by,
    )


async def get_appointment(
    session: AsyncSession, appointment_id: int, scope: scope_service.Scope
) -> AppointmentRead:
    row = (
        await session.execute(
            _read_query().where(
                Appointment.id == appointment_id,
                scope_service.condition(scope, Appointment.prospect_id),
            )
        )
    ).first()
    if row is None:
        raise NotFoundError("Rendez-vous introuvable")
    return _read(row[0], row[1], row[2], row[3])


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def prospect_text(
    kind: Literal["cancelled", "missed"],
    first_name: str | None,
    start: datetime,
    timezone: str,
) -> str:
    """Texte écrit par le code (date, heure, fuseau) : rien de commercial, rien d'inventé."""
    slot = prompts.format_slot(Slot("rdv", start, start, timezone))
    when = f"{slot} ({prompts.zone_label(timezone)})"
    first = (
        f"Votre rendez-vous avec DATUM Academy prévu {when} est annulé."
        if kind == "cancelled"
        else f"Nous ne vous avons pas vu au rendez-vous prévu {when}."
    )
    return "\n".join(
        [
            f"Bonjour {first_name}," if first_name else "Bonjour,",
            "",
            first,
            "Si vous souhaitez en fixer un autre, il suffit de répondre à ce message.",
        ]
    )


async def _write_to_prospect(
    session: AsyncSession, db: Any, prospect: Prospect, text: str, mode: str, appointment_id: int
) -> str | None:
    """Message prêt à partir sur la conversation ouverte ; renvoie la raison s'il ne part pas."""
    if prospect.consent_status is ConsentStatus.OPTED_OUT:
        return "Prospect désinscrit : aucun message ne lui est envoyé"
    doc = await db["conversations"].find_one(
        {"prospect_id": prospect.id, "status": "open", "simulation": {"$ne": True}},
        sort=[("last_message_at", -1)],
    )
    if doc is None:
        return "Aucune conversation ouverte : le prospect n'est pas prévenu par message"
    data = MessageCreate(
        role=SenderType.AGENT,
        content=text,
        # Comme le rappel de la veille (D-47) : écrit par le code, il part sans brouillon.
        metadata={"mode": mode, "appointment_id": appointment_id, "delivery": "not_sent"},
    )
    try:
        await conversations.add_message(session, db, str(doc["_id"]), data)
    except ConflictError as exc:
        return exc.message
    return None


async def _owned(
    session: AsyncSession, appointment_id: int, scope: scope_service.Scope
) -> tuple[Appointment, Prospect, str | None]:
    row = (
        await session.execute(
            select(Appointment, Prospect, User.email)
            .join(Prospect, Prospect.id == Appointment.prospect_id)
            .outerjoin(User, User.id == Appointment.advisor_id)
            .where(
                Appointment.id == appointment_id,
                scope_service.condition(scope, Appointment.prospect_id),
            )
        )
    ).first()
    if row is None:
        raise NotFoundError("Rendez-vous introuvable")
    return row[0], row[1], row[2]


async def _set_status(
    session: AsyncSession,
    appointment_id: int,
    status: AppointmentStatus,
    reason: str | None,
    user: User,
    now: datetime,
) -> None:
    """Seul un rendez-vous encore « planifié » change : un double clic ou un autre conseiller
    reçoit 409 au lieu d'écraser la décision déjà prise."""
    result = await session.execute(
        update(Appointment)
        .where(Appointment.id == appointment_id, Appointment.status == AppointmentStatus.SCHEDULED)
        .values(
            status=status, status_reason=reason, status_changed_by=user.id, status_changed_at=now
        )
    )
    if not result.rowcount:  # type: ignore[attr-defined]
        await session.rollback()
        raise ConflictError("Ce rendez-vous a déjà été annulé ou clôturé")
    await session.commit()


async def cancel(
    session: AsyncSession,
    db: Any,
    calendar: Any,
    scope: scope_service.Scope,
    appointment_id: int,
    reason: str,
    user: User,
    *,
    timezone: str,
    now: datetime | None = None,
) -> AppointmentAction:
    now = now or datetime.now(UTC)
    appointment, prospect, advisor_email = await _owned(session, appointment_id, scope)
    if appointment.status is not AppointmentStatus.SCHEDULED:
        raise ConflictError("Seul un rendez-vous planifié peut être annulé")
    if _aware(appointment.end_at) <= now:
        raise ConflictError("Ce rendez-vous est passé : indiquez plutôt s'il a eu lieu")
    notes: list[str] = []
    if appointment.calendar_event_id or appointment.zoom_meeting_id:
        try:
            notes += await calendar.cancel_event(
                appointment.calendar_event_id,
                zoom_meeting_id=appointment.zoom_meeting_id,
                advisor_email=advisor_email,
                advisor_id=appointment.advisor_id,
            )
        except CalendarNotConfiguredError as exc:
            notes.append(f"Événement à supprimer à la main dans l'agenda ({exc})")
        except CalendarError as exc:
            raise ExternalServiceError(
                f"Annulation impossible dans l'agenda, rien n'a changé : {exc}"
            ) from exc
    start = _aware(appointment.start_at)
    await _set_status(session, appointment.id, AppointmentStatus.CANCELLED, reason, user, now)
    logger.info("Rendez-vous %s annulé par l'utilisateur %s", appointment.id, user.id)
    text = prospect_text("cancelled", prospect.first_name, start, timezone)
    skipped = await _write_to_prospect(session, db, prospect, text, CANCELLED_MODE, appointment.id)
    if skipped:
        notes.append(skipped)
    return AppointmentAction(
        appointment=await get_appointment(session, appointment.id, scope_service.EVERYTHING),
        prospect_notified=skipped is None,
        notes=notes,
    )


async def close(
    session: AsyncSession,
    db: Any,
    scope: scope_service.Scope,
    appointment_id: int,
    outcome: Literal["done", "no_show"],
    user: User,
    *,
    reason: str | None,
    notify_prospect: bool,
    timezone: str,
    now: datetime | None = None,
) -> AppointmentAction:
    now = now or datetime.now(UTC)
    appointment, prospect, _ = await _owned(session, appointment_id, scope)
    if appointment.status is not AppointmentStatus.SCHEDULED:
        raise ConflictError("Ce rendez-vous a déjà été annulé ou clôturé")
    if _aware(appointment.start_at) > now:
        raise ValidationFailure("Ce rendez-vous n'a pas encore commencé")
    start = _aware(appointment.start_at)
    status = AppointmentStatus.DONE if outcome == "done" else AppointmentStatus.NO_SHOW
    note = (reason or "").strip() or None
    await _set_status(session, appointment.id, status, note, user, now)
    logger.info(
        "Rendez-vous %s clôturé (%s) par l'utilisateur %s", appointment.id, outcome, user.id
    )
    notes: list[str] = []
    notified = False
    if outcome == "done":
        # Les parcours encore à « Rendez-vous planifié » passent à « Rendez-vous réalisé ».
        memberships = await session.scalars(
            select(CampaignProspect.id).where(
                CampaignProspect.prospect_id == prospect.id,
                CampaignProspect.conversion_stage == ConversionStage.MEETING_SCHEDULED,
            )
        )
        for membership_id in list(memberships):
            await pipeline.change_stage(
                session,
                membership_id,
                ConversionStage.MEETING_DONE,
                f"Rendez-vous réalisé (confirmé par {user.username})",
                actor_user_id=user.id,
            )
    elif notify_prospect:
        text = prospect_text("missed", prospect.first_name, start, timezone)
        skipped = await _write_to_prospect(session, db, prospect, text, MISSED_MODE, appointment.id)
        if skipped:
            notes.append(skipped)
        notified = skipped is None
    return AppointmentAction(
        appointment=await get_appointment(session, appointment.id, scope_service.EVERYTHING),
        prospect_notified=notified,
        notes=notes,
    )

"""Rendez-vous enregistrés : consultation (sans appel aux agendas externes), annulation et
clôture par le conseiller du prospect ou un administrateur (D-60)."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query

from app.api.dependencies import (
    ANY_ROLE,
    CAN_WRITE,
    CalendarDep,
    CurrentScope,
    CurrentUser,
    DbSession,
    MongoDb,
    SettingsDep,
)
from app.models.enums import AppointmentStatus
from app.schemas.appointment import (
    AppointmentAction,
    AppointmentCancel,
    AppointmentClose,
    AppointmentRead,
    AppointmentReschedule,
    AppointmentSlots,
)
from app.schemas.common import Page
from app.services import appointments

router = APIRouter(prefix="/appointments", tags=["appointments"], dependencies=[ANY_ROLE])


@router.get("", response_model=Page[AppointmentRead])
async def list_appointments(
    session: DbSession,
    scope: CurrentScope,
    when: Literal["upcoming", "past"] = "upcoming",
    status: AppointmentStatus | None = None,
    advisor_id: Annotated[int | None, Query(ge=1)] = None,
    demo: Literal["all", "exclude"] = "all",
    limit: Annotated[int, Query(ge=1, le=200)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> Page[AppointmentRead]:
    """À venir inclut les rendez-vous en cours. Le statut enregistré reste inchangé.

    Un conseiller ne voit que les rendez-vous des prospects de son périmètre (décision D-23) ;
    advisor_id est un filtre de consultation.
    """
    return await appointments.list_appointments(
        session,
        when=when,
        status=status,
        advisor_id=advisor_id,
        demo=demo,
        limit=limit,
        offset=offset,
        scope=scope,
    )


@router.post("/{appointment_id}/cancel", response_model=AppointmentAction, dependencies=[CAN_WRITE])
async def cancel_appointment(
    appointment_id: int,
    payload: AppointmentCancel,
    session: DbSession,
    db: MongoDb,
    calendar: CalendarDep,
    settings: SettingsDep,
    scope: CurrentScope,
    user: CurrentUser,
) -> AppointmentAction:
    """Annule un rendez-vous à venir : événement et réunion supprimés, prospect prévenu.

    409 s'il n'est plus planifié ou déjà passé ; 502 si l'agenda refuse (rien n'a changé).
    """
    return await appointments.cancel(
        session,
        db,
        calendar,
        scope,
        appointment_id,
        payload.reason,
        user,
        timezone=settings.calendar_timezone,
    )


@router.post("/{appointment_id}/close", response_model=AppointmentAction, dependencies=[CAN_WRITE])
async def close_appointment(
    appointment_id: int,
    payload: AppointmentClose,
    session: DbSession,
    db: MongoDb,
    settings: SettingsDep,
    scope: CurrentScope,
    user: CurrentUser,
) -> AppointmentAction:
    """Clôture un rendez-vous commencé : réalisé, ou prospect absent (message facultatif)."""
    return await appointments.close(
        session,
        db,
        scope,
        appointment_id,
        payload.outcome,
        user,
        reason=payload.reason,
        notify_prospect=payload.notify_prospect,
        timezone=settings.calendar_timezone,
    )


@router.get("/{appointment_id}/slots", response_model=AppointmentSlots, dependencies=[CAN_WRITE])
async def appointment_slots(
    appointment_id: int,
    session: DbSession,
    calendar: CalendarDep,
    settings: SettingsDep,
    scope: CurrentScope,
) -> AppointmentSlots:
    """Créneaux libres de l'agenda du conseiller pour déplacer ce rendez-vous (lus maintenant)."""
    return await appointments.free_slots(
        session, calendar, scope, appointment_id, timezone=settings.calendar_timezone
    )


@router.post(
    "/{appointment_id}/reschedule", response_model=AppointmentAction, dependencies=[CAN_WRITE]
)
async def reschedule_appointment(
    appointment_id: int,
    payload: AppointmentReschedule,
    session: DbSession,
    db: MongoDb,
    calendar: CalendarDep,
    settings: SettingsDep,
    scope: CurrentScope,
    user: CurrentUser,
) -> AppointmentAction:
    """Déplace un rendez-vous à venir sur un créneau libre : événement, réunion et prospect.

    409 si le créneau n'est plus libre ou le rendez-vous plus planifié ; 502 si l'agenda refuse.
    """
    return await appointments.reschedule(
        session,
        db,
        calendar,
        scope,
        appointment_id,
        payload.start_at,
        payload.end_at,
        user,
        reason=payload.reason,
        timezone=settings.calendar_timezone,
    )

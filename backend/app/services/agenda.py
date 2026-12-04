"""Agenda utilisé par l'agent, résolu à chaque demande à partir de la console (sans redémarrage).

- mode `demo` : créneaux fictifs (refusé en production) ;
- mode `google` + application OAuth saisie dans la console : agenda Google du conseiller attribué
  (connecté depuis « Mon compte »), à défaut celui du conseiller désigné par défaut ;
- mode `google` réglé par le `.env` (compte de service) : comportement historique ;
- sinon « agenda non branché » : la demande de rendez-vous est transférée (escalade normale).
"""

import asyncio
import hashlib
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from app.config import Settings
from app.graph.ports import (
    CALENDAR_NOT_CONFIGURED,
    BookedMeeting,
    Calendar,
    CalendarError,
    CalendarNotConfiguredError,
    EventState,
    Slot,
)
from app.integrations.calendar import google_oauth, zoom_oauth
from app.integrations.calendar.agenda import DemoCalendar, GoogleZoomCalendar
from app.integrations.calendar.google_calendar import GoogleCalendarClient
from app.integrations.calendar.zoom import ZoomClient
from app.services import calendar_config, lease, runtime_settings, zoom_config

TIMEOUT = 15.0


def _default_db() -> Any:
    from app.database.clients import get_mongo_db

    return get_mongo_db()


class ConsoleCalendar:
    def __init__(
        self,
        settings: Settings,
        db_provider: Callable[[], Any] = _default_db,
        http: httpx.AsyncClient | None = None,
    ) -> None:
        self._s = settings
        self._db = db_provider
        self._http = http or httpx.AsyncClient(timeout=TIMEOUT)
        self._zoom = ZoomClient(settings, self._http)
        # Jetons d'accès en cache, par conseiller ET par autorisation (une reconnexion, même avec
        # un autre compte Google, n'utilise jamais l'ancien jeton).
        self._tokens: dict[tuple[int, str], tuple[str, float]] = {}
        self._zoom_tokens: dict[int, tuple[str, float]] = {}
        self._zoom_locks: dict[int, asyncio.Lock] = {}
        self._zoom_accounts: dict[tuple[str, ...], ZoomClient] = {}

    async def _zoom_for(self, db: Any, advisor_id: int | None) -> ZoomClient:
        """Client Zoom de la demande : compte de l'école, compte du conseiller, ou aucun lien."""
        z = await zoom_config.setup(db, self._s)
        if z.source == "env":
            return self._zoom
        if z.mode == "account" and z.client_secret:
            digest = hashlib.sha256(z.client_secret.encode()).hexdigest()
            key = (z.account_id, z.client_id, digest, z.host_user)
            if key not in self._zoom_accounts:  # garde le jeton du compte en cache
                self._zoom_accounts[key] = ZoomClient(
                    self._s,
                    self._http,
                    account_id=z.account_id,
                    client_id=z.client_id,
                    client_secret=z.client_secret,
                    host_user=z.host_user,
                )
            return self._zoom_accounts[key]
        if z.mode == "advisor" and z.client_secret and advisor_id is not None:
            connection = await zoom_config.get_connection(db, advisor_id)
            if zoom_config.refresh_token(self._s, connection):
                return ZoomClient(
                    self._s,
                    self._http,
                    token_provider=self._zoom_token(db, advisor_id, z.client_id, z.client_secret),
                )
        return ZoomClient(self._s, self._http, enabled=False)

    def _zoom_token(
        self, db: Any, user_id: int, client_id: str, secret: str
    ) -> Callable[[], Awaitable[str]]:
        async def access_token() -> str:
            lock = self._zoom_locks.setdefault(user_id, asyncio.Lock())
            async with lock:  # Zoom invalide l'ancien jeton de renouvellement à chaque usage
                cached = self._zoom_tokens.get(user_id)
                if cached and time.time() < cached[1] - 60:
                    return cached[0]
                current = zoom_config.refresh_token(
                    self._s, await zoom_config.get_connection(db, user_id)
                )
                if not current:
                    raise CalendarNotConfiguredError("Zoom du conseiller déconnecté")
                try:
                    token, new_refresh, expires = await zoom_oauth.refresh(
                        self._http, client_id, secret, current
                    )
                except zoom_oauth.ZoomAuthError as exc:
                    await zoom_config.mark_error(db, user_id, str(exc))
                    raise
                await zoom_config.rotate_refresh_token(db, self._s, user_id, new_refresh)
                self._zoom_tokens[user_id] = (token, time.time() + expires)
                return token

        return access_token

    async def _resolve(self, advisor_id: int | None) -> Calendar:
        db = self._db()
        # Disponibilités (horaires, durée, fuseau) réglées dans Paramètres, relues à chaque demande.
        settings = await runtime_settings.effective(db, self._s)
        cfg = await calendar_config.setup(db, settings)
        if cfg.provider == "demo":
            if self._s.environment == "production":
                raise CalendarNotConfiguredError("Agenda de démonstration interdit en production")
            return DemoCalendar(settings)
        if cfg.provider != "google":
            raise CalendarNotConfiguredError(CALENDAR_NOT_CONFIGURED)
        zoom = await self._zoom_for(db, advisor_id)
        if cfg.source == "env":  # compte de service du .env
            return GoogleZoomCalendar(settings, GoogleCalendarClient(settings, self._http), zoom)
        if not (cfg.client_id and cfg.client_secret):
            raise CalendarNotConfiguredError(
                "Application Google non renseignée (Intégrations > Agenda)"
            )
        for user_id in (advisor_id, cfg.default_user_id):
            if user_id is None:
                continue
            connection = await calendar_config.get_connection(db, user_id)
            token = calendar_config.refresh_token(self._s, connection) if connection else None
            if token:
                return self._google_for(
                    db, settings, user_id, token, cfg.client_id, cfg.client_secret, zoom
                )
        raise CalendarNotConfiguredError(
            "Le conseiller n'a pas connecté son agenda Google (Mon compte)"
        )

    def _google_for(
        self,
        db: Any,
        settings: Settings,
        user_id: int,
        refresh: str,
        client_id: str,
        secret: str,
        zoom: ZoomClient,
    ) -> GoogleZoomCalendar:
        key = (user_id, hashlib.sha256(refresh.encode()).hexdigest())

        async def access_token() -> str:
            cached = self._tokens.get(key)
            if cached and time.time() < cached[1] - 60:
                return cached[0]
            try:
                token, expires = await google_oauth.refresh_access_token(
                    self._http, client_id, secret, refresh
                )
            except google_oauth.CalendarAuthError as exc:
                await calendar_config.mark_error(db, user_id, str(exc))
                raise CalendarNotConfiguredError(
                    "Autorisation Google révoquée : le conseiller doit reconnecter son agenda"
                ) from exc
            self._tokens[key] = (token, time.time() + expires)
            return token

        client = GoogleCalendarClient(settings, self._http, token_provider=access_token)
        return GoogleZoomCalendar(
            settings, client, zoom, calendar_id="primary", invite_prospect=True
        )

    async def get_available_slots(
        self, count: int, *, advisor_email: str | None = None, advisor_id: int | None = None
    ) -> list[Slot]:
        calendar = await self._resolve(advisor_id)
        return await calendar.get_available_slots(
            count, advisor_email=advisor_email, advisor_id=advisor_id
        )

    async def event_state(
        self, event_id: str, *, advisor_email: str | None = None, advisor_id: int | None = None
    ) -> EventState | None:
        """État de l'événement dans l'agenda du conseiller ; `None` si l'agenda n'est plus branché
        ou ne sait pas le relire (D-59)."""
        try:
            calendar = await self._resolve(advisor_id)
        except CalendarNotConfiguredError:
            return None
        read = getattr(calendar, "event_state", None)
        if read is None:
            return None
        state: EventState | None = await read(
            event_id, advisor_email=advisor_email, advisor_id=advisor_id
        )
        return state

    async def cancel_event(
        self,
        event_id: str | None,
        *,
        zoom_meeting_id: str | None = None,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
    ) -> list[str]:
        """`CalendarNotConfiguredError` si l'agenda n'est plus branché (rien n'est supprimé)."""
        calendar = await self._resolve(advisor_id)
        cancel = getattr(calendar, "cancel_event", None)
        if cancel is None:
            raise CalendarNotConfiguredError("Cet agenda ne sait pas supprimer un événement")
        notes: list[str] = await cancel(
            event_id,
            zoom_meeting_id=zoom_meeting_id,
            advisor_email=advisor_email,
            advisor_id=advisor_id,
        )
        return notes

    async def move_event(
        self,
        event_id: str | None,
        slot: Slot,
        *,
        zoom_meeting_id: str | None = None,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
    ) -> list[str]:
        """Même verrou que la réservation : deux demandes sur le même créneau passent l'une après
        l'autre, la seconde voit le créneau pris."""
        calendar = await self._resolve(advisor_id)
        move = getattr(calendar, "move_event", None)
        if move is None:
            raise CalendarNotConfiguredError("Cet agenda ne sait pas déplacer un événement")
        db = self._db()
        name = f"booking:{advisor_id or 'default'}:{slot.start.isoformat()}"
        holder = uuid.uuid4().hex
        if not await lease.acquire(db, name, 120, holder):
            raise CalendarError("Ce créneau est en cours de réservation pour un autre prospect")
        try:
            notes: list[str] = await move(
                event_id,
                slot,
                zoom_meeting_id=zoom_meeting_id,
                advisor_email=advisor_email,
                advisor_id=advisor_id,
            )
            return notes
        finally:
            await db[lease.COLLECTION].delete_one({"_id": name, "holder": holder})

    async def book(
        self,
        slot: Slot,
        prospect_name: str | None,
        *,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
        prospect_email: str | None = None,
    ) -> BookedMeeting:
        calendar = await self._resolve(advisor_id)
        # Deux prospects qui choisissent le même créneau en même temps : la revérification de
        # l'agenda se fait l'un après l'autre, le second voit le créneau pris (AUDIT-AI-006).
        db = self._db()
        name = f"booking:{advisor_id or 'default'}:{slot.start.isoformat()}"
        holder = uuid.uuid4().hex
        if not await lease.acquire(db, name, 120, holder):
            raise CalendarError("Ce créneau est en cours de réservation pour un autre prospect")
        try:
            return await calendar.book(
                slot,
                prospect_name,
                advisor_email=advisor_email,
                advisor_id=advisor_id,
                prospect_email=prospect_email,
            )
        finally:
            await db[lease.COLLECTION].delete_one({"_id": name, "holder": holder})

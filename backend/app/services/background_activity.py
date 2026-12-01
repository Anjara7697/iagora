"""Tâches de fond visibles dans la console (D-56) : relève de la boîte email, envoi des messages
validés, relances programmées.

Chaque tâche écrit son état dans un document de `background_activity` (un par tâche) au début et à
la fin de son passage ; la console le lit par `GET /agent/background` pour la bulle de l'agent.

Confidentialité (règle 38) : des phases fixes, des heures et des nombres seulement. Jamais un
destinataire, un contenu ni le détail d'une erreur (il reste dans Intégrations, pour
l'administrateur). Un passage interrompu (redémarrage) n'est plus montré comme en cours après
`STALE_AFTER`.
"""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from app.database.collections import BACKGROUND_ACTIVITY

logger = logging.getLogger(__name__)

EMAIL = "email"
FOLLOW_UPS = "follow_ups"
EmailPhase = Literal["receiving", "sending"]
STALE_AFTER = timedelta(minutes=5)


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


async def _set(db: Any, task: str, fields: dict[str, Any]) -> None:
    """Best effort : un échec ici n'arrête jamais la relève, l'envoi ni les relances."""
    try:
        await db[BACKGROUND_ACTIVITY].update_one(
            {"_id": task}, {"$set": {**fields, "updated_at": _now()}}, upsert=True
        )
    except Exception:  # pragma: no cover - journalisé, sans effet sur la tâche
        logger.warning("État de la tâche de fond %s non enregistré", task, exc_info=True)


async def email_phase(db: Any, phase: EmailPhase | None) -> None:
    """Phase du passage sur la boîte : réception, envoi, ou fin du passage (`None`)."""
    fields: dict[str, Any] = {"phase": phase}
    if phase == "receiving":
        fields["started_at"] = _now()
    if phase is None:
        fields["finished_at"] = _now()
    await _set(db, EMAIL, fields)


async def follow_ups_started(db: Any, prospect_ids: list[int]) -> None:
    """Relances en cours ; les prospects concernés (identifiants seulement) servent au périmètre
    de chaque conseiller : chacun ne voit que les relances de ses campagnes."""
    await _set(
        db,
        FOLLOW_UPS,
        {"running": len(prospect_ids), "prospect_ids": prospect_ids, "started_at": _now()},
    )


async def follow_ups_finished(db: Any, executed: int) -> None:
    await _set(
        db,
        FOLLOW_UPS,
        {"running": 0, "prospect_ids": [], "finished_at": _now(), "last_executed": executed},
    )


def _fresh(doc: dict[str, Any], now: datetime) -> bool:
    updated = _aware(doc.get("updated_at"))
    return updated is not None and now - updated <= STALE_AFTER


async def snapshot(
    db: Any,
    *,
    poll_seconds: int,
    email_enabled: bool,
    email_state: dict[str, Any],
    outbox: dict[str, int],
    visible: list[int] | None = None,
) -> dict[str, Any]:
    """Ce que montre la bulle : la boîte (phase, dernier passage, prochain, échec), commune à
    l'équipe ; les messages validés en attente d'envoi (`outbox`, déjà restreint par l'appelant)
    et les relances en cours, limitées aux prospects `visible` (None : administrateur, tout)."""
    now = _now()
    docs = {d["_id"]: d async for d in db[BACKGROUND_ACTIVITY].find({})}
    email = docs.get(EMAIL, {})
    follow = docs.get(FOLLOW_UPS, {})
    last_run = _aware(email_state.get("last_run_at"))
    active = _fresh(email, now) and email.get("phase") in ("receiving", "sending")
    running = 0
    if _fresh(follow, now):
        ids = follow.get("prospect_ids") or []
        running = (
            int(follow.get("running") or 0) if visible is None else len(set(ids) & set(visible))
        )
    return {
        "email": {
            "enabled": email_enabled,
            "phase": email.get("phase") if active else None,
            "last_run_at": last_run,
            "next_run_at": last_run + timedelta(seconds=poll_seconds)
            if (email_enabled and last_run)
            else None,
            "failed": bool(email_state.get("last_error")),
        },
        "outbox": {
            "waiting": int(outbox.get("not_sent", 0)),
            "sending": int(outbox.get("sending", 0)),
        },
        "follow_ups": {
            "running": running,
            "started_at": _aware(follow.get("started_at")) if running else None,
        },
    }

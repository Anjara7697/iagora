"""Déclenchement automatique de l'agent et exécution des relances programmées (F-06, F-16).

- `reply_to_message` : tâche de fond lancée dès qu'un message du prospect est enregistré ; l'agent
  prépare sa réponse (brouillon en mode assisté, rien en mode manuel). Un verrou par conversation
  évite deux réponses simultanées : le second passage voit que l'agent a déjà répondu et s'arrête.
- `follow_up_loop` exécute aussi les rappels de rendez-vous (`services/appointment_reminders`) et
  les alertes des conseillers (`services/advisor_alerts`).
- `run_due_follow_ups` : relance les prospects restés silencieux. Garde-fous : jours ouvrés de 8 h
  à 19 h (heure de Paris), arrêt en mode manuel, jamais vers un prospect désinscrit ou qui a
  répondu, au plus `follow_up_max_per_silence` relances sans réponse. Une relance est « réclamée »
  de façon atomique : deux processus ne peuvent pas envoyer la même.
"""

import asyncio
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.runtime import run_agent
from app.config import Settings
from app.graph.ports import Calendar, KnowledgeBase, LanguageModel
from app.integrations.email.base import EmailClient
from app.integrations.email.factory import create_email_client
from app.models import CampaignProspect, CampaignSource, FollowUp, Prospect
from app.models.enums import FollowUpStatus
from app.services import (
    advisor_alerts,
    agent_settings,
    appointment_reminders,
    background_activity,
    commercial_context,
    conversations,
    drafts,
    email_sync,
    lease,
)
from app.services.agent_events import enqueue_reply
from app.services.agent_settings import AgentMode
from app.services.errors import ConflictError, NotFoundError
from app.services.prospects import get_prospect
from app.services.send_window import in_send_window

logger = logging.getLogger(__name__)
MAX_FOLLOW_UP_ERRORS = 3  # erreurs techniques successives avant abandon d'une relance
FOLLOW_UP_RETRY_DELAY = timedelta(minutes=10)  # multiplié par le nombre d'erreurs
META_CONSENT_HANDOFF = {
    "reason": "consentement_meta_a_confirmer",
    "summary": "Lead Meta reçu sans case de consentement cochée : l'agent ne lui a pas écrit.",
    "recommended_action": (
        "Vérifier le consentement (formulaire Meta, échange direct), l'enregistrer sur la fiche, "
        "puis répondre ou rendre la main à l'agent."
    ),
}
MAX_EVENT_ERRORS = 5  # erreurs successives avant abandon d'une entrée de la file de l'agent
BATCH = 50

SessionFactory = Callable[[], AsyncSession]


async def reply_to_message(
    conversation_id: str,
    *,
    session_factory: SessionFactory,
    db: Any,
    llm: LanguageModel,
    calendar: Calendar,
    knowledge: KnowledgeBase,
    event_id: str | None = None,
) -> None:
    """Prépare la réponse de l'agent au dernier message du prospect (tâche de fond)."""
    current_id = await enqueue_reply(db, conversation_id)
    if event_id is not None and event_id != current_id:
        await db["agent_events"].update_one(
            {"_id": event_id},
            {
                "$set": {
                    "completed": True,
                    "completed_at": datetime.now(UTC),
                    "superseded": True,
                }
            },
        )
        return
    event_id = current_id
    if await db["agent_events"].find_one({"_id": event_id, "completed": True}):
        return
    # Une panne ou un contexte manquant garde la demande rejouable, sans boucle serrée.
    await db["agent_events"].update_one(
        {"_id": event_id},
        {
            "$set": {
                "next_attempt_at": datetime.now(UTC) + timedelta(seconds=60),
            }
        },
    )
    try:
        async with session_factory() as session:
            doc = await conversations.get_doc(db, conversation_id)
            prospect = await get_prospect(session, doc["prospect_id"])
            if (
                doc["status"] == "open"
                and prospect.consent_status.value == "unknown"
                and ("meta" in (prospect.profile or {}))
            ):
                # Lead Meta sans case de consentement cochée : l'agent n'écrit pas ; un conseiller
                # confirme d'abord (décision D-26).
                await conversations.set_handoff(db, conversation_id, META_CONSENT_HANDOFF)
            meta_unconfirmed = prospect.consent_status.value == "unknown" and "meta" in (
                prospect.profile or {}
            )
            if (
                doc["status"] != "open"
                or prospect.consent_status.value == "opted_out"
                or meta_unconfirmed
            ):
                await db["agent_events"].update_one(
                    {"_id": event_id},
                    {
                        "$set": {
                            "completed": True,
                            "completed_at": datetime.now(UTC),
                            "cancelled": True,
                        }
                    },
                )
                return
            selected = (await commercial_context.memberships(session, [doc["prospect_id"]])).get(
                doc["prospect_id"]
            )
            if selected is None or not await commercial_context.is_active(session, selected):
                return  # file À attribuer : pas de scoring ni de message sans campagne
            await run_agent(
                session,
                db,
                llm=llm,
                calendar=calendar,
                knowledge=knowledge,
                conversation_id=conversation_id,
                event_id=event_id,
            )
            now = datetime.now(UTC)
            await db["agent_events"].update_one(
                {"_id": event_id},
                {"$set": {"completed": True, "at": now, "completed_at": now}},
                upsert=True,
            )
    except (ConflictError, NotFoundError) as exc:
        logger.info("Réponse automatique ignorée (%s) : %s", conversation_id, exc)
    except Exception:
        logger.exception("Réponse automatique en erreur (conversation %s)", conversation_id)


@dataclass
class FollowUpSummary:
    executed: int = 0
    cancelled: int = 0
    skipped: str | None = None  # raison globale (mode manuel, hors fenêtre)
    notes: list[str] = field(default_factory=list)


async def _claim(session: AsyncSession, follow_up_id: int, now: datetime) -> bool:
    """Passe la relance à « exécutée » si elle est encore programmée (atomique)."""
    result = await session.execute(
        update(FollowUp)
        .where(FollowUp.id == follow_up_id, FollowUp.status == FollowUpStatus.SCHEDULED)
        .values(status=FollowUpStatus.EXECUTED, executed_at=now)
    )
    await session.commit()
    return bool(getattr(result, "rowcount", 0) == 1)


async def _cancel(session: AsyncSession, follow_up_id: int, note: str) -> None:
    follow_up = await session.get(FollowUp, follow_up_id)
    if follow_up is not None:
        follow_up.status = FollowUpStatus.CANCELLED
        follow_up.reason = f"{follow_up.reason or 'Relance'} — annulée : {note}"[:1000]
        await session.commit()


async def _release(session: AsyncSession, follow_up_id: int) -> None:
    """La relance n'a pas été envoyée (parcours guidé) : elle repasse à « programmée »."""
    await session.execute(
        update(FollowUp)
        .where(FollowUp.id == follow_up_id, FollowUp.status == FollowUpStatus.EXECUTED)
        .values(status=FollowUpStatus.SCHEDULED, executed_at=None)
    )
    await session.commit()


async def _retry_later(session: AsyncSession, follow_up_id: int, now: datetime) -> bool:
    """Erreur technique : nouvel essai plus tard, au plus `MAX_FOLLOW_UP_ERRORS` fois.

    Renvoie False quand le plafond est atteint : la relance est alors annulée, avec le motif,
    au lieu d'être retentée à chaque passage (AUDIT-BIZ-005)."""
    follow_up = await session.get(FollowUp, follow_up_id)
    if follow_up is None or follow_up.status is not FollowUpStatus.EXECUTED:
        return True
    follow_up.attempts = (follow_up.attempts or 0) + 1
    if follow_up.attempts >= MAX_FOLLOW_UP_ERRORS:
        follow_up.status = FollowUpStatus.CANCELLED
        note = f"{follow_up.attempts} erreurs techniques : relance abandonnée"
        follow_up.reason = f"{follow_up.reason or 'Relance'} — annulée : {note}"[:1000]
        await session.commit()
        return False
    follow_up.status = FollowUpStatus.SCHEDULED
    follow_up.executed_at = None
    follow_up.scheduled_at = now + FOLLOW_UP_RETRY_DELAY * follow_up.attempts
    await session.commit()
    return True


async def _relances_since_last_reply(
    session: AsyncSession, prospect_id: int, last_prospect_at: datetime | None, before_id: int
) -> int:
    stmt = (
        select(func.count())
        .select_from(FollowUp)
        .where(
            FollowUp.prospect_id == prospect_id,
            FollowUp.status == FollowUpStatus.EXECUTED,
            FollowUp.id != before_id,
        )
    )
    if last_prospect_at is not None:
        stmt = stmt.where(FollowUp.executed_at > last_prospect_at)
    return int(await session.scalar(stmt) or 0)


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


async def run_due_follow_ups(
    session_factory: SessionFactory,
    db: Any,
    *,
    llm: LanguageModel,
    calendar: Calendar,
    knowledge: KnowledgeBase,
    settings: Settings,
    now: datetime | None = None,
) -> FollowUpSummary:
    now = now or datetime.now(UTC)
    summary = FollowUpSummary()
    if await agent_settings.get_mode(db) is AgentMode.MANUAL:
        summary.skipped = "mode manuel (arrêt d'urgence)"
        return summary
    if not in_send_window(now, settings):
        summary.skipped = "hors de la fenêtre d'envoi"
        return summary

    # Campagnes dont les relances sont arrêtées (D-51) : leurs relances restent programmées et
    # repartent quand la campagne reprend ; elles ne bloquent pas celles des autres campagnes.
    paused = await agent_settings.campaigns_paused_for(db, agent_settings.MessageKind.FOLLOW_UP)
    async with session_factory() as session:
        query = (
            select(FollowUp.id, FollowUp.prospect_id)
            .join(Prospect, Prospect.id == FollowUp.prospect_id)
            .where(or_(Prospect.email.is_(None), ~Prospect.email.ilike("%@demo.example.com")))
            .where(FollowUp.status == FollowUpStatus.SCHEDULED, FollowUp.scheduled_at <= now)
        )
        if paused:
            query = (
                query.outerjoin(
                    CampaignProspect, CampaignProspect.id == FollowUp.campaign_prospect_id
                )
                .outerjoin(CampaignSource, CampaignSource.id == CampaignProspect.campaign_source_id)
                .where(
                    or_(
                        CampaignSource.campaign_id.is_(None),
                        CampaignSource.campaign_id.not_in(paused),
                    )
                )
            )
        rows = (await session.execute(query.order_by(FollowUp.scheduled_at).limit(BATCH))).all()
    due = [row[0] for row in rows]
    if not due:
        return summary
    # Relances en cours, visibles dans la bulle de l'agent (D-56), par périmètre de conseiller.
    await background_activity.follow_ups_started(db, [row[1] for row in rows])
    try:
        await _execute_due(
            due,
            summary,
            session_factory,
            db,
            llm=llm,
            calendar=calendar,
            knowledge=knowledge,
            settings=settings,
            now=now,
        )
    finally:
        await background_activity.follow_ups_finished(db, summary.executed)
    if summary.executed or summary.cancelled:
        logger.info("Relances : %d exécutée(s), %d annulée(s)", summary.executed, summary.cancelled)
    return summary


async def _execute_due(
    due: list[int],
    summary: FollowUpSummary,
    session_factory: SessionFactory,
    db: Any,
    *,
    llm: LanguageModel,
    calendar: Calendar,
    knowledge: KnowledgeBase,
    settings: Settings,
    now: datetime,
) -> None:
    for follow_up_id in due:
        async with session_factory() as session:
            if not await _claim(session, follow_up_id, now):
                continue  # déjà prise par un autre processus, ou annulée entre-temps
            follow_up = await session.get(FollowUp, follow_up_id)
            assert follow_up is not None  # noqa: S101 - vient d'être réclamée
            prospect = await get_prospect(session, follow_up.prospect_id)
            if prospect.consent_status.value == "opted_out":
                await _cancel(session, follow_up_id, "prospect désinscrit")
                summary.cancelled += 1
                continue
            doc = await db["conversations"].find_one(
                {"prospect_id": prospect.id, "status": "open"}, sort=[("last_message_at", -1)]
            )
            if doc is None:
                await _cancel(session, follow_up_id, "aucune conversation ouverte")
                summary.cancelled += 1
                continue
            if doc.get("simulation"):
                await _release(session, follow_up_id)
                continue  # horloge du parcours guidé : pas de relance par le worker réel
            conv_id = str(doc["_id"])
            stamps = [
                stamp
                for m in doc.get("messages", [])
                if m["role"] == "prospect" and (stamp := _aware(m.get("created_at"))) is not None
            ]
            last_prospect = max(stamps) if stamps else None
            sent = await _relances_since_last_reply(
                session, prospect.id, last_prospect, follow_up_id
            )
            if sent >= settings.follow_up_max_per_silence:
                await _cancel(session, follow_up_id, f"{sent} relances sans réponse : on s'arrête")
                summary.cancelled += 1
                continue
            try:
                await run_agent(
                    session,
                    db,
                    llm=llm,
                    calendar=calendar,
                    knowledge=knowledge,
                    conversation_id=conv_id,
                    follow_up=True,
                    follow_up_membership_id=follow_up.campaign_prospect_id,
                )
            except ConflictError as exc:
                await _cancel(session, follow_up_id, exc.message)
                summary.cancelled += 1
                summary.notes.append(f"relance {follow_up_id} : {exc.message}")
                continue
            except Exception:
                logger.exception("Relance %s en erreur", follow_up_id)
                await session.rollback()
                if await _retry_later(session, follow_up_id, now):
                    summary.notes.append(
                        f"relance {follow_up_id} : erreur technique (sera retentée)"
                    )
                else:
                    summary.cancelled += 1
                    summary.notes.append(f"relance {follow_up_id} : abandonnée après erreurs")
                continue
            summary.executed += 1


async def follow_up_loop(settings: Settings) -> None:
    """Boucle de l'exécuteur de relances (démarrée avec l'application)."""
    # Imports tardifs : ces fabriques dépendent de la couche API.
    from app.api.dependencies import get_calendar, get_knowledge_base, get_language_model
    from app.database.clients import get_mongo_db
    from app.database.session import get_sessionmaker
    from app.services import email_config, runtime_settings

    while True:
        try:
            if not await lease.acquire(
                get_mongo_db(), "follow-up-worker", settings.follow_up_interval_seconds * 3
            ):
                await asyncio.sleep(settings.follow_up_interval_seconds)
                continue  # une autre instance exécute les relances
            # Réglages de la console relus à chaque passage (fenêtre, modèle, clé…).
            current = await runtime_settings.effective(get_mongo_db(), settings)
            await run_due_follow_ups(
                lambda: get_sessionmaker()(),
                get_mongo_db(),
                llm=get_language_model(current),
                calendar=get_calendar(),
                knowledge=get_knowledge_base(current),
                settings=current,
            )
            # Même bail et même cadence : la veille d'un rendez-vous, le rappel du prospect (D-47).
            # L'événement est relu dans l'agenda : annulé ou déplacé dans Google (D-59).
            await appointment_reminders.run_due_reminders(
                lambda: get_sessionmaker()(),
                get_mongo_db(),
                settings=current,
                calendar=get_calendar(),
            )
            # Puis les alertes des conseillers (escalades, prospects chauds) par email (D-49).
            mailbox = await email_config.effective_settings(get_mongo_db(), current)
            await advisor_alerts.run_alerts(
                lambda: get_sessionmaker()(),
                get_mongo_db(),
                create_email_client(mailbox),
                settings=mailbox,
            )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Exécuteur de relances en erreur")
        await asyncio.sleep(settings.follow_up_interval_seconds)


async def email_cycle(
    settings: Settings, client: EmailClient, *, db: Any, session_factory: SessionFactory
) -> email_sync.SyncReport:
    """Un passage sur la boîte email : réception (l'agent répond aux nouveaux messages), envoi."""
    from app.api.dependencies import get_calendar, get_knowledge_base, get_language_model

    async def on_message(conversation_id: str) -> None:
        if not settings.agent_auto_reply:
            return
        await reply_to_message(
            conversation_id,
            session_factory=session_factory,
            db=db,
            llm=get_language_model(settings),
            calendar=get_calendar(),
            knowledge=get_knowledge_base(settings),
        )

    return await email_sync.run_email_cycle(session_factory, db, client, settings, on_message)


async def email_loop(settings: Settings) -> None:
    """Boucle du connecteur email. La configuration (console, à défaut `.env`) est relue à chaque
    passage : activer, désactiver ou changer de boîte ne demande pas de redémarrage."""
    from app.database.clients import get_mongo_db
    from app.database.session import get_sessionmaker
    from app.services import email_config, runtime_settings

    while True:
        poll = settings.email_poll_seconds
        try:
            db = get_mongo_db()
            effective = await email_config.effective_settings(
                db, await runtime_settings.effective(db, settings)
            )
            poll = effective.email_poll_seconds
            client = create_email_client(effective)
            if client is not None and await lease.acquire(db, "email-worker", poll * 3):
                await email_cycle(
                    effective, client, db=db, session_factory=lambda: get_sessionmaker()()
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Connecteur email en erreur")
        await asyncio.sleep(poll)


__all__ = [
    "drafts",
    "email_cycle",
    "email_loop",
    "follow_up_loop",
    "in_send_window",
    "reply_to_message",
    "run_due_follow_ups",
]


async def meta_resume_loop(settings: Settings) -> None:
    """Reprend les leads Meta restés en attente après un arrêt pendant leur traitement."""
    from app.database.clients import get_mongo_db
    from app.database.session import get_sessionmaker
    from app.services import meta_leads

    while True:
        try:
            db = get_mongo_db()
            if await lease.acquire(db, "meta-resume", 180):
                await meta_leads.resume_stale(db, get_sessionmaker(), settings)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Reprise des leads Meta en erreur")
        await asyncio.sleep(60)


async def reply_queue_loop(settings: Settings) -> None:
    """Reprend les entrées enregistrées avant un redémarrage ou une panne temporaire."""
    from app.api.dependencies import get_calendar, get_knowledge_base, get_language_model
    from app.database.clients import get_mongo_db
    from app.database.session import get_sessionmaker
    from app.services import runtime_settings

    db = get_mongo_db()
    while True:
        try:
            current = await runtime_settings.effective(db, settings)
            await run_pending_replies(
                db=db,
                session_factory=get_sessionmaker(),
                llm=get_language_model(current),
                calendar=get_calendar(),
                knowledge=get_knowledge_base(current),
            )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("File de traitement des entrées indisponible")
        await asyncio.sleep(10)


async def run_pending_replies(
    *,
    db: Any,
    session_factory: SessionFactory,
    llm: LanguageModel,
    calendar: Calendar,
    knowledge: KnowledgeBase,
) -> None:
    cursor = (
        db["agent_events"]
        .find(
            {
                "completed": False,
                "next_attempt_at": {"$lte": datetime.now(UTC)},
            }
        )
        .sort("next_attempt_at", 1)
        .limit(50)
    )
    async for event in cursor:
        try:
            await reply_to_message(
                event["conversation_id"],
                session_factory=session_factory,
                db=db,
                llm=llm,
                calendar=calendar,
                knowledge=knowledge,
                event_id=event["_id"],
            )
        except NotFoundError:
            await db["agent_events"].update_one(
                {"_id": event["_id"]},
                {"$set": {"completed": True, "completed_at": datetime.now(UTC), "cancelled": True}},
            )
        except Exception as exc:
            errors = int(event.get("errors", 0)) + 1
            if errors >= MAX_EVENT_ERRORS:
                # Abandon tracé : le message du prospect reste visible dans sa conversation, sans
                # réponse de l'agent ; la file ne boucle plus dessus (AUDIT-BIZ-005).
                update: dict[str, Any] = {
                    "completed": True,
                    "completed_at": datetime.now(UTC),
                    "failed": True,
                    "errors": errors,
                    "last_error": type(exc).__name__,
                }
                logger.exception("Entrée %s abandonnée après %d erreurs", event["_id"], errors)
            else:
                update = {
                    "errors": errors,
                    "last_error": type(exc).__name__,
                    "next_attempt_at": datetime.now(UTC) + timedelta(seconds=60 * errors),
                }
                logger.exception("Traitement d'une entrée en erreur")
            await db["agent_events"].update_one({"_id": event["_id"]}, {"$set": update})

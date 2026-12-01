"""Synchronisation de la boîte email : messages reçus -> conversations, messages validés -> envoi.

Réception (`sync_inbound`) : chaque email non lu devient un message du prospect (le prospect est
créé s'il est inconnu). L'email n'est marqué « lu » qu'après traitement ; l'en-tête Message-ID
sert d'identifiant d'idempotence : relire un email ne crée jamais de doublon.

Envoi (`deliver_outbox`) : les messages `delivery: not_sent` d'une conversation email (validés
par un conseiller, ou réponses directes en mode automatique) sont envoyés un par un. Chaque
message est « réclamé » de façon atomique (`sending`) avant l'envoi : deux processus ne
l'envoient jamais deux fois. Garde-fous : envoi désactivé par défaut, bac à sable de
destinataires, jamais vers un prospect désinscrit (S-03), trois essais au plus.

Cycle de vie de `metadata.delivery` : not_sent -> sending -> sent | failed | blocked.
"""

import asyncio
import hashlib
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from pymongo import ReturnDocument
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.graph import policy
from app.integrations.email.base import EmailClient, EmailError, InboundEmail, OutboundEmail
from app.models import Prospect
from app.models.enums import ConsentStatus, SenderType
from app.schemas.conversation import ConversationCreate, MessageCreate
from app.schemas.prospect import ProspectIngest
from app.services import (
    agent_events,
    agent_settings,
    application_intake,
    background_activity,
    campaign_files,
    commercial_context,
    conversations,
    drafts,
    email_assets,
    email_format,
    enrollment_intake,
    follow_ups,
)
from app.services.agent_settings import AgentMode
from app.services.errors import ConflictError, NotFoundError
from app.services.prospects import find_existing, get_prospect, ingest_prospect
from app.services.send_window import in_send_window

logger = logging.getLogger(__name__)

CHANNEL = "email"
STATE_ID = "email_sync"
MAX_ATTEMPTS = 3
# Au-delà, un message resté « en cours d'envoi » vient d'un arrêt pendant l'envoi (AUDIT-DATA-004).
SENDING_STALE_AFTER = timedelta(minutes=15)
INTERRUPTED = (
    "Envoi interrompu par un arrêt du serveur : vérifiez dans les éléments envoyés de la boîte "
    "avant de relancer, le message est peut-être déjà parti."
)
OUTBOX_BATCH = 20
# Premiers contacts (l'agent écrit en premier, souvent après un import) : au plus 5 par passage
# (environ 300 par heure) et seulement dans la fenêtre d'envoi, pour ménager la réputation de la
# boîte et ses limites d'envoi. Les réponses aux prospects ne sont pas concernées.
FIRST_CONTACTS_PER_CYCLE = 5
DEFAULT_SUBJECT = "DATUM Academy"
DEMO_DOMAINS = ("@demo.example.com", "@example.com", "@example.org", "@example.net")

SessionFactory = Callable[[], AsyncSession]
OnMessage = Callable[[str], Awaitable[None]]  # reçoit l'identifiant de la conversation


@dataclass
class SyncReport:
    received: int = 0
    duplicates: int = 0
    skipped: int = 0
    errors: int = 0
    sent: int = 0
    blocked: int = 0
    failed: int = 0
    retried: int = 0
    notes: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if k != "notes"} | {"notes": self.notes[:20]}


def _now() -> datetime:
    return datetime.now(UTC)


def _split_name(display: str, address: str) -> tuple[str | None, str | None]:
    name = display.strip() or address.split("@")[0].replace(".", " ").replace("_", " ").strip()
    first, _, last = name.partition(" ")
    return (first.title()[:100] or None), (last.strip().title()[:100] or None)


# --- Réception ---


async def _count_failure(db: Any, message_id: str) -> int:
    key = "failures." + hashlib.sha256(message_id.encode()).hexdigest()[:24]
    doc = await db[agent_settings.COLLECTION].find_one_and_update(
        {"_id": STATE_ID},
        {"$inc": {key: 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    counts = (doc or {}).get("failures", {})
    return int(counts.get(key.split(".", 1)[1], 0))


async def _ingest_email(
    session_factory: SessionFactory,
    db: Any,
    mail: InboundEmail,
    settings: Settings,
    report: SyncReport,
) -> str | None:
    """Enregistre un email reçu. Retourne l'identifiant de conversation à traiter par l'agent,
    ou None (doublon, expéditeur ignoré, message suspect)."""
    async with session_factory() as session:
        evidence = await asyncio.to_thread(application_intake.document_evidence, mail)
        enrollment = await enrollment_intake.review(session, mail, evidence)
        if enrollment is None and enrollment_intake.looks_like_confirmation(mail, evidence):
            report.skipped += 1
            report.notes.append(
                f"confirmation d'inscription non rattachée : email {mail.uid} à vérifier"
            )
            return None
        if mail.is_automatic and enrollment is None:
            report.skipped += 1
            return None
        first, last = _split_name(mail.from_name, mail.from_address)
        ingest = ProspectIngest(
            first_name=first,
            last_name=last,
            email=mail.from_address,
            channel=CHANNEL,
            consent_granted=True,  # le prospect nous écrit de lui-même
            consent_source="email_inbound",
        )
        if enrollment is not None:
            prospect = await session.get(Prospect, enrollment.prospect_id)
            if prospect is None:  # la fiche a été supprimée entre la détection et le chargement
                return None
        else:
            if (
                not settings.email_create_unknown_senders
                and await find_existing(session, ingest) is None
            ):
                report.skipped += 1
                report.notes.append("expéditeur inconnu ignoré")
                return None
            prospect, _, _ = await ingest_prospect(session, ingest)
        conversation, created = await conversations.create_conversation(
            session, db, ConversationCreate(prospect_id=prospect.id, channel=CHANNEL)
        )
        content = mail.text.strip() or mail.subject.strip() or "(message vide)"
        if (
            enrollment is not None
            and mail.from_address.casefold() != (prospect.email or "").casefold()
        ):
            content = f"Preuve reçue de {mail.from_address}\n\n{content}"[:20_000]
        if created and mail.subject.strip():
            content = f"{mail.subject.strip()}\n\n{content}"[:20_000]
        message, is_new = await conversations.add_message(
            session,
            db,
            conversation.id,
            MessageCreate(
                role=SenderType.PROSPECT,
                content=content,
                external_message_id=mail.message_id[:255],
                metadata={
                    "email": {
                        "subject": mail.subject[:300],
                        "in_reply_to": mail.in_reply_to,
                        "references": mail.references[-20:],
                        "suspect": mail.suspect,
                        "from_address": mail.from_address,
                        "evidence_only": enrollment is not None,
                    }
                },
            ),
        )
        if not is_new:
            report.duplicates += 1
            return None
        if enrollment is not None:
            await conversations.set_handoff(db, conversation.id, enrollment.sheet)
            report.received += 1
            report.notes.append(f"inscription à vérifier : prospect {prospect.id}")
            return None
        review = await application_intake.review_sheet(session, mail, evidence)
        if review and not policy.is_opt_out(message.content):
            await conversations.set_handoff(db, conversation.id, review)
            report.received += 1
            report.notes.append(f"candidature à vérifier : prospect {prospect.id}")
            return None
        if (
            settings.agent_auto_reply
            and not mail.suspect
            and not policy.is_opt_out(message.content)
        ):
            await agent_events.enqueue_reply(
                db, conversation.id, delay=timedelta(seconds=settings.email_reply_grouping_seconds)
            )
        report.received += 1
        if policy.is_opt_out(message.content):
            report.notes.append(f"désinscription reçue par email : prospect {prospect.id}")
            return None
        if mail.suspect:
            report.notes.append(f"message suspect (authentification en échec) : {message.id}")
            return None  # visible dans la conversation, mais l'agent ne répond pas
        return conversation.id


async def sync_inbound(
    session_factory: SessionFactory,
    db: Any,
    client: EmailClient,
    settings: Settings,
    on_message: OnMessage | None = None,
) -> SyncReport:
    """Enregistre les emails non lus. L'agent répond ensuite une seule fois par conversation, à
    tous les messages reçus : immédiatement si `email_reply_grouping_seconds` vaut 0, sinon par sa
    file une fois le délai écoulé après le dernier email (emails rapprochés regroupés)."""
    report = SyncReport()
    to_answer: list[str] = []  # conversations à traiter, dans l'ordre d'arrivée, sans doublon
    for mail in await client.fetch_unseen():
        try:
            conversation_id: str | None = None
            if mail.from_address == settings.email_sender_address:
                report.skipped += 1  # notre propre message
            else:
                conversation_id = await _ingest_email(session_factory, db, mail, settings, report)
            await client.mark_seen(mail.uid)
        except Exception:
            logger.exception("Email %s non traité", mail.uid)
            report.errors += 1
            if await _count_failure(db, mail.message_id) >= MAX_ATTEMPTS:
                # Email « poison » : après plusieurs échecs on le met de côté pour ne pas boucler.
                report.notes.append(f"email {mail.uid} abandonné après {MAX_ATTEMPTS} échecs")
                await client.mark_seen(mail.uid)
            continue
        if conversation_id and conversation_id not in to_answer:
            to_answer.append(conversation_id)
    if on_message is None or settings.email_reply_grouping_seconds > 0:
        return report  # la file de l'agent répondra après le délai de regroupement
    for conversation_id in to_answer:
        try:
            await on_message(conversation_id)
        except Exception:  # l'email est enregistré : une panne de l'agent ne bloque pas la suite
            logger.exception("Réponse automatique en erreur (conversation %s)", conversation_id)
            report.errors += 1
    return report


# --- Envoi -------------------------------------------------------------------------------------


def _outbound_candidates(doc: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        m
        for m in doc.get("messages", [])
        if (m.get("metadata") or {}).get("delivery") == "not_sent"
        and m.get("role") in (SenderType.AGENT.value, SenderType.ADVISOR.value)
    ]


async def _claim(db: Any, conversation_id: Any, message_id: str) -> bool:
    result = await db[conversations.COLLECTION].update_one(
        {
            "_id": conversation_id,
            "messages": {
                "$elemMatch": {"id": message_id, "metadata.delivery": "not_sent"},
            },
        },
        {
            "$set": {
                "messages.$.metadata.delivery": "sending",
                "messages.$.metadata.sending_at": _now(),
            }
        },
    )
    return bool(result.modified_count == 1)


async def flag_interrupted_sends(db: Any, *, now: datetime | None = None) -> int:
    """Passe en échec, avec un motif explicite, les messages restés « en cours d'envoi ».

    Rien n'est renvoyé automatiquement (le message est peut-être parti) : le conseiller vérifie,
    puis relance s'il le faut. Un message sans `sending_at` date d'avant ce suivi : il est
    ancien."""
    now = now or _now()
    cutoff = now - SENDING_STALE_AFTER
    flagged = 0
    async for doc in db[conversations.COLLECTION].find(
        {"channel": CHANNEL, "messages.metadata.delivery": "sending"}
    ):
        for message in doc.get("messages", []):
            meta = message.get("metadata") or {}
            if meta.get("delivery") != "sending":
                continue
            started = meta.get("sending_at")
            if isinstance(started, datetime) and started.tzinfo is None:
                started = started.replace(tzinfo=UTC)
            if isinstance(started, datetime) and started > cutoff:
                continue  # envoi en cours
            result = await db[conversations.COLLECTION].update_one(
                {
                    "_id": doc["_id"],
                    "messages": {
                        "$elemMatch": {"id": message["id"], "metadata.delivery": "sending"}
                    },
                },
                {
                    "$set": {
                        "messages.$.metadata.delivery": "failed",
                        "messages.$.metadata.delivery_info": {
                            **(meta.get("delivery_info") or {}),
                            "error": INTERRUPTED,
                            "interrupted": True,
                            "at": now,
                        },
                    }
                },
            )
            if result.modified_count:
                flagged += 1
                logger.warning("Envoi interrompu signalé (message %s)", message["id"])
    return flagged


async def _finish(
    db: Any, conversation_id: Any, message: dict[str, Any], delivery: str, **info: Any
) -> None:
    """Écrit l'issue de l'envoi (une seule mise à jour : on remplace `metadata`)."""
    metadata = dict(message.get("metadata") or {})
    previous = dict(metadata.get("delivery_info") or {})
    metadata["delivery"] = delivery
    metadata["delivery_info"] = previous | info
    await db[conversations.COLLECTION].update_one(
        {
            "_id": conversation_id,
            "messages": {"$elemMatch": {"id": message["id"], "metadata.delivery": "sending"}},
        },
        {"$set": {"messages.$.metadata": metadata}},
    )


def _thread_headers(
    doc: dict[str, Any], message: dict[str, Any]
) -> tuple[str, str | None, list[str]]:
    """Objet « Re: … » et en-têtes de fil, d'après le dernier email du prospect avant ce message."""
    previous = [
        m
        for m in doc.get("messages", [])
        if m.get("role") == SenderType.PROSPECT.value
        and m.get("created_at") is not None
        and m["created_at"] <= message["created_at"]
    ]
    if not previous:
        # Premier contact : l'objet écrit par l'agent (D-38), sinon l'objet de secours.
        subject = ((message.get("metadata") or {}).get("subject") or "").strip()
        return (subject or DEFAULT_SUBJECT)[:300], None, []
    last = max(previous, key=lambda m: m["created_at"])
    info = (last.get("metadata") or {}).get("email") or {}
    subject = (info.get("subject") or "").strip() or DEFAULT_SUBJECT
    if not subject.lower().startswith(("re:", "réf:")):
        subject = f"Re: {subject}"
    in_reply_to = last.get("external_message_id")
    references = [*info.get("references", []), *([in_reply_to] if in_reply_to else [])]
    return subject[:300], in_reply_to, references[-20:]


@dataclass
class _SendAttempt:
    smtp_started: bool = False


async def _deliver_one(
    session_factory: SessionFactory,
    db: Any,
    client: EmailClient,
    settings: Settings,
    doc: dict[str, Any],
    message: dict[str, Any],
    report: SyncReport,
) -> None:
    conv_id = doc["_id"]
    if not await _claim(db, conv_id, message["id"]):
        return  # pris par un autre processus ou annulé
    attempt = _SendAttempt()
    try:
        await _deliver_claimed(session_factory, db, client, settings, doc, message, report, attempt)
    except Exception:
        if not attempt.smtp_started:
            # Panne pendant les contrôles : aucun risque de renvoyer un email déjà transmis.
            await db[conversations.COLLECTION].update_one(
                {
                    "_id": conv_id,
                    "messages": {
                        "$elemMatch": {"id": message["id"], "metadata.delivery": "sending"}
                    },
                },
                {"$set": {"messages.$.metadata.delivery": "not_sent"}},
            )
        raise


async def _deliver_claimed(
    session_factory: SessionFactory,
    db: Any,
    client: EmailClient,
    settings: Settings,
    doc: dict[str, Any],
    message: dict[str, Any],
    report: SyncReport,
    attempt: _SendAttempt,
) -> None:
    conv_id = doc["_id"]
    # Ne pas expédier un instantané lu avant un STOP, une clôture ou un arrêt d'urgence.
    doc = await conversations.get_doc(db, str(conv_id))
    message = next(m for m in doc["messages"] if m["id"] == message["id"])
    async with session_factory() as session:
        prospect = await get_prospect(session, doc["prospect_id"])
        recipient = (prospect.email or "").lower()
        opted_out = prospect.consent_status is ConsentStatus.OPTED_OUT
        follow_up_block = None
        reminder = (message.get("metadata") or {}).get("follow_up")
        if message["role"] == SenderType.AGENT.value and isinstance(reminder, dict):
            try:
                await follow_ups.eligible_membership(
                    session, prospect.id, reminder.get("membership_id")
                )
            except ConflictError as exc:
                follow_up_block = exc.message
        mode: AgentMode | None = None
        if message["role"] == SenderType.AGENT.value:
            metadata = message.get("metadata") or {}
            # Textes fixes (transfert, rappel) : réglage global seul ; sinon celui de la campagne
            # pour ce type de message (D-51).
            mode = (
                await agent_settings.get_mode(db)
                if metadata.get("mode") in drafts.NO_REVIEW_MODES
                else await agent_settings.prospect_mode(
                    session, db, prospect.id, agent_settings.kind_of_message(metadata)
                )
            )

    block: str | None = None
    if doc.get("status") == "closed":
        block = "conversation clôturée"
    elif recipient.endswith(DEMO_DOMAINS):
        block = "adresse fictive (démo) : jamais d'envoi réel"
    elif opted_out:
        block = "prospect désinscrit (S-03)"
    elif follow_up_block is not None:
        block = follow_up_block
    elif not recipient:
        block = "le prospect n'a pas d'adresse email"
    elif settings.email_sandbox_list and recipient not in settings.email_sandbox_list:
        block = "destinataire hors bac à sable"
    if block is not None:
        await _finish(db, conv_id, message, "blocked", reason=block, at=_now())
        report.blocked += 1
        return

    if mode is not None:
        if mode is AgentMode.MANUAL:
            await _finish(db, conv_id, message, "not_sent")
            report.skipped += 1
            note = (
                "envois de l'agent suspendus (arrêt d'urgence)"
                if await agent_settings.get_mode(db) is AgentMode.MANUAL
                else "envois de l'agent suspendus (campagne arrêtée)"
            )
            if note not in report.notes:
                report.notes.append(note)
            return
        metadata = message.get("metadata") or {}
        draft = metadata.get("draft")
        if draft is not None and draft.get("status") != "approved":
            await _finish(db, conv_id, message, "blocked", reason="brouillon non validé")
            report.blocked += 1
            return
        if (
            mode is AgentMode.ASSISTED
            and draft is None
            and metadata.get("mode") not in drafts.NO_REVIEW_MODES
        ):
            # Reprise après le mode auto : aucun ancien message autonome ne contourne la revue.
            message["metadata"] = {**metadata, "draft": {"status": "pending"}}
            await _finish(db, conv_id, message, "draft")
            report.skipped += 1
            report.notes.append("message automatique remis en brouillon pour validation")
            return
    # D-42 : documents joints par l'agent ; un document retiré de la campagne entre-temps bloque
    # l'envoi (le message l'annonce peut-être) au lieu de partir sans lui.
    attachments: list[tuple[str, str, bytes]] = []
    for item in (message.get("metadata") or {}).get("attachments") or []:
        try:
            found = await campaign_files.load_file(db, str(item.get("id", "")))
        except NotFoundError:
            label = str(item.get("label") or "document")
            reason = f"pièce jointe retirée de la campagne : {label}"
            await _finish(db, conv_id, message, "blocked", reason=reason, at=_now())
            report.blocked += 1
            return
        attachments.append((found.filename, found.content_type, found.data))
    subject, in_reply_to, references = _thread_headers(doc, message)
    attempts = int((message.get("metadata") or {}).get("delivery_info", {}).get("attempts", 0)) + 1
    try:
        attempt.smtp_started = True
        # La mention IA accompagne tout message rédigé par l'agent ; sa formulation dit s'il a été
        # relu et validé par un conseiller (D-32).
        draft = (message.get("metadata") or {}).get("draft") or {}
        banner = await email_assets.load_banner(db)
        rendered = email_format.render(
            message["content"],
            settings,
            ai_generated=message["role"] == SenderType.AGENT.value,
            reviewed=draft.get("status") == "approved",
            banner_src=f"cid:{email_assets.BANNER_CID}" if banner else None,
        )
        message_id = await client.send(
            OutboundEmail(
                to_address=recipient,
                subject=subject,
                text=rendered.text,
                html=rendered.html,
                in_reply_to=in_reply_to,
                references=references,
                inline_images=(
                    [(email_assets.BANNER_CID, banner.content_type, banner.data)] if banner else []
                ),
                attachments=attachments,
            )
        )
    except Exception as exc:  # EmailError, mais aussi en-tête invalide : jamais bloqué en `sending`
        if not isinstance(exc, EmailError):
            logger.exception("Envoi du message %s en erreur", message.get("id"))
        again = attempts < MAX_ATTEMPTS
        await _finish(
            db,
            conv_id,
            message,
            "not_sent" if again else "failed",
            attempts=attempts,
            error=(str(exc) if isinstance(exc, EmailError) else type(exc).__name__)[:300],
            at=_now(),
        )
        if again:
            report.retried += 1
        else:
            report.failed += 1
        report.notes.append(f"envoi {message['id']} : {exc}")
        return
    await _finish(
        db, conv_id, message, "sent", attempts=attempts, email_message_id=message_id, at=_now()
    )
    report.sent += 1


async def deliver_outbox(
    session_factory: SessionFactory,
    db: Any,
    client: EmailClient,
    settings: Settings,
    report: SyncReport | None = None,
) -> SyncReport:
    report = report or SyncReport()
    if not settings.email_send_enabled:
        report.notes.append("envoi désactivé (EMAIL_SEND_ENABLED)")
        return report
    sent_this_cycle = 0
    first_contacts_this_cycle = 0
    window_open = in_send_window(_now(), settings)
    cursor = db[conversations.COLLECTION].find(
        {
            "channel": CHANNEL,
            "simulation": {"$exists": False},
            "messages.metadata.delivery": "not_sent",
        }
    )
    # Campagnes arrêtées pour un type de message (D-51) : leurs messages attendent sans occuper
    # les places du passage ; le contrôle final reste fait à l'envoi (`_deliver_claimed`).
    paused = {
        kind: ids
        for kind in agent_settings.KINDS
        if (ids := await agent_settings.campaigns_paused_for(db, kind))
    }
    campaign_of: dict[int, int | None] = {}
    async for doc in cursor:
        for message in _outbound_candidates(doc):
            if (
                message["role"] == SenderType.AGENT.value
                and await agent_settings.get_mode(db) is AgentMode.MANUAL
            ):
                # Les réponses manuelles restent disponibles, même avec beaucoup d'emails suspendus.
                report.skipped += 1
                if "envois de l'agent suspendus (arrêt d'urgence)" not in report.notes:
                    report.notes.append("envois de l'agent suspendus (arrêt d'urgence)")
                continue
            metadata = message.get("metadata") or {}
            if (
                paused
                and message["role"] == SenderType.AGENT.value
                and metadata.get("mode") not in drafts.NO_REVIEW_MODES
            ):
                pid = int(doc["prospect_id"])
                if pid not in campaign_of:
                    async with session_factory() as session:
                        found = await commercial_context.campaign_ids(session, [pid])
                    campaign_of[pid] = found.get(pid)
                kind = agent_settings.kind_of_message(metadata)
                if campaign_of[pid] in paused.get(kind, set()):
                    report.skipped += 1
                    if "envois de l'agent suspendus (campagne arrêtée)" not in report.notes:
                        report.notes.append("envois de l'agent suspendus (campagne arrêtée)")
                    continue
            if (message.get("metadata") or {}).get("first_contact"):
                if not window_open or first_contacts_this_cycle >= FIRST_CONTACTS_PER_CYCLE:
                    report.skipped += 1
                    note = (
                        "premiers contacts en attente de la fenêtre d'envoi"
                        if not window_open
                        else "premiers contacts étalés sur les passages suivants"
                    )
                    if note not in report.notes:
                        report.notes.append(note)
                    continue
                first_contacts_this_cycle += 1
            if sent_this_cycle >= OUTBOX_BATCH:
                return report
            sent_this_cycle += 1
            try:
                await _deliver_one(session_factory, db, client, settings, doc, message, report)
            except Exception:
                logger.exception("Envoi du message %s en erreur", message.get("id"))
                report.errors += 1
    return report


# --- Cycle, état, statut -----------------------------------------------------------------------


async def run_email_cycle(
    session_factory: SessionFactory,
    db: Any,
    client: EmailClient,
    settings: Settings,
    on_message: OnMessage | None = None,
) -> SyncReport:
    """Un passage : réception puis envoi. Une panne de la boîte est consignée, jamais propagée."""
    report = SyncReport()
    error: str | None = None
    interrupted = await flag_interrupted_sends(db)
    # Phases visibles dans la bulle de l'agent (D-56) : réception, envoi, fin du passage.
    await background_activity.email_phase(db, "receiving")
    try:
        try:
            inbound = await sync_inbound(session_factory, db, client, settings, on_message)
            report = inbound
        except EmailError as exc:
            error = f"réception : {exc}"
        if interrupted:
            report.notes.append(f"{interrupted} envoi(s) interrompu(s) à vérifier")
        await background_activity.email_phase(db, "sending")
        try:
            await deliver_outbox(session_factory, db, client, settings, report)
        except EmailError as exc:
            error = f"envoi : {exc}"
    finally:
        await background_activity.email_phase(db, None)
    await db[agent_settings.COLLECTION].update_one(
        {"_id": STATE_ID},
        {"$set": {"last_run_at": _now(), "last_error": error, "last_report": report.as_dict()}},
        upsert=True,
    )
    return report


async def get_state(db: Any) -> dict[str, Any]:
    doc = await db[agent_settings.COLLECTION].find_one({"_id": STATE_ID}) or {}
    return {
        "last_run_at": doc.get("last_run_at"),
        "last_error": doc.get("last_error"),
        "last_report": doc.get("last_report"),
    }


async def outbox_counts(db: Any, match: dict[str, Any] | None = None) -> dict[str, int]:
    """Messages de l'agent par état d'envoi ; `match` restreint aux prospects visibles (D-56)."""
    rows = db[conversations.COLLECTION].aggregate(
        [
            {"$match": {"channel": CHANNEL, **(match or {})}},
            {"$unwind": "$messages"},
            {"$match": {"messages.metadata.delivery": {"$exists": True}}},
            {"$group": {"_id": "$messages.metadata.delivery", "n": {"$sum": 1}}},
        ]
    )
    return {row["_id"]: row["n"] async for row in rows}

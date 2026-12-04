"""« À traiter » : ce qui attend un conseiller (brouillons à valider, transferts, incidents).

Les priorités sont des valeurs de conception (à valider avec les conseillers) :
- situation sensible : critique ;
- demande d'un conseiller : critique si le prospect est chaud, sinon élevée ;
- incident technique (modèle, agenda, réponse non vérifiable) : élevée ;
- lacune de la base de connaissances : élevée si le prospect est chaud, sinon moyenne ;
- brouillon à valider : élevée, moyenne ou faible selon que le prospect est chaud, tiède ou froid ;
- rendez-vous passé à clôturer (réalisé ou absent, D-60) : moyenne.
"""

from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.collections import AGENT_RUNS as RUNS
from app.models import Appointment
from app.models.enums import AppointmentStatus
from app.schemas.conversation import ConversationProspect
from app.schemas.todo import (
    Priority,
    TodoAppointment,
    TodoAttachment,
    TodoDraft,
    TodoItem,
    TodoKind,
    TodoPage,
    TodoRecommendation,
    TreatedItem,
    TreatedPage,
)
from app.services import conversations, drafts, inbox
from app.services import scope as scope_service

MAX_SCANNED = 500
MAX_APPOINTMENTS = 100  # rendez-vous à clôturer lus par passage, les plus récents d'abord
INCIDENT_REASONS = {
    "llm_indisponible",
    "agenda_indisponible",
    "aucun_creneau",
    "reservation_impossible",
    "reponse_non_verifiable",
}
HOT = {"hot", "very_hot"}
_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}


def _aware(value: Any) -> datetime | None:
    if isinstance(value, datetime) and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value if isinstance(value, datetime) else None


def handoff_kind(reason: str | None) -> TodoKind:
    if reason == "inscription_a_verifier":
        return "enrollment"
    if reason == "candidature_a_verifier":
        return "application"
    if reason == "question_hors_base":
        return "kb_gap"
    if reason in INCIDENT_REASONS:
        return "incident"
    return "escalation"


def handoff_priority(kind: TodoKind, reason: str | None, level: str | None) -> Priority:
    if reason in ("situation_sensible", "donnees_personnelles"):
        return "critical"
    if kind == "incident":
        return "high"
    if kind == "kb_gap":
        return "high" if level in HOT else "medium"
    return "critical" if level in HOT else "high"


def draft_priority(level: str | None) -> Priority:
    if level in HOT:
        return "high"
    return "medium" if level == "warm" else "low"


def draft_risk(draft_meta: dict[str, Any], sources: list[str]) -> Literal["low", "medium", "high"]:
    """Faible si la réponse s'appuie sur des extraits validés, moyen sinon ; élevé si peu fiable."""
    confidence = draft_meta.get("confidence")
    if isinstance(confidence, (int, float)) and confidence < 0.6:
        return "high"
    return "low" if sources else "medium"


_HANDOFF_TITLES = {
    "enrollment": "Inscription à confirmer",
    "application": "Candidature à vérifier",
    "kb_gap": "Lacune de la base de connaissances",
    "incident": "Incident : l'agent n'a pas pu répondre",
    "escalation": "Escalade : intervention d'un conseiller",
}


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def appointments_to_close(
    session: AsyncSession,
    db: Any,
    prospect_ids: list[int] | None,
    *,
    appointment_id: int | None = None,
) -> list[TodoItem]:
    """Rendez-vous terminés encore « planifiés » : le conseiller dit s'ils ont eu lieu (D-60)."""
    if prospect_ids is not None and not prospect_ids:
        return []
    query = select(Appointment).where(
        Appointment.status == AppointmentStatus.SCHEDULED,
        Appointment.end_at < datetime.now(UTC),
    )
    if prospect_ids is not None:
        query = query.where(Appointment.prospect_id.in_(prospect_ids))
    if appointment_id is not None:
        query = query.where(Appointment.id == appointment_id)
    rows = list(
        await session.scalars(query.order_by(Appointment.end_at.desc()).limit(MAX_APPOINTMENTS))
    )
    cards = await inbox.prospect_cards(session, sorted({a.prospect_id for a in rows}))
    items: list[TodoItem] = []
    for appointment in rows:
        doc = await db["conversations"].find_one(
            {"prospect_id": appointment.prospect_id, "simulation": {"$ne": True}},
            {"channel": 1},
            sort=[("last_message_at", -1)],
        )
        end = _utc(appointment.end_at)
        items.append(
            TodoItem(
                id=f"appointment:{appointment.id}",
                kind="appointment",
                priority="medium",
                conversation_id=str(doc["_id"]) if doc else "",
                prospect=cards.get(appointment.prospect_id),
                channel=doc["channel"] if doc else "",
                title="Rendez-vous à clôturer",
                created_at=end,
                appointment=TodoAppointment(
                    id=appointment.id,
                    start_at=_utc(appointment.start_at),
                    end_at=end,
                    meeting_url=appointment.meeting_url,
                ),
                recommendation=TodoRecommendation(
                    action="Indiquer si le rendez-vous a eu lieu",
                    reason="Le rendez-vous est terminé. Son suivi alimente l'étape du prospect "
                    "et les indicateurs.",
                    risk="low",
                ),
            )
        )
    return items


async def list_todo(
    session: AsyncSession,
    db: Any,
    *,
    kind: str | None,
    limit: int,
    offset: int,
    footer: str | None = None,
    conversation_id: str | None = None,
    prospect_ids: list[int] | None = None,
) -> TodoPage:
    """`prospect_ids` : périmètre d'un conseiller (décision D-23) ; None : tout."""
    match: dict[str, Any] = {
        "$or": [
            {"status": "handed_off"},
            {"status": "open", "messages.metadata.draft.status": drafts.PENDING},
            {"opt_out_review.status": conversations.OPT_OUT_REVIEW_PENDING},
        ]
    }
    if conversation_id is not None:
        doc = await conversations.get_doc(db, conversation_id)
        match["_id"] = doc["_id"]
    match.update(scope_service.mongo_match(prospect_ids))
    docs = [
        d
        async for d in db["conversations"]
        .find(match)
        .sort([("last_message_at", -1)])
        .limit(MAX_SCANNED + 1)
    ]
    # Au-delà de MAX_SCANNED conversations, les plus anciennes ne sont pas lues : on le signale
    # au lieu de les taire (AUDIT-DATA-005).
    truncated = len(docs) > MAX_SCANNED
    docs = docs[:MAX_SCANNED]
    cards = await inbox.prospect_cards(session, [int(d["prospect_id"]) for d in docs])
    items: list[TodoItem] = []
    for doc in docs:
        card: ConversationProspect | None = cards.get(int(doc["prospect_id"]))
        level = card.level if card else None
        conv_id = str(doc["_id"])
        for message in doc.get("messages", []):
            if not drafts.is_pending(message):
                continue
            meta = message.get("metadata", {})
            sources = [str(s) for s in meta.get("sources", [])]
            run = await db[RUNS].find_one({"conversation_id": conv_id}, sort=[("started_at", -1)])
            confidence = meta.get("confidence")
            first = bool(meta.get("first_contact"))
            items.append(
                TodoItem(
                    id=f"draft:{conv_id}:{message['id']}",
                    kind="first_contact" if first else "validation",
                    priority=draft_priority(level),
                    conversation_id=conv_id,
                    prospect=card,
                    channel=doc["channel"],
                    title=(
                        "Premier contact à valider" if first else "Brouillon de réponse à valider"
                    ),
                    detail=(
                        "L'agent écrit le premier message (prospection)"
                        if first
                        else _last_prospect_text(doc)
                    ),
                    created_at=_aware(message.get("created_at")),
                    draft=TodoDraft(
                        message_id=message["id"],
                        content=message["content"],
                        sources=sources,
                        confidence=confidence,
                        created_at=_aware(message["created_at"]) or datetime.now(UTC),
                        subject=_reply_subject(doc) if doc["channel"] == "email" else None,
                        footer=footer if doc["channel"] == "email" else None,
                        attachments=[
                            TodoAttachment(**a)
                            for a in meta.get("attachments") or []
                            if isinstance(a, dict) and a.get("id") and a.get("label")
                        ],
                        instruction=meta.get("instruction"),
                    ),
                    recommendation=TodoRecommendation(
                        action=(
                            "Relire le premier message : il partira tel quel, dans la fenêtre "
                            "d'envoi"
                            if first
                            else "Valider ou modifier la réponse de l'agent"
                        ),
                        reason=(run or {}).get("reason"),
                        risk=draft_risk(meta, sources),
                        confidence=confidence,
                        sources=sources,
                    ),
                )
            )
        review = doc.get("opt_out_review") or {}
        if review.get("status") == conversations.OPT_OUT_REVIEW_PENDING:
            items.append(
                TodoItem(
                    id=f"optout:{conv_id}",
                    kind="opt_out_check",
                    priority="high",
                    conversation_id=conv_id,
                    prospect=card,
                    channel=doc["channel"],
                    title="Opposition à vérifier",
                    detail=review.get("excerpt"),
                    created_at=_aware(review.get("at")),
                    recommendation=TodoRecommendation(
                        action="Relire le message : confirmer l'opposition, ou rétablir le "
                        "consentement si ce n'était pas une demande d'arrêt",
                        reason="Désinscription enregistrée par prudence sur une formule ambiguë "
                        "(« stop », « désinscrire » dans un message long ou une question).",
                        risk="medium",
                    ),
                )
            )
        if doc["status"] == "handed_off":
            sheet = doc.get("handoff") or {}
            reason = sheet.get("reason")
            kind_ = handoff_kind(reason)
            items.append(
                TodoItem(
                    id=f"handoff:{conv_id}",
                    kind=kind_,
                    priority=handoff_priority(kind_, reason, level),
                    conversation_id=conv_id,
                    prospect=card,
                    channel=doc["channel"],
                    title=_HANDOFF_TITLES[kind_],
                    detail=sheet.get("pending_question") or sheet.get("summary"),
                    created_at=_aware(doc.get("last_message_at")),
                    handoff=sheet or None,
                    recommendation=(
                        TodoRecommendation(
                            action=sheet["recommended_action"],
                            reason=sheet.get("summary"),
                            risk="high"
                            if reason in ("situation_sensible", "donnees_personnelles")
                            else "medium",
                        )
                        if sheet.get("recommended_action")
                        else None
                    ),
                )
            )
    if conversation_id is None:
        items += await appointments_to_close(session, db, prospect_ids)
    counts: dict[str, int] = {}
    for item in items:
        counts[item.kind] = counts.get(item.kind, 0) + 1
    selected = [i for i in items if kind in (None, "", i.kind)]
    selected.sort(
        key=lambda i: (
            _ORDER[i.priority],
            -(i.created_at.timestamp() if i.created_at else 0.0),
        )
    )
    return TodoPage(
        items=selected[offset : offset + limit],
        total=len(selected),
        limit=limit,
        offset=offset,
        counts=counts,
        truncated=truncated,
    )


def _reply_subject(doc: dict[str, Any]) -> str | None:
    """« Re: objet » du dernier email du prospect (même règle que l'envoi)."""
    for message in reversed(doc.get("messages", [])):
        if message.get("role") == "prospect":
            subject = ((message.get("metadata") or {}).get("email") or {}).get("subject")
            if not subject:
                return "DATUM Academy"
            return subject if subject.lower().startswith(("re:", "réf:")) else f"Re: {subject}"
    return None


async def treated(
    session: AsyncSession, db: Any, *, hours: int = 24, prospect_ids: list[int] | None = None
) -> TreatedPage:
    """Brouillons décidés (validés ou refusés) sur la période, avec l'état d'envoi."""
    since = datetime.now(UTC) - timedelta(hours=hours)
    docs = [
        d
        async for d in db["conversations"]
        .find(
            {
                "messages.metadata.draft.decided_at": {"$gte": since},
                **scope_service.mongo_match(prospect_ids),
            }
        )
        .sort([("last_message_at", -1)])
        .limit(MAX_SCANNED + 1)
    ]
    truncated = len(docs) > MAX_SCANNED
    docs = docs[:MAX_SCANNED]
    cards = await inbox.prospect_cards(session, [int(d["prospect_id"]) for d in docs])
    items: list[TreatedItem] = []
    for doc in docs:
        conv_id = str(doc["_id"])
        for message in doc.get("messages", []):
            meta = message.get("metadata") or {}
            draft = meta.get("draft") or {}
            decided = _aware(draft.get("decided_at"))
            status = draft.get("status")
            if decided is None or decided < since or status not in ("approved", "rejected"):
                continue
            info = meta.get("delivery_info") or {}
            delivery = meta.get("delivery")
            execution = "rejected" if status == "rejected" else "approved"
            if status == "approved" and delivery in ("sending", "sent", "failed", "blocked"):
                execution = delivery
            items.append(
                TreatedItem(
                    id=f"draft:{conv_id}:{message['id']}",
                    conversation_id=conv_id,
                    prospect=cards.get(int(doc["prospect_id"])),
                    channel=doc["channel"],
                    decision=status,
                    decided_at=decided,
                    decided_by=draft.get("decided_by"),
                    edited=bool(draft.get("edited")),
                    content=message["content"],
                    reason=draft.get("reason"),
                    execution=execution,
                    execution_detail=info.get("reason") or info.get("error"),
                )
            )
    items.sort(key=lambda i: i.decided_at or datetime.min.replace(tzinfo=UTC), reverse=True)
    return TreatedPage(items=items, total=len(items), hours=hours, truncated=truncated)


def _last_prospect_text(doc: dict[str, Any]) -> str | None:
    for message in reversed(drafts.live_messages(doc.get("messages", []))):
        if message["role"] == "prospect":
            return str(message["content"])
    return None

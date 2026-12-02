from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status

from app.agents import runtime
from app.api.dependencies import (
    ANY_ROLE,
    CAN_WRITE,
    VISIBLE_CONVERSATION,
    CalendarDep,
    CurrentScope,
    CurrentUser,
    DbSession,
    KnowledgeDep,
    Llm,
    MongoDb,
    SettingsDep,
)
from app.models.enums import UserRole
from app.schemas.agent import AgentRunResult
from app.schemas.conversation import MessageRead
from app.schemas.todo import (
    AgentModeRead,
    AgentModeUpdate,
    BatchResult,
    DraftApprove,
    DraftRegenerate,
    DraftReject,
    FirstContactApproval,
    OptOutReviewDecision,
    TodoItem,
    TodoPage,
    TreatedPage,
)
from app.services import agent_settings, drafts, email_format, prospects
from app.services import conversations as conversation_service
from app.services import scope as scope_service
from app.services import todo as todo_service
from app.services.agent_settings import AgentMode
from app.services.errors import ConflictError, NotFoundError

router = APIRouter(tags=["assisted-mode"], dependencies=[ANY_ROLE])


@router.get("/todo", response_model=TodoPage)
async def list_todo(
    session: DbSession,
    db: MongoDb,
    settings: SettingsDep,
    scope: CurrentScope,
    kind: Annotated[
        str | None,
        Query(
            pattern=(
                "^(validation|first_contact|escalation|kb_gap|incident|application|enrollment"
                "|opt_out_check|appointment)$"
            )
        ),
    ] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TodoPage:
    """Ce qui attend un conseiller : brouillons à valider, transferts, lacunes, incidents."""
    return await todo_service.list_todo(
        session,
        db,
        kind=kind,
        limit=limit,
        offset=offset,
        footer=email_format.footer_text(settings, reviewed=True),
        prospect_ids=await scope_service.prospect_ids(session, scope),
    )


@router.get("/todo/treated", response_model=TreatedPage)
async def list_treated(
    session: DbSession,
    db: MongoDb,
    scope: CurrentScope,
    hours: Annotated[int, Query(ge=1, le=168)] = 24,
) -> TreatedPage:
    """Brouillons déjà validés ou refusés, avec l'état d'envoi (la trace reste lisible)."""
    return await todo_service.treated(
        session, db, hours=hours, prospect_ids=await scope_service.prospect_ids(session, scope)
    )


@router.get("/todo/item", response_model=TodoItem)
async def get_todo_item(
    session: DbSession,
    db: MongoDb,
    settings: SettingsDep,
    scope: CurrentScope,
    id: Annotated[str, Query(min_length=1, max_length=200)],
) -> TodoItem:
    parts = id.split(":")
    if len(parts) == 2 and parts[0] == "appointment" and parts[1].isdigit():
        found = await todo_service.appointments_to_close(
            session,
            db,
            await scope_service.prospect_ids(session, scope),
            appointment_id=int(parts[1]),
        )
        if found:
            return found[0]
        raise NotFoundError("Ce rendez-vous n’est plus à clôturer ; consultez Rendez-vous")
    if not (
        (len(parts) == 3 and parts[0] == "draft")
        or (len(parts) == 2 and parts[0] in ("handoff", "optout"))
    ):
        raise NotFoundError("Élément à traiter introuvable")
    result = await todo_service.list_todo(
        session,
        db,
        kind=None,
        limit=200,
        offset=0,
        footer=email_format.footer_text(settings, reviewed=True),
        conversation_id=parts[1],
        prospect_ids=await scope_service.prospect_ids(session, scope),
    )
    for item in result.items:
        if item.id == id:
            return item
    raise NotFoundError("Cet élément n’est plus à traiter ; consultez la conversation")


@router.get("/agent/mode", response_model=AgentModeRead)
async def get_agent_mode(db: MongoDb) -> AgentModeRead:
    setting = await agent_settings.get_setting(db)
    return AgentModeRead(
        mode=setting.mode, updated_by=setting.updated_by, updated_at=setting.updated_at
    )


@router.put("/agent/mode", response_model=AgentModeRead, dependencies=[CAN_WRITE])
async def set_agent_mode(payload: AgentModeUpdate, db: MongoDb, user: CurrentUser) -> AgentModeRead:
    """Mode de l'agent. Tout conseiller peut passer en `manual` (arrêt d'urgence) ou en `assisted` ;
    seul un administrateur peut autoriser l'envoi sans validation (`auto`)."""
    if payload.mode is AgentMode.AUTO and not agent_settings.auto_mode_allowed():
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=(
                "Mode automatique désactivé en production : "
                "chaque réponse est validée par un conseiller"
            ),
        )
    if payload.mode is AgentMode.AUTO and user.role is not UserRole.ADMIN:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Seul un administrateur peut désactiver la validation"
        )
    setting = await agent_settings.set_mode(db, payload.mode, user.id)
    return AgentModeRead(
        mode=setting.mode, updated_by=setting.updated_by, updated_at=setting.updated_at
    )


async def _guard_consent(session: DbSession, db: MongoDb, conversation_id: str) -> None:
    doc = await conversation_service.get_doc(db, conversation_id)
    prospect = await prospects.get_prospect(session, int(doc["prospect_id"]))
    if prospect.consent_status.value == "opted_out":
        raise ConflictError("Le prospect s'est désinscrit : aucun message ne peut partir (S-03)")


@router.post(
    "/conversations/{conversation_id}/drafts/{message_id}/approve",
    response_model=MessageRead,
    dependencies=[CAN_WRITE, VISIBLE_CONVERSATION],
)
async def approve_draft(
    conversation_id: str,
    message_id: str,
    payload: DraftApprove,
    session: DbSession,
    db: MongoDb,
    user: CurrentUser,
) -> MessageRead:
    """Valide le brouillon (éventuellement modifié) : il devient un message prêt à partir."""
    await _guard_consent(session, db, conversation_id)
    return await drafts.approve(db, conversation_id, message_id, user.id, payload.content)


@router.post("/todo/first-contacts/approve", response_model=BatchResult, dependencies=[CAN_WRITE])
async def approve_first_contacts(
    payload: FirstContactApproval,
    session: DbSession,
    db: MongoDb,
    user: CurrentUser,
    scope: CurrentScope,
) -> BatchResult:
    """Valide ensemble des premiers contacts relus dans la file (sans modification). Seuls des
    brouillons « premier contact » en attente, visibles et non désinscrits, sont validés ; les
    autres sont ignorés et comptés. Les envois restent étalés dans la fenêtre d'envoi."""
    approved = skipped = 0
    for ref in payload.drafts:
        try:
            doc = await conversation_service.get_doc(db, ref.conversation_id)
            await scope_service.ensure_visible(session, scope, int(doc["prospect_id"]))
            message = next(
                (m for m in doc.get("messages", []) if m.get("id") == ref.message_id), None
            )
            if (
                message is None
                or not drafts.is_pending(message)
                or not (message.get("metadata") or {}).get("first_contact")
            ):
                skipped += 1
                continue
            await _guard_consent(session, db, ref.conversation_id)
            await drafts.approve(db, ref.conversation_id, ref.message_id, user.id, None)
            approved += 1
        except (ConflictError, NotFoundError):
            skipped += 1
    return BatchResult(approved=approved, skipped=skipped)


@router.post(
    "/conversations/{conversation_id}/drafts/{message_id}/reject",
    response_model=MessageRead,
    dependencies=[CAN_WRITE, VISIBLE_CONVERSATION],
)
async def reject_draft(
    conversation_id: str,
    message_id: str,
    payload: DraftReject,
    db: MongoDb,
    user: CurrentUser,
) -> MessageRead:
    """Refuse le brouillon, avec un motif : rien ne part et le fil est de nouveau libre."""
    return await drafts.reject(db, conversation_id, message_id, user.id, payload.reason)


@router.post(
    "/conversations/{conversation_id}/messages/{message_id}/retry-delivery",
    response_model=MessageRead,
    dependencies=[CAN_WRITE, VISIBLE_CONVERSATION],
)
async def retry_delivery(conversation_id: str, message_id: str, db: MongoDb) -> MessageRead:
    """Relance l'envoi d'un message validé dont l'envoi a échoué ou été bloqué."""
    return await drafts.retry_delivery(db, conversation_id, message_id)


@router.post(
    "/conversations/{conversation_id}/drafts/{message_id}/regenerate",
    response_model=AgentRunResult,
    status_code=status.HTTP_201_CREATED,
    dependencies=[CAN_WRITE, VISIBLE_CONVERSATION],
)
async def regenerate_draft(
    conversation_id: str,
    message_id: str,
    session: DbSession,
    db: MongoDb,
    user: CurrentUser,
    llm: Llm,
    calendar: CalendarDep,
    knowledge: KnowledgeDep,
    payload: DraftRegenerate | None = None,
) -> AgentRunResult:
    """Remplace le brouillon par une nouvelle version rédigée par l'agent. Une consigne du
    conseiller (« plus court », « parle du financement ») peut guider cette version : elle ne
    lève aucune règle (faits sourcés, vouvoiement, une question au plus, pas de rendez-vous
    proposé par le modèle) et reste tracée dans « Décisions de l'agent »."""
    if await agent_settings.get_mode(db) is AgentMode.MANUAL:
        raise ConflictError("Agent en mode manuel (arrêt d'urgence) : aucune réponse automatique")
    doc = await conversation_service.get_doc(db, conversation_id)
    draft = next((m for m in doc.get("messages", []) if m.get("id") == message_id), None)
    kind = agent_settings.kind_of_message((draft or {}).get("metadata"))
    if await agent_settings.prospect_mode(session, db, int(doc["prospect_id"]), kind) is (
        AgentMode.MANUAL
    ):
        raise ConflictError("Agent arrêté pour ce type de message sur cette campagne")
    instruction = payload.instruction if payload else None
    await drafts.supersede(db, conversation_id, message_id, user.id, instruction)
    return await runtime.run_agent(
        session,
        db,
        llm=llm,
        calendar=calendar,
        knowledge=knowledge,
        conversation_id=conversation_id,
        instruction=instruction,
    )


@router.post(
    "/conversations/{conversation_id}/opt-out-review",
    dependencies=[CAN_WRITE, VISIBLE_CONVERSATION],
)
async def decide_opt_out_review(
    conversation_id: str,
    payload: OptOutReviewDecision,
    session: DbSession,
    db: MongoDb,
    user: CurrentUser,
) -> dict[str, str]:
    """Opposition détectée sur une formule ambiguë (AUDIT-BIZ-004) : la confirmer, ou rétablir le
    consentement si ce n'était pas une demande d'arrêt (administrateur seulement, comme pour
    toute levée de désinscription)."""
    if payload.decision == "restore" and user.role is not UserRole.ADMIN:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Seul un administrateur peut lever une désinscription",
        )
    status_ = "restored" if payload.decision == "restore" else "confirmed"
    reason = (payload.reason or "").strip()
    if status_ == "restored" and len(reason) < prospects.MIN_RESTORE_REASON:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Motif obligatoire pour rétablir le consentement : indiquez ce qui le justifie",
        )
    doc = await conversation_service.resolve_opt_out_review(db, conversation_id, status_, user.id)
    if status_ == "restored":
        await prospects.grant_consent(
            session,
            int(doc["prospect_id"]),
            "verification_opposition",
            doc.get("channel"),
            reason=reason,
            actor_id=user.id,
        )
    return {"status": status_}

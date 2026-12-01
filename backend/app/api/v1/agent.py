from fastapi import APIRouter, status

from app.agents import runtime
from app.api.dependencies import (
    ANY_ROLE,
    CAN_WRITE,
    VISIBLE_CONVERSATION,
    VISIBLE_PROSPECT,
    CalendarDep,
    CurrentScope,
    DbSession,
    KnowledgeDep,
    Llm,
    MongoDb,
    SettingsDep,
)
from app.integrations.email.factory import has_credentials
from app.schemas.agent import AgentRunRequest, AgentRunResult
from app.schemas.agent_activity import BackgroundActivity, LiveActivity, LiveActivityItem
from app.services import (
    agent_activity,
    background_activity,
    conversations,
    email_config,
    email_sync,
    inbox,
)
from app.services import scope as scope_service

router = APIRouter(tags=["agent"], dependencies=[ANY_ROLE])


@router.post(
    "/agent/runs",
    response_model=AgentRunResult,
    status_code=status.HTTP_201_CREATED,
    dependencies=[CAN_WRITE],
)
async def run_agent(
    payload: AgentRunRequest,
    session: DbSession,
    db: MongoDb,
    llm: Llm,
    calendar: CalendarDep,
    knowledge: KnowledgeDep,
    scope: CurrentScope,
) -> AgentRunResult:
    """Exécute le workflow sur le dernier message du prospect (ou ouvre le premier contact).

    Le résultat contient la décision, sa justification, le message rédigé et la trace des noeuds.
    Le message est enregistré dans la conversation mais pas encore envoyé sur le canal
    (les connecteurs de messagerie viendront ensuite).
    """
    if scope.restricted:
        prospect_id = payload.prospect_id
        if payload.conversation_id is not None:
            prospect_id = int(
                (await conversations.get_doc(db, payload.conversation_id))["prospect_id"]
            )
        if prospect_id is not None:
            await scope_service.ensure_visible(session, scope, prospect_id)
    return await runtime.run_agent(
        session,
        db,
        llm=llm,
        calendar=calendar,
        knowledge=knowledge,
        conversation_id=payload.conversation_id,
        prospect_id=payload.prospect_id,
        channel=payload.channel,
    )


@router.get("/agent/runs/{run_id}", response_model=AgentRunResult)
async def get_run(
    run_id: str, session: DbSession, db: MongoDb, scope: CurrentScope
) -> AgentRunResult:
    run = await runtime.get_run(db, run_id)
    await scope_service.ensure_visible(session, scope, run.prospect_id)
    return run


@router.get(
    "/prospects/{prospect_id}/agent-runs",
    response_model=list[AgentRunResult],
    dependencies=[VISIBLE_PROSPECT],
)
async def list_runs(prospect_id: int, session: DbSession, db: MongoDb) -> list[AgentRunResult]:
    """Dernières exécutions de l'agent pour ce prospect (explicabilité, OB-05)."""
    return await runtime.list_runs(session, db, prospect_id)


@router.get(
    "/conversations/{conversation_id}/agent-activity",
    response_model=LiveActivity | None,
    dependencies=[VISIBLE_CONVERSATION],
)
async def conversation_activity(
    conversation_id: str, session: DbSession, db: MongoDb
) -> LiveActivity | None:
    """Ce que fait l'agent à l'instant pour cette conversation (journal en direct).

    Libellés fixes et nombres seulement : ni texte du modèle, ni contenu, ni détail d'erreur.
    `null` : rien en cours ni de récent."""
    return await agent_activity.for_conversation(session, db, conversation_id)


@router.get("/agent/activity", response_model=list[LiveActivityItem])
async def current_activity(
    session: DbSession, db: MongoDb, scope: CurrentScope
) -> list[LiveActivityItem]:
    """Conversations où l'agent travaille ou attend, dans le périmètre de l'utilisateur."""
    match = scope_service.mongo_match(await scope_service.prospect_ids(session, scope))
    items = await agent_activity.active(session, db, match)
    cards = await inbox.prospect_cards(session, [i.prospect_id for i in items])
    return [LiveActivityItem(**i.model_dump(), prospect=cards.get(i.prospect_id)) for i in items]


@router.get("/agent/background", response_model=BackgroundActivity)
async def background(
    settings: SettingsDep, db: MongoDb, session: DbSession, scope: CurrentScope
) -> BackgroundActivity:
    """Tâches de fond (D-56) : relève et envoi de la boîte email, relances en cours. Phases, heures
    et nombres seulement ; le détail d'un échec reste dans Intégrations (administrateur)."""
    # Un conseiller ne compte que ses prospects (SEC-006) ; la boîte de l'école reste commune.
    visible = await scope_service.prospect_ids(session, scope)
    mailbox = await email_config.effective_settings(db, settings)
    data = await background_activity.snapshot(
        db,
        poll_seconds=mailbox.email_poll_seconds,
        email_enabled=mailbox.email_enabled and has_credentials(mailbox),
        email_state=await email_sync.get_state(db),
        outbox=await email_sync.outbox_counts(db, scope_service.mongo_match(visible)),
        visible=visible,
    )
    return BackgroundActivity.model_validate(data)

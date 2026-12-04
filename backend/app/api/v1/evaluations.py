"""API de la page Évaluation : lancer, suivre, importer et comparer les passages d'évaluation.

Outil de recette réservé aux administrateurs et refusé en production : un passage crée des
prospects fictifs et, avec le vrai modèle, consomme du quota (voir `app/devtools/eval_runs.py`).
"""

from datetime import datetime
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.dependencies import (
    ADMIN_ONLY,
    CurrentUser,
    EmbeddingsDep,
    Llm,
    MongoDb,
    SessionFactoryDep,
    SettingsDep,
)
from app.devtools import custom_cases, eval_runs


def enabled(settings: SettingsDep) -> None:
    if settings.environment == "production":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Évaluation refusée en production")


router = APIRouter(
    prefix="/evaluations", tags=["evaluations"], dependencies=[ADMIN_ONLY, Depends(enabled)]
)


class ImportPayload(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    notes: str = Field("", max_length=4000)
    ran_at: datetime | None = Field(None, description="Date du passage (défaut : maintenant)")
    file_name: str | None = Field(None, max_length=255)
    report: dict[str, Any] = Field(description="JSON écrit par --json (eval-agent, …)")


class RunUpdate(BaseModel):
    label: str | None = Field(None, min_length=1, max_length=120)
    notes: str | None = Field(None, max_length=4000)
    ran_at: datetime | None = None


def _not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "Passage introuvable")


@router.get("/catalog")
async def catalog(
    settings: SettingsDep, llm: Llm, embeddings: EmbeddingsDep, db: MongoDb
) -> dict[str, Any]:
    """Suites, cas et conversations disponibles, modèle et embeddings utilisables."""
    return eval_runs.catalog(
        settings,
        llm,
        embeddings,
        await custom_cases.load(db),
        await custom_cases.load_conversations(db),
        await custom_cases.load_personas(db),
        await custom_cases.load_kb_questions(db),
    )


# --- Cas, conversations et profils créés dans la console (D-65, D-66), avant `/{run_id}` ---


def _case_not_found() -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, "Cas de test introuvable")


@router.get("/cases")
async def list_cases(db: MongoDb) -> dict[str, Any]:
    """Cas « un message » du dépôt (lecture seule) et de la console, avec le vocabulaire."""
    builtin = [
        {k: v for k, v in vars(c).items() if k != "fake"} | {"custom": False}
        for c in eval_runs.repo_items("agent")
    ]
    return {
        "builtin": builtin,
        "custom": await custom_cases.list_cases(db),
        "vocabulary": custom_cases.vocabulary(),
    }


@router.post("/cases", status_code=status.HTTP_201_CREATED)
async def create_case(
    payload: custom_cases.CustomCaseIn, db: MongoDb, user: CurrentUser
) -> dict[str, Any]:
    try:
        return await custom_cases.create(db, payload, user.id)
    except ValueError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc


@router.put("/cases/{case_id}")
async def update_case(
    case_id: str, payload: custom_cases.CustomCaseIn, db: MongoDb
) -> dict[str, Any]:
    case = await custom_cases.update(db, case_id, payload)
    if case is None:
        raise _case_not_found()
    return case


@router.delete("/cases/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_case(case_id: str, db: MongoDb) -> Response:
    if not await custom_cases.delete(db, case_id):
        raise _case_not_found()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("")
async def list_runs(db: MongoDb) -> list[dict[str, Any]]:
    """Passages du plus récent au plus ancien, sans le rapport détaillé (indicateurs inclus)."""
    return await eval_runs.list_runs(db)


@router.post("", status_code=status.HTTP_202_ACCEPTED)
async def start_run(
    payload: eval_runs.RunSettings,
    db: MongoDb,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    llm: Llm,
    embeddings: EmbeddingsDep,
    user: CurrentUser,
) -> dict[str, Any]:
    """Lance un passage en tâche de fond ; suivre son avancement avec `GET /evaluations/{id}`."""
    try:
        # La fabrique de l'API est un `async_sessionmaker` (voir `get_session_factory`).
        factory = cast(async_sessionmaker[AsyncSession], session_factory)
        return await eval_runs.start(
            db, factory, payload, app_settings=settings, llm=llm,
            embeddings=embeddings, user_id=user.id,
        )  # fmt: skip
    except eval_runs.RunInProgress as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    except eval_runs.EvaluationError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc


def _custom_routes(path: str, collection: str, prefix: str, schema: Any, what: str) -> None:
    """Liste, création, modification et suppression d'une sorte d'élément de la console."""

    async def list_all(db: MongoDb) -> list[dict[str, Any]]:
        return await custom_cases.list_items(db, collection)

    async def create(payload: schema, db: MongoDb, user: CurrentUser) -> dict[str, Any]:
        try:
            return await custom_cases.create_item(db, collection, prefix, payload, user.id)
        except ValueError as exc:
            raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc

    async def update(item_id: str, payload: schema, db: MongoDb) -> dict[str, Any]:
        item = await custom_cases.update_item(db, collection, item_id, payload)
        if item is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"{what} introuvable")
        return item

    async def delete(item_id: str, db: MongoDb) -> Response:
        if not await custom_cases.delete_item(db, collection, item_id):
            raise HTTPException(status.HTTP_404_NOT_FOUND, f"{what} introuvable")
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    router.add_api_route(path, list_all, methods=["GET"], name=f"list_{path}")
    router.add_api_route(
        path, create, methods=["POST"], status_code=status.HTTP_201_CREATED, name=f"create_{path}"
    )
    router.add_api_route(f"{path}/{{item_id}}", update, methods=["PUT"], name=f"update_{path}")
    router.add_api_route(
        f"{path}/{{item_id}}",
        delete,
        methods=["DELETE"],
        status_code=status.HTTP_204_NO_CONTENT,
        name=f"delete_{path}",
    )


_custom_routes(
    "/custom-conversations",
    custom_cases.CONVERSATIONS,
    f"{custom_cases.PREFIX}conv_",
    custom_cases.CustomConversationIn,
    "Conversation",
)
_custom_routes(
    "/custom-kb",
    custom_cases.KB_QUESTIONS,
    f"{custom_cases.PREFIX}kb_",
    custom_cases.CustomKbQuestionIn,
    "Question",
)
_custom_routes(
    "/custom-personas",
    custom_cases.PERSONAS,
    f"{custom_cases.PREFIX}profil_",
    custom_cases.CustomPersonaIn,
    "Profil",
)


@router.get("/console/export")
async def export_console_items(db: MongoDb) -> dict[str, Any]:
    """Fichier des éléments écrits dans la console (D-68) : à garder hors Git, réimportable."""
    return await custom_cases.export_pack(db)


@router.post("/console/import")
async def import_console_items(
    pack: custom_cases.ConsolePack, db: MongoDb, user: CurrentUser
) -> dict[str, dict[str, int]]:
    """Ajoute les éléments d'un fichier ; ceux déjà présents à l'identique sont sautés."""
    try:
        return await custom_cases.import_pack(db, pack, user.id)
    except ValueError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc


@router.post("/import", status_code=status.HTTP_201_CREATED)
async def import_report(payload: ImportPayload, db: MongoDb, user: CurrentUser) -> dict[str, Any]:
    """Ajoute à l'historique un rapport JSON produit en ligne de commande (`--json`)."""
    try:
        return await eval_runs.import_report(
            db, payload.report, label=payload.label, ran_at=payload.ran_at,
            notes=payload.notes, file_name=payload.file_name, user_id=user.id,
        )  # fmt: skip
    except eval_runs.EvaluationError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc


@router.get("/{run_id}")
async def get_run(run_id: str, db: MongoDb) -> dict[str, Any]:
    run = await eval_runs.get_run(db, run_id)
    if run is None:
        raise _not_found()
    return run


@router.patch("/{run_id}")
async def update_run(run_id: str, payload: RunUpdate, db: MongoDb) -> dict[str, Any]:
    run = await eval_runs.update_run(db, run_id, payload.model_dump(exclude_none=True))
    if run is None:
        raise _not_found()
    return run


@router.post("/{run_id}/cancel")
async def cancel_run(run_id: str, db: MongoDb) -> dict[str, Any]:
    """Arrête le passage en cours ; les résultats déjà obtenus sont gardés."""
    if not await eval_runs.cancel(db, run_id):
        raise HTTPException(status.HTTP_409_CONFLICT, "Ce passage n'est pas en cours")
    run = await eval_runs.get_run(db, run_id)
    if run is None:
        raise _not_found()
    return run


@router.delete("/{run_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_run(run_id: str, db: MongoDb) -> Response:
    try:
        deleted = await eval_runs.delete_run(db, run_id)
    except eval_runs.RunInProgress as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    if not deleted:
        raise _not_found()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

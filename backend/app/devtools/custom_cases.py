"""Cas de test créés dans la console (page Évaluation, onglet « Cas de test », D-65).

Un cas « un message » écrit par un administrateur : ce que dit le prospect, puis ce qu'on attend de l'agent
(intention lue, action, transfert et son motif, mots qui doivent apparaître, forme selon le canal). Il est vérifié
par les mêmes règles que les cas du dépôt (`evaluation.CaseResult`) : aucune IA ne juge l'IA.

Gardés dans MongoDB (`eval_custom_cases`), jamais dans Git. Ils se jouent avec le vrai modèle seulement : le faux
modèle a besoin d'une réponse écrite d'avance, qu'un cas de la console n'a pas.
"""

import uuid
from datetime import UTC, datetime
from typing import Any, Literal, get_args

from pydantic import BaseModel, Field, field_validator, model_validator
from pymongo import ReturnDocument

from app.devtools.evaluation import EvalCase
from app.graph.nodes import RECOMMENDED_ACTIONS
from app.graph.state import Action, Intent

COLLECTION = "eval_custom_cases"
PREFIX = "perso_"
MAX_CASES = 200
INTENTS: tuple[str, ...] = get_args(Intent)
ACTIONS: tuple[str, ...] = tuple(a.value for a in Action)
HANDOFF_REASONS: tuple[str, ...] = tuple(RECOMMENDED_ACTIONS)
Channel = Literal["email", "facebook", "instagram"]


class CustomCaseIn(BaseModel):
    """Ce qu'on attend de l'agent pour un message. Une attente laissée vide n'est pas vérifiée."""

    category: str = Field(min_length=1, max_length=60, description="ex. question_couverte")
    message: str = Field(min_length=1, max_length=2000, description="Ce que dit le prospect")
    target: str = Field("ebihar_students", min_length=1, max_length=60)
    channel: Channel = "email"
    intents: list[str] = Field(default_factory=list, max_length=len(INTENTS))
    actions: list[str] = Field(default_factory=list, max_length=len(ACTIONS))
    handoff: bool | None = Field(
        None, description="Transfert attendu ; None : les deux conviennent"
    )
    handoff_reasons: list[str] = Field(default_factory=list, max_length=len(HANDOFF_REASONS))
    must_mention: list[str] = Field(
        default_factory=list, max_length=10, description="« a|b » : l'un ou l'autre"
    )
    subject: bool | None = Field(
        None, description="Objet d'email attendu (oui, non, sans importance)"
    )
    words: list[int] = Field(default_factory=list, description="[min, max] mots, ou vide")
    notes: str = Field("", max_length=1000)

    @field_validator("category")
    @classmethod
    def _category(cls, value: str) -> str:
        slug = "_".join(value.strip().lower().split())
        if not slug:
            raise ValueError("Catégorie obligatoire")
        return slug

    @field_validator("message")
    @classmethod
    def _message(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Le message du prospect est obligatoire")
        return value.strip()

    @field_validator("notes")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()

    @field_validator("intents")
    @classmethod
    def _intents(cls, value: list[str]) -> list[str]:
        unknown = [v for v in value if v not in INTENTS]
        if unknown:
            raise ValueError(f"Intention inconnue : {', '.join(unknown)}")
        return list(dict.fromkeys(value))

    @field_validator("actions")
    @classmethod
    def _actions(cls, value: list[str]) -> list[str]:
        unknown = [v for v in value if v not in ACTIONS]
        if unknown:
            raise ValueError(f"Action inconnue : {', '.join(unknown)}")
        return list(dict.fromkeys(value))

    @field_validator("handoff_reasons")
    @classmethod
    def _reasons(cls, value: list[str]) -> list[str]:
        unknown = [v for v in value if v not in HANDOFF_REASONS]
        if unknown:
            raise ValueError(f"Motif de transfert inconnu : {', '.join(unknown)}")
        return list(dict.fromkeys(value))

    @field_validator("must_mention")
    @classmethod
    def _mentions(cls, value: list[str]) -> list[str]:
        cleaned = ["|".join(p.strip() for p in v.split("|") if p.strip()) for v in value]
        if any(len(v) > 200 for v in cleaned):
            raise ValueError("Une mention obligatoire fait 200 caractères au plus")
        return [v for v in cleaned if v]

    @field_validator("words")
    @classmethod
    def _words(cls, value: list[int]) -> list[int]:
        if not value:
            return []
        if len(value) != 2 or value[0] < 0 or value[1] < value[0] or value[1] > 2000:
            raise ValueError("Longueur attendue : un minimum et un maximum de mots (0 à 2000)")
        return value

    @model_validator(mode="after")
    def _coherent(self) -> "CustomCaseIn":
        if self.handoff_reasons and self.handoff is not True:
            raise ValueError("Un motif de transfert n'a de sens que si un transfert est attendu")
        if not (self.intents or self.actions or self.handoff is not None or self.must_mention):
            raise ValueError(
                "Indiquez au moins une attente : intention, action, transfert ou mention"
            )
        return self


def _now() -> datetime:
    return datetime.now(UTC)


def _public(doc: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in doc.items() if k != "_id"}
    out["id"] = doc["_id"]
    return out


def to_case(doc: dict[str, Any]) -> EvalCase:
    fields = CustomCaseIn.model_fields
    return EvalCase(id=doc["_id"], **{k: doc[k] for k in fields if k in doc and k != "notes"})


async def list_cases(db: Any) -> list[dict[str, Any]]:
    docs = db[COLLECTION].find().sort([("category", 1), ("created_at", 1)])
    return [_public(d) async for d in docs]


async def load(db: Any) -> list[EvalCase]:
    return [to_case(d) async for d in db[COLLECTION].find().sort([("created_at", 1)])]


async def load_from_docs(docs: list[dict[str, Any]]) -> list[EvalCase]:
    """Cas à partir de leur forme publique (`id` au lieu de `_id`), pour les tests et l'import."""
    return [to_case({**d, "_id": d["id"]}) for d in docs]


async def create(db: Any, data: CustomCaseIn, user_id: int) -> dict[str, Any]:
    if await db[COLLECTION].count_documents({}) >= MAX_CASES:
        raise ValueError(f"{MAX_CASES} cas au plus : supprimez-en avant d'en créer d'autres")
    now = _now()
    doc = {
        "_id": f"{PREFIX}{uuid.uuid4().hex[:10]}",
        **data.model_dump(),
        "created_by": user_id,
        "created_at": now,
        "updated_at": now,
    }
    await db[COLLECTION].insert_one(doc)
    return _public(doc)


async def update(db: Any, case_id: str, data: CustomCaseIn) -> dict[str, Any] | None:
    doc = await db[COLLECTION].find_one_and_update(
        {"_id": case_id},
        {"$set": {**data.model_dump(), "updated_at": _now()}},
        return_document=ReturnDocument.AFTER,
    )
    return _public(doc) if doc else None


async def delete(db: Any, case_id: str) -> bool:
    result = await db[COLLECTION].delete_one({"_id": case_id})
    return bool(result.deleted_count)


def vocabulary() -> dict[str, list[str]]:
    """Valeurs proposées par le formulaire : celles que l'agent connaît réellement."""
    return {
        "intents": list(INTENTS),
        "actions": list(ACTIONS),
        "handoff_reasons": list(HANDOFF_REASONS),
        "channels": list(get_args(Channel)),
    }

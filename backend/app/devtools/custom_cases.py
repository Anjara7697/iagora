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

from app.devtools.conversation_eval import Conversation, Turn
from app.devtools.evaluation import EvalCase
from app.devtools.kb_evaluation import KbCase
from app.devtools.prospect_sim import Persona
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


# --- Conversations et prospects simulés écrits dans la console (D-66) ---

CONVERSATIONS = "eval_custom_conversations"
KB_QUESTIONS = "eval_custom_kb"
PERSONAS = "eval_custom_personas"
MAX_TURNS = 12


class TurnIn(BaseModel):
    """Un message du prospect et ce qu'on attend de l'agent à ce moment (attentes facultatives)."""

    says: str = Field(min_length=1, max_length=2000)
    intents: list[str] = Field(default_factory=list, max_length=len(INTENTS))
    actions: list[str] = Field(default_factory=list, max_length=len(ACTIONS))
    handoff: bool | None = None
    handoff_reasons: list[str] = Field(default_factory=list, max_length=len(HANDOFF_REASONS))
    must_mention: list[str] = Field(default_factory=list, max_length=10)

    _says = field_validator("says")(CustomCaseIn._message.__func__)  # type: ignore[attr-defined]
    _intents = field_validator("intents")(CustomCaseIn._intents.__func__)  # type: ignore[attr-defined]
    _actions = field_validator("actions")(CustomCaseIn._actions.__func__)  # type: ignore[attr-defined]
    _reasons = field_validator("handoff_reasons")(CustomCaseIn._reasons.__func__)  # type: ignore[attr-defined]
    _mentions = field_validator("must_mention")(CustomCaseIn._mentions.__func__)  # type: ignore[attr-defined]

    @model_validator(mode="after")
    def _coherent(self) -> "TurnIn":
        if self.handoff_reasons and self.handoff is not True:
            raise ValueError("Un motif de transfert n'a de sens que si un transfert est attendu")
        return self


class CustomConversationIn(BaseModel):
    """Conversation écrite d'avance : chaque tour est vérifié comme un cas, plus les mesures de la
    conversation (redemandes, salutations répétées, présentation comme IA, parcours)."""

    title: str = Field(min_length=1, max_length=200)
    target: str = Field("ebihar_students", min_length=1, max_length=60)
    turns: list[TurnIn] = Field(min_length=1, max_length=MAX_TURNS)
    notes: str = Field("", max_length=1000)

    @field_validator("title", "notes")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()


class CustomPersonaIn(BaseModel):
    """Profil de prospect simulé : un second modèle joue ce prospect, message après message."""

    title: str = Field(min_length=1, max_length=200)
    target: str = Field("ebihar_students", min_length=1, max_length=60)
    goal: str = Field(min_length=1, max_length=800, description="Ce que le prospect veut obtenir")
    style: str = Field(min_length=1, max_length=400, description="Sa façon d'écrire")
    facts: str = Field(min_length=1, max_length=800, description="Ce qu'il sait de lui")
    opening: str = Field(min_length=1, max_length=1000, description="Son premier message")
    max_turns: int = Field(6, ge=2, le=MAX_TURNS)
    notes: str = Field("", max_length=1000)

    @field_validator("title", "goal", "style", "facts", "opening", "notes")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()


async def list_items(db: Any, collection: str) -> list[dict[str, Any]]:
    return [_public(d) async for d in db[collection].find().sort([("created_at", 1)])]


async def create_item(
    db: Any, collection: str, prefix: str, data: BaseModel, user_id: int
) -> dict[str, Any]:
    if await db[collection].count_documents({}) >= MAX_CASES:
        raise ValueError(f"{MAX_CASES} au plus : supprimez-en avant d'en créer d'autres")
    now = _now()
    doc = {
        "_id": f"{prefix}{uuid.uuid4().hex[:10]}",
        **data.model_dump(),
        "created_by": user_id,
        "created_at": now,
        "updated_at": now,
    }
    await db[collection].insert_one(doc)
    return _public(doc)


async def update_item(
    db: Any, collection: str, item_id: str, data: BaseModel
) -> dict[str, Any] | None:
    doc = await db[collection].find_one_and_update(
        {"_id": item_id},
        {"$set": {**data.model_dump(), "updated_at": _now()}},
        return_document=ReturnDocument.AFTER,
    )
    return _public(doc) if doc else None


async def delete_item(db: Any, collection: str, item_id: str) -> bool:
    return bool((await db[collection].delete_one({"_id": item_id})).deleted_count)


def to_conversation(doc: dict[str, Any]) -> Conversation:
    turns = [Turn(**{k: v for k, v in t.items() if k in TurnIn.model_fields}) for t in doc["turns"]]
    # `live_only` : le faux modèle n'a pas de réponse écrite d'avance pour ces messages.
    return Conversation(
        id=doc["_id"], title=doc["title"], turns=turns, target=doc["target"], live_only=True
    )


def to_persona(doc: dict[str, Any]) -> Persona:
    fields = ("title", "goal", "style", "facts", "opening", "target", "max_turns")
    return Persona(id=doc["_id"], **{k: doc[k] for k in fields})


async def load_conversations(db: Any) -> list[Conversation]:
    return [to_conversation(d) async for d in db[CONVERSATIONS].find().sort([("created_at", 1)])]


async def load_personas(db: Any) -> list[Persona]:
    return [to_persona(d) async for d in db[PERSONAS].find().sort([("created_at", 1)])]


class CustomKbQuestionIn(BaseModel):
    """Question type sur la vraie base de connaissances (D-67) : le document qui doit répondre,
    ou aucun (hors sujet : rien ne doit être retenu), ou « même sujet, sans réponse »."""

    question: str = Field(min_length=1, max_length=500)
    target: str = Field("ebihar_students", min_length=1, max_length=60)
    expect: str | None = Field(None, max_length=120, description="Document attendu (identifiant)")
    same_topic: bool = Field(
        False, description="Même sujet, sans réponse : mesurée, jamais en échec"
    )
    notes: str = Field("", max_length=1000)

    @field_validator("question", "notes")
    @classmethod
    def _trim(cls, value: str) -> str:
        return value.strip()

    @field_validator("question")
    @classmethod
    def _filled(cls, value: str) -> str:
        if not value:
            raise ValueError("La question est obligatoire")
        return value

    @model_validator(mode="after")
    def _coherent(self) -> "CustomKbQuestionIn":
        if self.same_topic and self.expect:
            raise ValueError("Une question « même sujet, sans réponse » n'attend aucun document")
        return self


async def load_kb_questions(db: Any) -> list[KbCase]:
    docs = db[KB_QUESTIONS].find().sort([("created_at", 1)])
    return [
        KbCase(d["question"], d["target"], d.get("expect"), bool(d.get("same_topic")), d["_id"])
        async for d in docs
    ]


# --- Fichier d'import et d'export (D-68) : le contenu d'une campagne, gardé hors Git ---

PACK_VERSION = 1
# Sorte d'élément du fichier -> (collection, préfixe de l'identifiant, schéma).
PACK_KINDS: dict[str, tuple[str, str, type[BaseModel]]] = {
    "cases": (COLLECTION, PREFIX, CustomCaseIn),
    "conversations": (CONVERSATIONS, f"{PREFIX}conv_", CustomConversationIn),
    "personas": (PERSONAS, f"{PREFIX}profil_", CustomPersonaIn),
    "kb": (KB_QUESTIONS, f"{PREFIX}kb_", CustomKbQuestionIn),
}


class ConsolePack(BaseModel):
    """Fichier de cas de test : cas un par un, conversations, profils simulés, questions sur la base.
    Chaque élément est validé comme s'il était écrit dans la console ; une sorte absente est ignorée."""

    version: int = Field(PACK_VERSION, ge=1, le=PACK_VERSION)
    cases: list[CustomCaseIn] = Field(default_factory=list, max_length=MAX_CASES)
    conversations: list[CustomConversationIn] = Field(default_factory=list, max_length=MAX_CASES)
    personas: list[CustomPersonaIn] = Field(default_factory=list, max_length=MAX_CASES)
    kb: list[CustomKbQuestionIn] = Field(default_factory=list, max_length=MAX_CASES)


def _content(doc: dict[str, Any], schema: type[BaseModel]) -> dict[str, Any]:
    return {k: doc[k] for k in schema.model_fields if k in doc}


async def export_pack(db: Any) -> dict[str, Any]:
    """Tout ce qui a été écrit dans la console, sans identifiants ni auteurs : réimportable ailleurs."""
    out: dict[str, Any] = {"version": PACK_VERSION}
    for kind, (collection, _, schema) in PACK_KINDS.items():
        docs = db[collection].find().sort([("created_at", 1)])
        out[kind] = [_content(d, schema) async for d in docs]
    return out


async def import_pack(db: Any, pack: ConsolePack, user_id: int) -> dict[str, dict[str, int]]:
    """Ajoute les éléments du fichier ; un élément identique à un élément déjà présent est sauté.
    Rien n'est écrit si une sorte dépasserait la limite de la console."""
    plan: dict[str, tuple[list[BaseModel], int]] = {}
    for kind, (collection, _, schema) in PACK_KINDS.items():
        existing = [_content(d, schema) async for d in db[collection].find()]
        new: list[BaseModel] = []
        for item in getattr(pack, kind):
            content = item.model_dump()
            if content not in existing:
                existing.append(content)
                new.append(item)
        if len(existing) > MAX_CASES:
            raise ValueError(
                f"{MAX_CASES} éléments au plus par sorte : le fichier en ajouterait trop"
            )
        plan[kind] = (new, len(getattr(pack, kind)) - len(new))
    counts: dict[str, dict[str, int]] = {}
    for kind, (new, skipped) in plan.items():
        collection, prefix, _ = PACK_KINDS[kind]
        for item in new:
            await create_item(db, collection, prefix, item, user_id)
        counts[kind] = {"added": len(new), "skipped": skipped}
    return counts

"""Interfaces (ports) dont dépend le workflow LangGraph.

Le coeur du graphe ne dépend d'aucune API ni d'aucun SDK de plateforme (NF-02) : il ne connaît
que ces interfaces. Les implémentations concrètes vivent dans `app/integrations/` (modèle de
langage, calendrier, canaux) et `app/agents/` (base de données).
Changer de fournisseur de modèle de langage = changer d'adaptateur, jamais le graphe (NF-01, NF-03).
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal, Protocol, TypeVar

from pydantic import BaseModel

from app.models.enums import ConversionStage, ScoreType, ScoringSignal

T = TypeVar("T", bound=BaseModel)


# --- Erreurs ---


class LLMError(Exception):
    """Erreur du modèle de langage."""


class LLMUnavailableError(LLMError):
    """Modèle injoignable, quota dépassé ou erreur serveur, après les nouveaux essais (NF-05)."""


class LLMConfigError(LLMError):
    """Modèle non configuré (clé absente, fournisseur inconnu) : inutile de réessayer."""


class MessageBlockedError(Exception):
    """Envoi refusé (prospect désinscrit, conversation clôturée) : S-03."""


class CalendarError(Exception):
    """Agenda indisponible ou réservation impossible."""


CALENDAR_NOT_CONFIGURED = "Agenda non configuré (CALENDAR_PROVIDER, voir docs/calendar.md)"


class CalendarNotConfiguredError(CalendarError):
    """Aucun agenda branché : ce n'est pas une panne, la demande de rendez-vous est transférée."""


# --- Modèle de langage ---


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class LanguageModel(Protocol):
    """Contrat minimal d'un modèle de langage, indépendant du fournisseur."""

    @property
    def provider(self) -> str: ...

    @property
    def model(self) -> str: ...

    async def generate(self, system: str, messages: Sequence[ChatMessage]) -> str:
        """Texte libre."""
        ...

    async def extract(self, system: str, messages: Sequence[ChatMessage], schema: type[T]) -> T:
        """Sortie structurée conforme à un schéma Pydantic."""
        ...


# --- Données échangées avec le monde extérieur ---


@dataclass(frozen=True)
class HistoryMessage:
    role: Literal["prospect", "agent", "advisor"]
    content: str
    created_at: datetime | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Slot:
    """Créneau réellement disponible dans l'agenda (jamais inventé : NF-10)."""

    id: str
    start: datetime
    end: datetime
    # Fuseau des Paramètres (rendez-vous) dans lequel le créneau est annoncé (décision D-21).
    timezone: str = "Europe/Paris"


@dataclass(frozen=True)
class BookedMeeting:
    calendar_event_id: str
    meeting_url: str | None
    zoom_meeting_id: str | None
    slot: Slot


@dataclass(frozen=True)
class EventState:
    """État actuel, dans l'agenda, de l'événement d'un rendez-vous réservé (rappel, D-59).

    `cancelled` : annulé ou supprimé par le conseiller. `start`/`end` : heure actuelle (déplacé).
    """

    cancelled: bool
    start: datetime | None = None
    end: datetime | None = None


@dataclass(frozen=True)
class Passage:
    """Extrait validé de la base de connaissances (RAG, F-14)."""

    source: str
    text: str
    score: float | None = None  # similarité avec la question (traçabilité, calibrage du seuil)


@dataclass
class ProspectContext:
    """Ce que le workflow sait d'un prospect au démarrage d'une exécution."""

    prospect_id: int
    conversation_id: str
    channel: str  # canal de la conversation : on répond là où le prospect a écrit (F-08)
    first_name: str | None
    last_name: str | None
    target_code: str | None
    campaign_name: str | None
    source_name: str | None
    membership_id: int | None
    stage: ConversionStage | None
    interest_score: int
    fit_score: int
    total_score: int
    interest_level: str | None
    advisor_id: int | None
    consent_status: str
    profile: dict[str, Any]
    history: list[HistoryMessage]
    pending_slots: list[Slot]
    email: str | None = None
    phone: str | None = None
    advisor_email: str | None = None  # agenda du conseiller attribué (rendez-vous)
    # Prospect fictif (@demo.example.com) : seul à pouvoir recevoir des extraits des documents
    # fictifs de démonstration (AUDIT-AI-002).
    is_demo: bool = False
    # Campagne (D-39) : objet imposé du premier email et liens validés que l'agent peut partager.
    campaign_subject: str | None = None
    campaign_resources: list[dict[str, Any]] = field(default_factory=list)
    # Documents de la campagne (D-42) que l'agent peut joindre à un email : id, label, usage,
    # filename, campaign_id.
    campaign_files: list[dict[str, Any]] = field(default_factory=list)
    # Fiche de la campagne (D-52) : offer, key_dates, conditions, avoid ; vide après la date de
    # fin de la campagne.
    campaign_brief: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class ScoreChange:
    score_type: ScoreType
    points: int
    new_value: int
    reason: str


@dataclass(frozen=True)
class ScoreSnapshot:
    interest: int
    fit: int
    total: int
    level: str | None
    changes: list[ScoreChange]


@dataclass(frozen=True)
class HandoffSheet:
    """Fiche de transfert remise au conseiller (F-21)."""

    reason: str
    identity: dict[str, Any]
    campaign: str | None
    source: str | None
    channel: str
    summary: str
    history: list[dict[str, Any]]
    score: dict[str, Any]
    qualification: dict[str, Any]
    pending_question: str | None
    recommended_action: str
    # Programme du prospect : la réponse proposée rejoint sa FAQ (D-50).
    target_code: str | None = None


# --- Ports d'accès ---


class Gateway(Protocol):
    """Accès aux données métier (PostgreSQL / MongoDB)."""

    async def load_context(self, prospect_id: int, conversation_id: str) -> ProspectContext: ...

    async def save_profile(self, prospect_id: int, updates: dict[str, Any]) -> None: ...

    async def apply_signals(
        self, membership_id: int, signals: Sequence[ScoringSignal]
    ) -> ScoreSnapshot: ...

    async def change_stage(
        self, membership_id: int, stage: ConversionStage, reason: str
    ) -> None: ...

    async def record_opt_out(self, prospect_id: int, channel: str, source: str) -> None: ...

    async def schedule_follow_up(
        self,
        prospect_id: int,
        membership_id: int | None,
        channel: str,
        delay: timedelta,
        reason: str,
    ) -> None: ...

    async def save_handoff(self, conversation_id: str, sheet: HandoffSheet) -> None: ...

    async def close_conversation(self, conversation_id: str, summary: str | None) -> None: ...

    async def create_appointment(
        self, prospect_id: int, advisor_id: int | None, meeting: BookedMeeting
    ) -> int: ...


class Messenger(Protocol):
    """Envoi d'un message au prospect sur son canal."""

    async def send(self, ctx: ProspectContext, text: str, metadata: dict[str, Any]) -> None: ...


class Calendar(Protocol):
    """Agenda du conseiller (`advisor_email`) ; à défaut, l'agenda commun configuré."""

    async def get_available_slots(
        self, count: int, *, advisor_email: str | None = None, advisor_id: int | None = None
    ) -> list[Slot]: ...

    async def book(
        self,
        slot: Slot,
        prospect_name: str | None,
        *,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
        prospect_email: str | None = None,
    ) -> BookedMeeting: ...


class CalendarEvents(Protocol):
    """Événements déjà réservés dans l'agenda du conseiller (rappel D-59, gestion D-60)."""

    async def event_state(
        self, event_id: str, *, advisor_email: str | None = None, advisor_id: int | None = None
    ) -> EventState | None: ...

    async def cancel_event(
        self,
        event_id: str | None,
        *,
        zoom_meeting_id: str | None = None,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
    ) -> list[str]:
        """Supprime l'événement (le prospect invité est prévenu par l'agenda) et la réunion.
        `CalendarError` si l'événement n'a pas pu être supprimé ; renvoie les points restés à
        faire à la main (réunion de visioconférence non supprimée, par exemple)."""
        ...

    async def move_event(
        self,
        event_id: str | None,
        slot: Slot,
        *,
        zoom_meeting_id: str | None = None,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
    ) -> list[str]:
        """Déplace l'événement sur un créneau revérifié libre (le prospect invité est prévenu par
        l'agenda) et la réunion. `CalendarError` si l'événement n'a pas bougé."""
        ...


class KnowledgeBase(Protocol):
    """Base de connaissances validée, par programme (RAG, §9.4)."""

    async def search(
        self, query: str, target_code: str | None, limit: int = 4, *, include_demo: bool = False
    ) -> list[Passage]:
        """`include_demo` : autoriser les documents fictifs (prospect fictif seulement)."""
        ...


@dataclass(frozen=True)
class PolicyTuning:
    """Seuils de décision réglables par l'administrateur dans Paramètres (décision D-27).

    Les valeurs par défaut sont celles du cahier des charges ; les règles elles-mêmes restent dans
    `policy.py`. `extra_terms` : termes qui engagent l'école, ajoutés à la liste du code (jamais
    retirés) : toute réponse qui les cite sans source est bloquée (NF-10)."""

    propose_meeting_min_score: int = 50
    nurture_max_score: int = 24
    min_confidence: float = 0.5
    extra_terms: tuple[str, ...] = ()


@dataclass(frozen=True)
class HouseRules:
    """Consignes maison de l'école (D-53), écrites par un administrateur dans Paramètres : ton,
    règles de style et formules (`style`), expressions à ne jamais écrire (`banned`, vérifiées par
    le code après la rédaction). Elles passent après les règles absolues de l'agent et
    n'apportent aucun fait. `version` : numéro de la version, enregistré dans chaque trace."""

    style: str = ""
    banned: tuple[str, ...] = ()
    version: int = 0


# --- Suivi en direct ---


class StepReporter(Protocol):
    """Signale le début et la fin de chaque étape du graphe (journal en direct de la console).

    Une implémentation ne doit jamais faire échouer l'exécution de l'agent."""

    async def step_started(self, node: str) -> None: ...

    async def step_finished(self, node: str, update: dict[str, Any]) -> None: ...


class SilentReporter:
    """Aucun suivi (recette hors ligne, tests)."""

    async def step_started(self, node: str) -> None:
        return None

    async def step_finished(self, node: str, update: dict[str, Any]) -> None:
        return None


@dataclass
class Deps:
    llm: LanguageModel
    gateway: Gateway
    messenger: Messenger
    calendar: Calendar
    knowledge: KnowledgeBase
    tuning: PolicyTuning = field(default_factory=PolicyTuning)
    house_rules: HouseRules = field(default_factory=HouseRules)
    reporter: StepReporter = field(default_factory=SilentReporter)

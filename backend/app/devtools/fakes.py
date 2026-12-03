"""Doublures des ports du workflow : aucun appel réseau, comportement scénarisé.

Utilisées par les tests automatiques et par la recette hors ligne
(`python -m app.cli scenario --fake`)."""

import hashlib
import math
import re
from collections.abc import Callable, Sequence
from contextvars import ContextVar
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from app.graph import policy
from app.graph.ports import (
    BookedMeeting,
    CalendarError,
    ChatMessage,
    Passage,
    Slot,
    T,
)
from app.graph.state import Qualification
from app.integrations.email.base import EmailError, InboundEmail, OutboundEmail
from app.models.types import EMBEDDING_DIMENSIONS


class FakeLLM:
    """Modèle de langage scénarisé. `qualification` et `reply` peuvent être une valeur, une
    exception à lever, ou une fonction (système, messages) -> valeur."""

    provider = "fake"
    model = "fake-1"

    def __init__(
        self,
        qualification: Qualification | Exception | Callable[..., Any] | None = None,
        reply: str | Exception | Callable[..., Any] = "Bonjour, merci pour votre message.",
    ) -> None:
        self.qualification = qualification or Qualification(intent="other")
        self.reply = reply
        self.extract_calls: list[tuple[str, list[ChatMessage]]] = []
        self.generate_calls: list[tuple[str, list[ChatMessage]]] = []

    @staticmethod
    def _resolve(value: Any, system: str, messages: Sequence[ChatMessage]) -> Any:
        if callable(value) and not isinstance(value, type):
            value = value(system, messages)
        if isinstance(value, Exception):
            raise value
        return value

    async def extract(self, system: str, messages: Sequence[ChatMessage], schema: type[T]) -> T:
        self.extract_calls.append((system, list(messages)))
        return self._resolve(self.qualification, system, messages)  # type: ignore[no-any-return]

    async def generate(self, system: str, messages: Sequence[ChatMessage]) -> str:
        self.generate_calls.append((system, list(messages)))
        return str(self._resolve(self.reply, system, messages))

    @property
    def all_prompts(self) -> str:
        calls = self.extract_calls + self.generate_calls
        return "\n".join(s + "\n".join(m.content for m in msgs) for s, msgs in calls)


def make_slots(count: int = 3) -> list[Slot]:
    # Un lundi à 14h (heure de Paris), puis des jours suivants.
    base = datetime(2027, 3, 1, 13, 0, tzinfo=UTC)
    return [
        Slot(id=f"slot-{i}", start=base + timedelta(days=i), end=base + timedelta(days=i, hours=1))
        for i in range(count)
    ]


# Évaluations de la console : créneaux lus dans le vrai agenda du conseiller (lecture seule ;
# la réservation reste fictive, rien n'est créé dans son agenda). Vide hors évaluation.
REAL_SLOTS: ContextVar[Any] = ContextVar("REAL_SLOTS", default=None)


class FakeCalendar:
    def __init__(self, slots: list[Slot] | None = None, fail_booking: bool = False) -> None:
        self._fixed = slots is not None
        self.slots = make_slots() if slots is None else slots
        self.fail_booking = fail_booking
        self.booked: list[Slot] = []
        self.advisor_emails: list[str | None] = []
        # Identifiants uniques par instance : plusieurs recettes sur la même base ne se heurtent pas
        # (contrainte d'unicité sur l'identifiant d'événement).
        self._run_id = uuid4().hex[:8]

    async def get_available_slots(
        self, count: int, *, advisor_email: str | None = None, advisor_id: int | None = None
    ) -> list[Slot]:
        self.advisor_emails.append(advisor_email)
        source = REAL_SLOTS.get()
        if source is not None and not self._fixed:
            try:
                return list(
                    await source.get_available_slots(
                        count, advisor_email=advisor_email, advisor_id=advisor_id
                    )
                )
            except CalendarError:
                pass  # agenda indisponible pendant le passage : créneaux fictifs
        return self.slots[:count]

    async def book(
        self,
        slot: Slot,
        prospect_name: str | None,
        *,
        advisor_email: str | None = None,
        advisor_id: int | None = None,
        prospect_email: str | None = None,
    ) -> BookedMeeting:
        if self.fail_booking:
            raise CalendarError("créneau pris entre-temps")
        self.booked.append(slot)
        return BookedMeeting(
            calendar_event_id=f"evt-{self._run_id}-{slot.id}",
            meeting_url=f"https://zoom.example/{slot.id}",
            zoom_meeting_id=f"zoom-{self._run_id}-{slot.id}",
            slot=slot,
        )


_STOPWORDS = {
    "quel", "quels", "quelle", "quelles", "combien", "comment", "pour", "dans", "avec", "vous",
    "votre", "vos", "nous", "cette", "sont", "elle", "elles", "peut", "faire", "plus", "tout",
    "bonjour", "merci", "alors", "ainsi", "aussi", "mais", "donc", "leur", "leurs", "être",
}  # fmt: skip


def _tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", policy.normalize(text))
    return {w for w in words if len(w) >= 4 and w not in _STOPWORDS}


class FakeKnowledge:
    """Base de connaissances de test. Comme un vrai moteur de recherche, elle ne renvoie un
    extrait que s'il est pertinent (mots significatifs en commun avec la question) : une
    salutation ou une question hors sujet ne ramène rien."""

    def __init__(self, passages: list[Passage] | None = None) -> None:
        self.passages = passages or []
        self.queries: list[str] = []
        self.include_demo_calls: list[bool] = []

    async def search(
        self, query: str, target_code: str | None, limit: int = 4, *, include_demo: bool = False
    ) -> list[Passage]:
        self.queries.append(query)
        self.include_demo_calls.append(include_demo)
        wanted = _tokens(query)
        return [p for p in self.passages if wanted & _tokens(p.text)][:limit]


class HashEmbeddings:
    """Embeddings déterministes sans réseau : sac de mots significatifs hachés en 768 dimensions.

    Ce n'est PAS sémantique (« tarif » et « prix » n'ont rien en commun), mais deux textes qui
    partagent des mots ont une similarité élevée : suffisant pour tester le découpage, le stockage,
    le seuil et le filtrage par programme, hors ligne et sans quota.
    """

    model_id = "fake/hash-768"

    @staticmethod
    def _vector(text: str) -> list[float]:
        vec = [0.0] * EMBEDDING_DIMENSIONS
        for word in _tokens(text):
            digest = hashlib.sha256(word.encode()).digest()
            vec[int.from_bytes(digest[:4], "big") % EMBEDDING_DIMENSIONS] += 1.0
        norm = math.sqrt(sum(x * x for x in vec)) or 1.0
        return [x / norm for x in vec]

    async def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._vector(t) for t in texts]

    async def embed_query(self, text: str) -> list[float]:
        return self._vector(text)


class FakeEmailClient:
    """Boîte email de test : aucun réseau. `inbox` contient les emails non lus ; `sent` garde ce
    qui a été envoyé ; `fail_sends` simule des refus du serveur SMTP."""

    def __init__(self, inbox: list[InboundEmail] | None = None, fail_sends: int = 0) -> None:
        self.inbox = list(inbox or [])
        self.seen: list[str] = []
        self.sent: list[OutboundEmail] = []
        self.fail_sends = fail_sends
        self.unreachable = False

    async def fetch_unseen(self, limit: int = 50) -> list[InboundEmail]:
        if self.unreachable:
            raise EmailError("IMAP : connexion impossible")
        return [m for m in self.inbox if m.uid not in self.seen][:limit]

    async def mark_seen(self, uid: str) -> None:
        self.seen.append(uid)

    async def send(self, email: OutboundEmail) -> str:
        if self.fail_sends > 0:
            self.fail_sends -= 1
            raise EmailError("SMTP : envoi refusé")
        self.sent.append(email)
        return f"<sent-{len(self.sent)}@fake.test>"

    async def check(self) -> dict[str, str]:
        state = "IMAP : connexion impossible" if self.unreachable else "ok"
        return {"imap": state, "smtp": "ok"}

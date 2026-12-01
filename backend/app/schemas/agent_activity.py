"""Journal en direct de l'agent (voir `services/agent_activity`)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from app.schemas.conversation import ConversationProspect

ActivityState = Literal["queued", "waiting", "running", "retrying", "stalled", "done", "failed"]
WaitingReason = Literal["grouping", "manual_mode", "unassigned", "campaign_paused"]


class LiveActivityStep(BaseModel):
    node: str
    label: str
    status: Literal["running", "done"]
    detail: str | None = None
    started_at: datetime
    finished_at: datetime | None = None


class LiveActivity(BaseModel):
    """État affiché dans la console.

    `state` : queued (va démarrer), waiting (attend : `waiting_reason`), running, retrying
    (erreur, nouvel essai à `next_attempt_at`), stalled (plus de nouvelles depuis 3 min),
    done (terminé il y a moins de 10 min), failed (abandonné après plusieurs erreurs)."""

    conversation_id: str
    prospect_id: int
    state: ActivityState
    waiting_reason: WaitingReason | None = None
    next_attempt_at: datetime | None = None
    started_at: datetime | None = None
    updated_at: datetime | None = None
    finished_at: datetime | None = None
    outcome: str | None = None
    steps: list[LiveActivityStep] = []


class LiveActivityItem(LiveActivity):
    """Ligne de « En cours maintenant » : l'activité et la carte du prospect."""

    prospect: ConversationProspect | None = None


class BackgroundEmail(BaseModel):
    """Boîte email : phase du passage en cours (`receiving`, `sending`, aucune), dernier et
    prochain passage, échec au dernier passage (sans détail : il reste dans Intégrations)."""

    enabled: bool
    phase: Literal["receiving", "sending"] | None = None
    last_run_at: datetime | None = None
    next_run_at: datetime | None = None
    failed: bool = False


class BackgroundOutbox(BaseModel):
    """Messages validés : en attente (fenêtre, prochain passage) ou en cours de transmission."""

    waiting: int = 0
    sending: int = 0


class BackgroundFollowUps(BaseModel):
    running: int = 0
    started_at: datetime | None = None


class BackgroundActivity(BaseModel):
    """Tâches de fond pour la bulle de l'agent (D-56) : nombres de l'équipe, sans nom ni contenu."""

    email: BackgroundEmail
    outbox: BackgroundOutbox
    follow_ups: BackgroundFollowUps

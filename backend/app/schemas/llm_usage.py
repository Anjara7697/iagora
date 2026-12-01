"""Consommation et coût du modèle de langage (D-58)."""

from datetime import datetime

from pydantic import BaseModel, Field


class LlmModelUsage(BaseModel):
    model: str
    calls: int
    failed: int
    input_tokens: int
    output_tokens: int
    without_tokens: int = Field(
        description="Appels réussis sans jetons renvoyés par le fournisseur"
    )
    priced: bool
    cost: float | None = Field(description="Euros ; None sans prix saisi pour ce modèle")


class LlmDayUsage(BaseModel):
    day: str
    runs: int
    calls: int
    input_tokens: int
    output_tokens: int
    cost: float | None


class LlmUsage(BaseModel):
    """Période demandée, prospects fictifs exclus. `cost` : None si un modèle utilisé n'a pas de
    prix ; `cost_per_reply` : coût divisé par le nombre de réponses rédigées."""

    days: int
    runs: int
    replies: int
    calls: int
    failed: int
    without_tokens: int
    input_tokens: int
    output_tokens: int
    cost: float | None
    cost_per_reply: float | None
    models: list[LlmModelUsage]
    per_day: list[LlmDayUsage]


class LlmPrice(BaseModel):
    """Prix en euros d'un million de jetons."""

    input: float = Field(0, ge=0, le=1000)
    output: float = Field(0, ge=0, le=1000)


MAX_MODELS = 20  # même limite que services/llm_pricing


class LlmPricesWrite(BaseModel):
    prices: dict[str, LlmPrice] = Field(default_factory=dict, max_length=MAX_MODELS)


class LlmPricesRead(LlmPricesWrite):
    updated_by: int | None = None
    updated_at: datetime | None = None

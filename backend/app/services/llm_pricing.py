"""Prix des modèles de langage, saisis par un administrateur (D-58).

Document `llm_prices` de la collection `settings` : pour chaque modèle (nom exact, tel qu'il
apparaît dans les appels), le prix en euros d'un million de jetons en entrée et en sortie. Aucun
tarif n'est écrit dans le code : un modèle sans prix est montré « coût non renseigné », jamais
estimé (les tarifs changent, l'offre gratuite vaut 0).
"""

from datetime import UTC, datetime
from typing import Any

COLLECTION = "settings"
KEY = "llm_prices"
MAX_MODELS = 20


def _clean(prices: dict[str, Any]) -> dict[str, dict[str, float]]:
    cleaned: dict[str, dict[str, float]] = {}
    for model, value in prices.items():
        name = str(model).strip()
        if not name or not isinstance(value, dict):
            continue
        cleaned[name] = {
            "input": float(value.get("input") or 0),
            "output": float(value.get("output") or 0),
        }
    return cleaned


async def get(db: Any) -> dict[str, Any]:
    doc = await db[COLLECTION].find_one({"_id": KEY}) or {}
    return {
        "prices": _clean(doc.get("prices") or {}),
        "updated_by": doc.get("updated_by"),
        "updated_at": doc.get("updated_at"),
    }


async def save(db: Any, prices: dict[str, dict[str, float]], user_id: int) -> dict[str, Any]:
    cleaned = _clean(prices)
    await db[COLLECTION].update_one(
        {"_id": KEY},
        {"$set": {"prices": cleaned, "updated_by": user_id, "updated_at": datetime.now(UTC)}},
        upsert=True,
    )
    return await get(db)


def cost(
    prices: dict[str, dict[str, float]], model: str, tokens_in: int, tokens_out: int
) -> float | None:
    """Coût en euros, ou None sans prix pour ce modèle."""
    price = prices.get(model)
    if price is None:
        return None
    return (tokens_in * price["input"] + tokens_out * price["output"]) / 1_000_000

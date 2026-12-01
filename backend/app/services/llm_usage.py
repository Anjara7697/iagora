"""Consommation du modèle de langage par l'agent (D-58) : appels, jetons et coût estimé.

Source : `llm_calls` de chaque exécution de l'agent (`agent_runs`, AUDIT-AI-004), qui garde pour
chaque appel le modèle qui a vraiment répondu, sa réussite et les jetons renvoyés par le
fournisseur. Les prospects fictifs (@demo.example.com, Simulateur) sont exclus, comme dans les
autres analyses. Le coût n'est calculé que pour les modèles dont un administrateur a saisi le prix ;
les appels sans jetons renvoyés sont comptés à part. La recherche documentaire (embeddings) et les
outils d'évaluation ne passent pas par ici.
"""

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.database.collections import AGENT_RUNS as RUNS
from app.services import llm_pricing
from app.services import scope as scope_service
from app.services.demo import demo_prospect_ids


async def usage(session: AsyncSession, db: Any, days: int) -> dict[str, Any]:
    since = datetime.now(UTC) - timedelta(days=days)
    prices = (await llm_pricing.get(db))["prices"]
    who = scope_service.mongo_match(None, await demo_prospect_ids(session))
    models: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "calls": 0,
            "failed": 0,
            "input_tokens": 0,
            "output_tokens": 0,
            "without_tokens": 0,
        }
    )
    per_day: dict[str, dict[str, Any]] = defaultdict(
        lambda: {
            "runs": 0,
            "calls": 0,
            "input_tokens": 0,
            "output_tokens": 0,
            "cost": 0.0,
            "priced": True,
        }
    )
    runs = replies = 0
    async for run in db[RUNS].find({"started_at": {"$gte": since}, **who}):
        runs += 1
        if run.get("reply"):
            replies += 1
        started = run.get("started_at")
        day = started.date().isoformat() if isinstance(started, datetime) else "?"
        per_day[day]["runs"] += 1
        for call in run.get("llm_calls") or []:
            name = str(call.get("model") or "inconnu")
            m = models[name]
            m["calls"] += 1
            per_day[day]["calls"] += 1
            if not call.get("ok", True):
                m["failed"] += 1
            tin, tout = call.get("input_tokens"), call.get("output_tokens")
            if isinstance(tin, int) or isinstance(tout, int):
                m["input_tokens"] += tin or 0
                m["output_tokens"] += tout or 0
                per_day[day]["input_tokens"] += tin or 0
                per_day[day]["output_tokens"] += tout or 0
                c = llm_pricing.cost(prices, name, tin or 0, tout or 0)
                if c is None:
                    per_day[day]["priced"] = False
                else:
                    per_day[day]["cost"] += c
            elif call.get("ok", True):
                m["without_tokens"] += 1

    model_rows = []
    total_cost: float | None = 0.0
    for name, m in sorted(models.items(), key=lambda kv: -kv[1]["calls"]):
        c = llm_pricing.cost(prices, name, m["input_tokens"], m["output_tokens"])
        if c is None:
            total_cost = None if m["input_tokens"] or m["output_tokens"] else total_cost
        elif total_cost is not None:
            total_cost += c
        model_rows.append({"model": name, "priced": name in prices, "cost": c, **m})
    tokens_in = sum(m["input_tokens"] for m in models.values())
    tokens_out = sum(m["output_tokens"] for m in models.values())
    return {
        "days": days,
        "runs": runs,
        "replies": replies,
        "calls": sum(m["calls"] for m in models.values()),
        "failed": sum(m["failed"] for m in models.values()),
        "without_tokens": sum(m["without_tokens"] for m in models.values()),
        "input_tokens": tokens_in,
        "output_tokens": tokens_out,
        "cost": total_cost if model_rows else None,
        "cost_per_reply": (total_cost / replies)
        if (total_cost is not None and model_rows and replies)
        else None,
        "models": model_rows,
        "per_day": [
            {
                "day": d,
                **{k: v for k, v in row.items() if k not in ("cost", "priced")},
                "cost": row["cost"] if row["priced"] else None,
            }
            for d, row in sorted(per_day.items())
        ],
    }

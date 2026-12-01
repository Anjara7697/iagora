"""Consommation et coût du modèle (D-58) : sommes par modèle et par jour, coût avec les prix
saisis, prospects fictifs exclus, réservé à l'administrateur."""

from datetime import UTC, datetime, timedelta

from app.database.collections import AGENT_RUNS
from app.models import Prospect
from app.models.enums import UserRole
from app.services import llm_pricing, llm_usage

API = "/api/v1"


def _call(model="gemini-3.5-flash-lite", kind="generate", tin=1000, tout=200, ok=True):
    call = {"provider": "gemini", "model": model, "kind": kind, "ms": 900, "ok": ok}
    if tin is not None:
        call |= {"input_tokens": tin, "output_tokens": tout, "total_tokens": tin + tout}
    return call


async def _runs(session_factory, mongo_db):
    async with session_factory() as s:
        real = Prospect(first_name="Léa", email="lea@example.com")
        demo = Prospect(first_name="Zoé", email="zoe@demo.example.com")
        s.add_all([real, demo])
        await s.commit()
        real_id, demo_id = real.id, demo.id
    now = datetime.now(UTC)
    await mongo_db[AGENT_RUNS].insert_many(
        [
            {  # analyse + rédaction, une réponse
                "prospect_id": real_id,
                "started_at": now - timedelta(days=1),
                "reply": "Bonjour",
                "llm_calls": [_call(kind="extract", tin=2000, tout=50), _call()],
            },
            {  # un échec puis le modèle de secours, sans jetons renvoyés
                "prospect_id": real_id,
                "started_at": now,
                "reply": None,
                "llm_calls": [_call(ok=False, tin=None), _call(model="secours", tin=None)],
            },
            {  # prospect fictif : exclu
                "prospect_id": demo_id,
                "started_at": now,
                "reply": "Démo",
                "llm_calls": [_call(tin=99999, tout=99999)],
            },
            {  # hors période
                "prospect_id": real_id,
                "started_at": now - timedelta(days=40),
                "reply": "Ancien",
                "llm_calls": [_call(tin=50000, tout=50000)],
            },
        ]
    )


async def test_usage_sums_calls_and_tokens_without_demo_or_old_runs(session_factory, mongo_db):
    await _runs(session_factory, mongo_db)
    async with session_factory() as s:
        data = await llm_usage.usage(s, mongo_db, 30)
    assert data["runs"] == 2 and data["replies"] == 1
    assert data["calls"] == 4 and data["failed"] == 1 and data["without_tokens"] == 1
    assert data["input_tokens"] == 3000 and data["output_tokens"] == 250
    # Sans prix saisi : aucun coût inventé.
    assert data["cost"] is None and data["cost_per_reply"] is None
    assert {m["model"] for m in data["models"]} == {"gemini-3.5-flash-lite", "secours"}
    assert len(data["per_day"]) == 2


async def test_cost_uses_the_admin_prices_per_million_tokens(session_factory, mongo_db):
    await _runs(session_factory, mongo_db)
    await llm_pricing.save(
        mongo_db,
        {
            "gemini-3.5-flash-lite": {"input": 0.1, "output": 0.4},
            "secours": {"input": 0, "output": 0},
        },
        1,
    )
    async with session_factory() as s:
        data = await llm_usage.usage(s, mongo_db, 30)
    expected = (3000 * 0.1 + 250 * 0.4) / 1_000_000
    assert abs(data["cost"] - expected) < 1e-12
    assert abs(data["cost_per_reply"] - expected) < 1e-12  # une seule réponse rédigée


async def test_a_used_model_without_price_leaves_the_total_unknown(session_factory, mongo_db):
    await _runs(session_factory, mongo_db)
    await llm_pricing.save(mongo_db, {"secours": {"input": 1, "output": 1}}, 1)
    async with session_factory() as s:
        data = await llm_usage.usage(s, mongo_db, 30)
    assert data["cost"] is None
    rows = {m["model"]: m for m in data["models"]}
    assert rows["gemini-3.5-flash-lite"]["cost"] is None and rows["secours"]["cost"] == 0


async def test_usage_and_prices_are_for_admins_only(make_client):
    admin = await make_client(UserRole.ADMIN)
    advisor = await make_client(UserRole.ADVISOR)
    assert (await admin.get(f"{API}/analytics/llm-usage?days=7")).status_code == 200
    assert (await advisor.get(f"{API}/analytics/llm-usage")).status_code == 403
    assert (await advisor.get(f"{API}/settings/llm-prices")).status_code == 403
    saved = await admin.put(
        f"{API}/settings/llm-prices",
        json={"prices": {"gemini-3.5-flash-lite": {"input": 0.1, "output": 0.4}}},
    )
    assert saved.status_code == 200
    assert saved.json()["prices"]["gemini-3.5-flash-lite"] == {"input": 0.1, "output": 0.4}
    bad = await admin.put(
        f"{API}/settings/llm-prices", json={"prices": {"m": {"input": -1, "output": 0}}}
    )
    assert bad.status_code == 422

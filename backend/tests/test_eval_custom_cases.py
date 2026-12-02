"""Cas de test créés dans la console (onglet « Cas de test » de la page Évaluation, D-65)."""

import asyncio

import pytest
from app.api.dependencies import get_embeddings, get_language_model
from app.devtools import custom_cases, eval_runs
from app.devtools.fakes import FakeLLM
from app.graph.state import Qualification
from app.integrations.llm.factory import NullLanguageModel
from app.main import app
from app.models.enums import UserRole

API = "/api/v1/evaluations"
CASE = {
    "category": "Question couverte",
    "message": "Est-ce que le master se suit à distance ?",
    "intents": ["question"],
    "actions": ["continue_conversation", "nurture"],
    "handoff": False,
    "must_mention": ["en ligne | à distance", "  "],
    "notes": "Écrit par un conseiller",
}


@pytest.fixture(autouse=True)
def no_real_services(client):
    app.dependency_overrides[get_language_model] = lambda: NullLanguageModel(
        "gemini", "absent", "clé absente"
    )
    app.dependency_overrides[get_embeddings] = lambda: None


async def test_an_admin_creates_edits_and_deletes_a_case(client):
    created = await client.post(f"{API}/cases", json=CASE)
    assert created.status_code == 201, created.text
    case = created.json()
    assert case["id"].startswith(custom_cases.PREFIX)
    assert case["category"] == "question_couverte"  # normalisée
    assert case["must_mention"] == ["en ligne|à distance"]  # nettoyée, vide retirée

    listed = (await client.get(f"{API}/cases")).json()
    assert [c["id"] for c in listed["custom"]] == [case["id"]]
    assert len(listed["builtin"]) == 62 and "fake" not in listed["builtin"][0]
    assert "question" in listed["vocabulary"]["intents"]
    assert "question_hors_base" in listed["vocabulary"]["handoff_reasons"]

    edited = await client.put(f"{API}/cases/{case['id']}", json={**CASE, "handoff": None})
    assert edited.status_code == 200 and edited.json()["handoff"] is None
    assert (await client.delete(f"{API}/cases/{case['id']}")).status_code == 204
    assert (await client.delete(f"{API}/cases/{case['id']}")).status_code == 404
    assert (await client.put(f"{API}/cases/inconnu", json=CASE)).status_code == 404


@pytest.mark.parametrize(
    ("change", "error"),
    [
        ({"intents": ["deviner"]}, "Intention inconnue"),
        ({"actions": ["vendre"]}, "Action inconnue"),
        ({"handoff_reasons": ["question_hors_base"]}, "motif de transfert"),
        ({"words": [80, 20]}, "minimum et un maximum"),
        (
            {"intents": [], "actions": [], "handoff": None, "must_mention": []},
            "au moins une attente",
        ),
        ({"message": "  "}, "message du prospect est obligatoire"),
    ],
)
async def test_an_incoherent_case_is_refused(client, change, error):
    response = await client.post(f"{API}/cases", json={**CASE, **change})
    assert response.status_code == 422
    assert error in response.text


async def test_only_admins_manage_cases(make_client):
    advisor = await make_client(UserRole.ADVISOR)
    assert (await advisor.get(f"{API}/cases")).status_code == 403
    assert (await advisor.post(f"{API}/cases", json=CASE)).status_code == 403


async def test_a_console_case_is_offered_and_needs_the_real_model(client):
    case = (await client.post(f"{API}/cases", json=CASE)).json()
    agent = next(
        s for s in (await client.get(f"{API}/catalog")).json()["suites"] if s["key"] == "agent"
    )
    item = next(i for i in agent["items"] if i["id"] == case["id"])
    assert item["custom"] is True and item["group"] == "question_couverte"
    refused = await client.post(API, json={"suite": "agent", "label": "x", "ids": [case["id"]]})
    assert refused.status_code == 422 and "vrai modèle" in refused.json()["detail"]
    # Hors ligne et sans `custom` : les seuls cas du dépôt, comme avant.
    run = eval_runs.RunSettings(suite="agent", label="x")
    custom = await custom_cases.load_from_docs([case])
    assert all(not c.id.startswith("perso_") for c in eval_runs._select(run, custom))


async def test_a_console_case_is_checked_by_the_same_rules(client):
    app.dependency_overrides[get_language_model] = lambda: FakeLLM(
        qualification=Qualification(intent="question")
    )
    simple = {"category": "perso", "message": "Bonjour, je me renseigne.", "handoff": False}
    case = (await client.post(f"{API}/cases", json=simple)).json()
    failing = (
        await client.post(f"{API}/cases", json={**simple, "must_mention": ["frais de dossier"]})
    ).json()

    run = await client.post(
        API, json={"suite": "agent", "label": "perso", "live": True, "custom": True,
                   "categories": ["perso"]},
    )  # fmt: skip
    assert run.status_code == 202, run.text
    active = eval_runs._ACTIVE
    assert active is not None
    await asyncio.wait_for(asyncio.shield(active.task), timeout=60)
    done = (await client.get(f"{API}/{run.json()['id']}")).json()
    assert done["status"] == "done", done.get("error")
    assert done["settings"]["custom"] is True
    results = {c["id"]: c for c in done["report"]["cases"]}
    assert set(results) == {case["id"], failing["id"]}  # seulement les cas de la console choisis
    assert results[case["id"]]["ok"] is True, results[case["id"]]["gaps"]
    assert results[failing["id"]]["ok"] is False
    assert any("frais de dossier" in gap for gap in results[failing["id"]]["gaps"])

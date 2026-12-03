"""Cas de test créés dans la console (onglet « Cas de test » de la page Évaluation, D-65)."""

import asyncio

import pytest
from app.api.dependencies import get_embeddings, get_language_model
from app.devtools import conversation_eval, custom_cases, eval_runs, evaluation, prospect_sim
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


REPO_ITEMS = {
    "agent": evaluation.load_cases(),
    "conversations": conversation_eval.load_conversations(),
    "simulation": prospect_sim.load_personas(),
}


@pytest.fixture(autouse=True)
def test_knowledge(monkeypatch):
    """La console lit la vraie base (D-67) ; ici, la base lexicale des fichiers de test."""
    monkeypatch.setattr(eval_runs, "real_knowledge", lambda *_: evaluation.LexicalKnowledge())
    monkeypatch.setattr(eval_runs, "real_calendar", lambda *_: None)
    # Les éléments du dépôt ne sont plus proposés par la console (D-68) : ici, les données de test.
    monkeypatch.setattr(eval_runs, "repo_items", REPO_ITEMS.__getitem__)


async def test_an_admin_creates_edits_and_deletes_a_case(client):
    created = await client.post(f"{API}/cases", json=CASE)
    assert created.status_code == 201, created.text
    case = created.json()
    assert case["id"].startswith(custom_cases.PREFIX)
    assert case["category"] == "question_couverte"  # normalisée
    assert case["must_mention"] == ["en ligne|à distance"]  # nettoyée, vide retirée

    listed = (await client.get(f"{API}/cases")).json()
    assert [c["id"] for c in listed["custom"]] == [case["id"]]
    assert len(listed["builtin"]) == 59 and "fake" not in listed["builtin"][0]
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


CONV = {
    "title": "Question puis demande de conseiller",
    "turns": [
        {"says": "Bonjour, le master se suit-il en ligne ?", "handoff": False},
        {
            "says": "Je voudrais parler à un conseiller.",
            "intents": ["needs_advisor"],
            "handoff": True,
            "handoff_reasons": ["demande_conseiller"],
        },
    ],
}
PERSONA = {
    "title": "Parent qui se renseigne pour son enfant",
    "goal": "Savoir si le master convient à son fils, puis décider d'un rendez-vous.",
    "style": "Courtois, phrases longues.",
    "facts": "Son fils est en licence 3 informatique.",
    "opening": "Bonjour, je me renseigne pour mon fils qui termine sa licence.",
    "max_turns": 4,
}


@pytest.mark.parametrize(
    ("path", "payload", "prefix"),
    [
        ("custom-conversations", CONV, "perso_conv_"),
        ("custom-personas", PERSONA, "perso_profil_"),
    ],
)
async def test_conversations_and_profiles_are_managed_like_cases(client, path, payload, prefix):
    created = await client.post(f"{API}/{path}", json=payload)
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["id"].startswith(prefix)
    assert [i["id"] for i in (await client.get(f"{API}/{path}")).json()] == [item["id"]]
    edited = await client.put(f"{API}/{path}/{item['id']}", json={**payload, "title": "Renommé"})
    assert edited.status_code == 200 and edited.json()["title"] == "Renommé"
    assert (await client.delete(f"{API}/{path}/{item['id']}")).status_code == 204
    assert (await client.delete(f"{API}/{path}/{item['id']}")).status_code == 404


async def test_incoherent_conversations_and_profiles_are_refused(client):
    no_turn = await client.post(f"{API}/custom-conversations", json={**CONV, "turns": []})
    assert no_turn.status_code == 422
    bad_reason = {**CONV, "turns": [{"says": "x", "handoff_reasons": ["demande_conseiller"]}]}
    assert (await client.post(f"{API}/custom-conversations", json=bad_reason)).status_code == 422
    too_long = await client.post(f"{API}/custom-personas", json={**PERSONA, "max_turns": 20})
    assert too_long.status_code == 422
    blank_goal = await client.post(f"{API}/custom-personas", json={**PERSONA, "goal": ""})
    assert blank_goal.status_code == 422


async def test_console_conversations_and_profiles_are_offered_for_the_real_model(client):
    conv = (await client.post(f"{API}/custom-conversations", json=CONV)).json()
    persona = (await client.post(f"{API}/custom-personas", json=PERSONA)).json()
    suites = {s["key"]: s for s in (await client.get(f"{API}/catalog")).json()["suites"]}
    offered = {i["id"]: i for i in suites["conversations"]["items"]}
    assert offered[conv["id"]]["custom"] is True and offered[conv["id"]]["live_only"] is True
    assert offered[conv["id"]]["turns"] == 2
    profile = next(i for i in suites["simulation"]["items"] if i["id"] == persona["id"])
    assert profile["custom"] is True and profile["turns"] == 4
    for suite, item in (("conversations", conv), ("simulation", persona)):
        refused = await client.post(API, json={"suite": suite, "label": "x", "ids": [item["id"]]})
        assert refused.status_code == 422 and "vrai modèle" in refused.json()["detail"]


class LiveModel:
    """« Vrai » modèle du test : répond comme le faux sans en être un (`live_only` joué)."""

    provider, model = "test", "live"

    def __init__(self):
        self.inner = FakeLLM(qualification=Qualification(intent="question"))

    async def extract(self, *args, **kwargs):
        return await self.inner.extract(*args, **kwargs)

    async def generate(self, *args, **kwargs):
        return await self.inner.generate(*args, **kwargs)


async def test_a_console_conversation_is_played_turn_by_turn(client):
    app.dependency_overrides[get_language_model] = lambda: LiveModel()
    conv = (await client.post(f"{API}/custom-conversations", json=CONV)).json()
    run = await client.post(
        API, json={"suite": "conversations", "label": "perso", "live": True, "ids": [conv["id"]]}
    )
    assert run.status_code == 202, run.text
    active = eval_runs._ACTIVE
    assert active is not None
    await asyncio.wait_for(asyncio.shield(active.task), timeout=60)
    done = (await client.get(f"{API}/{run.json()['id']}")).json()
    assert done["status"] == "done", done.get("error")
    [played] = done["report"]["conversations"]
    assert played["id"] == conv["id"] and played["title"] == CONV["title"]
    assert played["transcript"][0] == {"role": "prospect", "text": CONV["turns"][0]["says"]}


KB_QUESTION = {"question": "Combien de temps dure le master ?", "expect": "master-ebihar"}


async def test_knowledge_questions_are_written_in_the_console(client):
    created = await client.post(f"{API}/custom-kb", json=KB_QUESTION)
    assert created.status_code == 201, created.text
    question = created.json()
    assert question["id"].startswith("perso_kb_")
    incoherent = await client.post(f"{API}/custom-kb", json={**KB_QUESTION, "same_topic": True})
    assert incoherent.status_code == 422 and "aucun document" in incoherent.text
    kb = next(s for s in (await client.get(f"{API}/catalog")).json()["suites"] if s["key"] == "kb")
    assert [i["id"] for i in kb["items"]] == [question["id"]]  # plus de questions fictives
    # Sans clé d'embeddings, la recherche réelle est impossible : refusé avant tout passage.
    refused = await client.post(API, json={"suite": "kb", "label": "x"})
    assert refused.status_code == 422 and "Embeddings" in refused.json()["detail"]


async def test_without_the_real_knowledge_base_nothing_is_launched(client, monkeypatch):
    monkeypatch.setattr(eval_runs, "real_knowledge", lambda *_: None)
    refused = await client.post(API, json={"suite": "agent", "label": "x"})
    assert refused.status_code == 422
    assert "Vraie base de connaissances indisponible" in refused.json()["detail"]


def test_the_application_never_searches_fictive_documents():
    from app.config import Settings
    from app.integrations.knowledge import factory

    settings = Settings(_env_file=None, environment="development", gemini_api_key="cle-de-test")
    kb = factory.create_knowledge_base(settings, lambda: None)  # type: ignore[arg-type,return-value]
    assert kb is not None and kb._include_demo is False


async def test_console_items_travel_as_a_file(client, monkeypatch):
    """D-68 : le contenu d'une campagne s'exporte et s'importe, sans doublon ni identifiant."""
    await client.post(f"{API}/custom-kb", json=KB_QUESTION)
    exported = (await client.get(f"{API}/console/export")).json()
    assert exported["version"] == 1 and exported["kb"] == [
        {**KB_QUESTION, "target": "ebihar_students", "same_topic": False, "notes": ""}
    ]
    pack = {
        **exported,
        "kb": [*exported["kb"], {"question": "Peut-on payer en plusieurs fois ?", "expect": None}],
        "cases": [
            {"category": "cout", "message": "Combien coûte le master ?", "intents": ["question"]}
        ],
    }
    counts = (await client.post(f"{API}/console/import", json=pack)).json()
    assert counts["kb"] == {"added": 1, "skipped": 1}
    assert counts["cases"] == {"added": 1, "skipped": 0}
    assert len((await client.get(f"{API}/custom-kb")).json()) == 2
    # Un élément invalide refuse tout le fichier : rien n'est écrit.
    bad = {"cases": [{"category": "x", "message": "Bonjour"}], "kb": [{"question": "Autre ?"}]}
    assert (await client.post(f"{API}/console/import", json=bad)).status_code == 422
    assert len((await client.get(f"{API}/custom-kb")).json()) == 2


async def test_repository_items_are_not_offered_by_the_console(client, monkeypatch):
    monkeypatch.setattr(eval_runs, "repo_items", lambda _suite: [])
    suites = (await client.get(f"{API}/catalog")).json()["suites"]
    assert all(i["custom"] for s in suites for i in s["items"])
    assert (await client.get(f"{API}/cases")).json()["builtin"] == []

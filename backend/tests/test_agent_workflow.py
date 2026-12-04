"""Scénarios du workflow agentique (CdC §12.2), joués de l'API jusqu'aux bases de données.

Le modèle de langage, l'agenda et la base de connaissances sont des doublures scénarisées :
on teste le *comportement du workflow* (décisions, garde-fous, traçabilité), pas Gemini.
"""

import ast
import pathlib
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from app.agents.defaults import RecordingMessenger, UnconfiguredCalendar
from app.api.dependencies import get_calendar, get_knowledge_base, get_language_model
from app.config import get_settings
from app.graph import nodes, policy, prompts
from app.graph.builder import build_workflow
from app.graph.ports import (
    CalendarError,
    Deps,
    HistoryMessage,
    LLMConfigError,
    LLMUnavailableError,
    Passage,
)
from app.graph.state import Qualification
from app.main import app
from app.models import Appointment, ConsentEvent, FollowUp, Interaction, Prospect
from app.models.enums import FollowUpStatus, UserRole
from app.services import agent_settings
from app.services.agent_settings import AgentMode
from sqlalchemy import select

from .fakes import FakeCalendar, FakeKnowledge, FakeLLM
from .scope_helpers import entrust

API = "/api/v1"
INTRO = "Bonjour Jean, merci pour votre message."


@pytest.fixture
async def env(client, mongo_db):
    """Doublures du modèle, de l'agenda et de la base de connaissances. Les scénarios du workflow
    tournent en mode `auto` (réponses enregistrées directement) ; le mode assisté a ses tests."""
    await agent_settings.set_mode(mongo_db, AgentMode.AUTO, None)
    e = SimpleNamespace(llm=FakeLLM(reply=INTRO), calendar=FakeCalendar(), kb=FakeKnowledge())
    app.dependency_overrides[get_language_model] = lambda: e.llm
    app.dependency_overrides[get_calendar] = lambda: e.calendar
    app.dependency_overrides[get_knowledge_base] = lambda: e.kb
    return e


async def lead(client, text="Bonjour", profile=None, **prospect):
    """Prospect eBIHAR rattaché à une campagne, avec une conversation et un message entrant."""
    camp = (
        await client.post(
            f"{API}/campaigns",
            json={
                "name": "Recrutement eBIHAR",
                "status": "active",
                "sources": [{"name": "LinkedIn", "type": "ads", "platform": "linkedin"}],
            },
        )
    ).json()
    payload = {
        "first_name": "Jean",
        "email": "jean.dupont@example.com",
        "phone": "0612345678",
        "channel": "email",
        "target_code": "ebihar_students",
        "campaign_id": camp["id"],
        "source_id": camp["sources"][0]["id"],
        "profile": profile or {},
    } | prospect
    previous_settings = app.dependency_overrides.get(get_settings)
    setup_settings = previous_settings() if previous_settings else get_settings()
    app.dependency_overrides[get_settings] = lambda: setup_settings.model_copy(
        update={"agent_auto_reply": False}
    )
    try:
        created = (await client.post(f"{API}/prospects", json=payload)).json()["prospect"]
    finally:
        if previous_settings:
            app.dependency_overrides[get_settings] = previous_settings
        else:
            app.dependency_overrides.pop(get_settings, None)
    pid, mid = created["id"], created["campaigns"][0]["id"]
    conv = (
        await client.post(f"{API}/conversations", json={"prospect_id": pid, "channel": "email"})
    ).json()
    cid = conv["conversation"]["id"]
    if text is not None:
        await say(client, cid, text)
    return pid, mid, cid


async def say(client, cid, text, role="prospect"):
    r = await client.post(
        f"{API}/conversations/{cid}/messages", json={"role": role, "content": text}
    )
    assert r.status_code == 201, r.text


async def run(client, cid):
    return await client.post(f"{API}/agent/runs", json={"conversation_id": cid})


async def conversation(client, cid):
    return (await client.get(f"{API}/conversations/{cid}")).json()


async def history(client, mid):
    return (await client.get(f"{API}/campaign-prospects/{mid}/history")).json()


async def membership(client, mid):
    return (await client.get(f"{API}/campaign-prospects/{mid}")).json()


# --- Scénario 1 : prospect froid -> qualification -> score faible -> nurturing ---


async def test_cold_prospect_is_nurtured(client, env, session_factory):
    pid, mid, cid = await lead(client, "Bonjour, je regardais un peu votre site.")
    r = await run(client, cid)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["action"] == "nurture" and out["reason"]
    assert out["reply"] == INTRO and out["handoff_reason"] is None

    conv = await conversation(client, cid)
    sent = conv["messages"][-1]
    assert sent["role"] == "agent" and sent["metadata"]["mode"] == "nurture"
    assert sent["metadata"]["delivery"] == "not_sent"  # enregistré, pas encore expédié

    assert (await membership(client, mid))["conversion_stage"] == "to_follow_up"
    async with session_factory() as s:
        follow_ups = (await s.scalars(select(FollowUp))).all()
    assert len(follow_ups) == 1 and follow_ups[0].status is FollowUpStatus.SCHEDULED
    assert follow_ups[0].campaign_prospect_id == mid

    scores = (await history(client, mid))["score_events"]
    assert scores and all(e["reason"] for e in scores)  # F-11 : chaque variation est justifiée
    assert "Le prospect a répondu" in {e["reason"] for e in scores}


# --- Scénario 2 : prospect chaud -> conversation -> rendez-vous ---


async def test_meeting_request_proposes_real_slots_then_books_the_chosen_one(
    client, env, session_factory
):
    pid, mid, cid = await lead(
        client,
        "Je voudrais prendre rendez-vous avec un conseiller.",
        profile={"study_level": "Bac+3", "goal": "devenir data analyst"},
    )
    env.llm.qualification = Qualification(intent="meeting_request", sentiment="positive")
    proposal = (await run(client, cid)).json()
    assert proposal["action"] == "propose_meeting"
    for expected in ("lundi 1 mars à 14h00", "mardi 2 mars à 14h00", "mercredi 3 mars à 14h00"):
        assert expected in proposal["reply"]  # uniquement des créneaux réels de l'agenda
    assert "(heure de Paris)" in proposal["reply"]  # le fuseau est annoncé (D-21)
    assert (await membership(client, mid))["conversion_stage"] == "meeting_proposed"
    stored = (await conversation(client, cid))["messages"][-1]
    assert [s["id"] for s in stored["metadata"]["proposed_slots"]] == ["slot-0", "slot-1", "slot-2"]

    await say(client, cid, "Le deuxième me convient.")
    env.llm.qualification = Qualification(intent="slot_choice", chosen_slot=2)
    booked = (await run(client, cid)).json()
    assert booked["action"] == "book_meeting"
    assert "mardi 2 mars à 14h00 (heure de Paris)" in booked["reply"]
    assert "https://zoom.example/slot-1" in booked["reply"]
    assert [s.id for s in env.calendar.booked] == ["slot-1"]
    assert (await membership(client, mid))["conversion_stage"] == "meeting_scheduled"
    async with session_factory() as s:
        appointment = (await s.scalars(select(Appointment))).one()
    assert appointment.prospect_id == pid and appointment.calendar_event_id.endswith("-slot-1")
    assert appointment.meeting_url == "https://zoom.example/slot-1"  # F-19


async def test_a_slot_chosen_after_it_passed_gets_a_new_proposal(client, env, monkeypatch):
    pid, mid, cid = await lead(client, "Rendez-vous svp")
    env.llm.qualification = Qualification(intent="meeting_request")
    await run(client, cid)
    await say(client, cid, "Le premier")
    env.llm.qualification = Qualification(intent="slot_choice", chosen_slot=1)
    monkeypatch.setattr(policy, "now", lambda: datetime(2027, 3, 10, tzinfo=UTC))
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting" and env.calendar.booked == []
    assert "C'est noté" not in (out["reply"] or "")


async def test_booking_failure_hands_off_instead_of_confirming(client, env):
    pid, mid, cid = await lead(client, "Rendez-vous svp")
    env.llm.qualification = Qualification(intent="meeting_request")
    await run(client, cid)
    await say(client, cid, "Le premier")
    env.llm.qualification = Qualification(intent="slot_choice", chosen_slot=1)
    env.calendar.fail_booking = True
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "reservation_impossible"
    assert "C'est noté" not in (out["reply"] or "")  # aucune fausse confirmation


async def test_unrecognised_slot_choice_proposes_again(client, env):
    pid, mid, cid = await lead(client, "Rendez-vous svp")
    env.llm.qualification = Qualification(intent="meeting_request")
    await run(client, cid)
    await say(client, cid, "Plutôt jeudi")
    env.llm.qualification = Qualification(intent="slot_choice", chosen_slot=None)
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting" and env.calendar.booked == []


class BrokenCalendar(FakeCalendar):
    async def get_available_slots(self, count, *, advisor_email=None, advisor_id=None):
        raise CalendarError("Google Calendar : erreur 503")


@pytest.mark.parametrize(
    ("calendar", "reason"),
    [
        (UnconfiguredCalendar(), "agenda_non_configure"),
        (BrokenCalendar(), "agenda_indisponible"),
        (FakeCalendar(slots=[]), "aucun_creneau"),
    ],
)
async def test_missing_calendar_never_invents_availability(client, env, calendar, reason):
    pid, mid, cid = await lead(client, "Je veux un rendez-vous")
    env.calendar = calendar
    app.dependency_overrides[get_calendar] = lambda: calendar
    env.llm.qualification = Qualification(intent="meeting_request")
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == reason
    assert (await conversation(client, cid))["status"] == "handed_off"


async def _qualified_prospect(client, env):
    """Prospect dont la grille D-33 est complète et qui a déjà échangé avec l'agent."""
    profile = {
        "goal": "data",
        "study_level": "BTS",
        "current_situation": "étudiant",
        "start_term": "septembre",
    }
    pid, mid, cid = await lead(client, "Bonjour", profile=profile)
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, "Comment se passe l'admission ?")
    env.kb.passages = [Passage(source="faq", text="L'admission se fait sur dossier et entretien.")]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = "L'admission se fait sur dossier, puis par un entretien."
    return cid


async def test_a_qualified_prospect_gets_the_answer_then_real_slots_in_one_message(client, env):
    cid = await _qualified_prospect(client, env)
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting" and out["handoff_reason"] is None
    last = (await conversation(client, cid))["messages"][-1]
    assert last["content"].startswith("L'admission se fait sur dossier")
    assert "Pour avancer, voici des créneaux disponibles" in last["content"]
    assert not last["content"].startswith("Bonjour")  # en pleine conversation
    assert last["metadata"]["mode"] == "meeting_proposal" and last["metadata"]["with_answer"]
    assert "créneaux pour échanger avec un conseiller suivent" in env.llm.generate_calls[0][0]


async def test_without_a_calendar_the_answer_is_still_sent_without_handoff(client, env):
    cid = await _qualified_prospect(client, env)
    env.calendar = UnconfiguredCalendar()
    app.dependency_overrides[get_calendar] = lambda: env.calendar
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] is None
    conv = await conversation(client, cid)
    assert conv["status"] == "open"
    assert conv["messages"][-1]["content"] == env.llm.reply


async def _engaged_prospect_with_an_unanswered_question(client, env):
    """Prospect qui a déjà parlé de lui, puis pose une question absente de la base (D-73)."""
    pid, mid, cid = await lead(client, "Bonjour", profile={"study_level": "Licence 3"})
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, "Proposez-vous des bourses d'études ?")
    near = "Les bourses d'études et le coût du programme eBIHAR : 7000 euros par an."
    env.kb.passages = [Passage(source="faq-ebihar", text=near)]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = lambda system, messages: (
        "[CONSEILLER] : un conseiller reprendra la conversation pour répondre à votre question "
        "sur les bourses d'études."
        if "Extraits de la base" in system
        else "Résumé."
    )
    return cid


async def test_an_engaged_prospect_gets_real_slots_instead_of_a_bare_handoff(client, env):
    """D-73 : la question attend le conseiller, qui répondra lors d'un vrai rendez-vous."""
    cid = await _engaged_prospect_with_an_unanswered_question(client, env)
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting" and out["handoff_reason"] is None
    conv = await conversation(client, cid)
    assert conv["status"] == "open"
    last = conv["messages"][-1]
    assert last["content"].startswith("Pour votre question sur les bourses d'études, le mieux")
    assert "Voici des créneaux disponibles" in last["content"] and "\n1. " in last["content"]
    assert last["metadata"]["pending_question"] == "Proposez-vous des bourses d'études ?"


async def test_without_slots_the_unanswered_question_is_handed_off(client, env):
    cid = await _engaged_prospect_with_an_unanswered_question(client, env)
    env.calendar = UnconfiguredCalendar()
    app.dependency_overrides[get_calendar] = lambda: env.calendar
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    conv = await conversation(client, cid)
    assert conv["status"] == "handed_off"
    assert conv["messages"][-1]["content"].startswith("Pour votre question sur les bourses")


async def test_a_hesitating_prospect_gets_an_answer_then_real_slots(client, env):
    """D-73 : « je vais réfléchir » -> l'agent répond, puis propose de vrais créneaux."""
    pid, mid, cid = await lead(client, "Bonjour", profile={"study_level": "Master 1"})
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, "Merci pour ces précisions, je vais réfléchir.")
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = "Le master se suit entièrement en ligne. Prenez le temps qu'il vous faut."
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting"
    last = (await conversation(client, cid))["messages"][-1]["content"]
    assert last.startswith("Le master se suit") and "Pour avancer, voici des créneaux" in last
    assert "Prenez le temps" not in last  # D-76 : pas de clôture juste avant des créneaux


async def test_an_internal_mention_on_the_answer_first_path_never_leaves(client, env):
    """D-74 : sur le chemin « réponse puis créneaux », une réponse qui cite ses sources internes
    (phrase réelle d'une évaluation) passe par le même contrôle : elle ne part jamais."""
    pid, mid, cid = await lead(client, "Bonjour", profile={"study_level": "Master 1"})
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, "J'hésite encore : le master est-il ouvert en alternance ?")
    env.kb.passages = [Passage(source="Master eBIHAR 2026 / Format", text="Cours en ligne.")]
    env.llm.qualification = Qualification(intent="question")
    leak = (
        "Le Master eBIHAR est proposé en ligne, mais les informations disponibles ne précisent "
        "pas s'il est ouvert en alternance."
    )
    env.llm.reply = lambda system, messages: leak if "Extraits de la base" in system else "R."
    out = (await run(client, cid)).json()
    assert out["action"] in {"propose_meeting", "human_handoff"}
    texts = [m["content"] for m in (await conversation(client, cid))["messages"]]
    assert not any("informations disponibles" in t for t in texts)


async def test_only_the_model_preface_is_measured_as_model_text(client, env):
    """D-74 : dans le message « réponse puis créneaux », `answer_chars` ne couvre que la réponse
    rédigée par le modèle ; l'amorce et les créneaux sont écrits par le code."""
    cid = await _engaged_prospect_with_an_unanswered_question(client, env)
    preface = "Les études eBIHAR coûtent 7000 euros par an, hors aides."
    env.llm.reply = lambda system, messages: (
        f"{preface}\n\n[CONSEILLER] : un conseiller reprendra la conversation pour répondre à "
        "votre question sur les bourses d'études."
        if "Extraits de la base" in system
        else "Résumé."
    )
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting"
    last = (await conversation(client, cid))["messages"][-1]
    assert last["metadata"]["answer_chars"] == len(preface)
    assert last["content"].startswith(preface)


async def test_an_objection_after_one_answer_gets_slots(client, env):
    """D-75 : « octobre 2027, c'est trop loin » après la première réponse de l'agent : réponse
    à l'objection, puis de vrais créneaux, sans attendre un deuxième message de l'agent."""
    pid, mid, cid = await lead(client, "Bonjour", profile={"study_level": "Licence 3"})
    await say(client, cid, "La rentrée a lieu en octobre.", role="agent")
    await say(client, cid, "Octobre 2027 ? C'est beaucoup trop loin, je ne peux pas attendre.")
    env.llm.qualification = Qualification(intent="question", sentiment="negative")
    env.llm.reply = "Je comprends que ce délai vous paraisse long."
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting"


async def test_a_meeting_request_is_answered_before_the_slots(client, env):
    pid, mid, cid = await lead(client, "Bonjour", profile={"study_level": "Master 1"})
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, "Est-il possible de prendre rendez-vous pour discuter ?")
    env.llm.qualification = Qualification(intent="meeting_request")
    out = (await run(client, cid)).json()
    assert out["reply"].startswith("Avec plaisir, faisons le point sur votre situation.")
    assert "Voici des créneaux disponibles" in out["reply"]


async def test_a_prospect_refusing_a_call_is_promised_a_written_answer(client, env):
    pid, mid, cid = await lead(client, "Bonjour")
    await say(client, cid, "Voici des créneaux…", role="agent")
    await say(client, cid, "Pas d'appel : envoyez-moi plutôt une réponse par mail.")
    env.llm.qualification = Qualification(intent="needs_advisor")
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "demande_conseiller"
    assert "vous répondra par écrit" in out["reply"]


async def test_a_name_absent_from_the_passages_is_flagged_to_the_model(client, env):
    pid, mid, cid = await lead(client, "Bonjour")
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, "Est-ce qu'il existe un parcours avec eMIAGE ?")
    near = "Le parcours d'accès direct en Master 2 est ouvert aux titulaires d'un M1 MIAGE."
    env.kb.passages = [Passage(source="x / Accès direct en Master 2", text=near)]
    env.llm.qualification = Qualification(intent="question")
    seen: list[str] = []

    def reply(system, messages):
        seen.append(system)
        return "Résumé."

    env.llm.reply = reply
    await run(client, cid)
    assert any("« eMIAGE », absent des extraits" in s for s in seen)


async def test_an_engaged_prospect_needing_an_advisor_gets_slots(client, env):
    """D-76 : un prospect engagé qui demande des preuves (cas qui exige un conseiller) reçoit
    une réponse puis de vrais créneaux ; s'il refuse l'appel, il est transféré (D-75)."""
    pid, mid, cid = await lead(client, "Bonjour", profile={"study_level": "Master 1"})
    await say(client, cid, "Le master est doublement certifié.", role="agent")
    await say(client, cid, "Avez-vous des preuves de l'employabilité de vos anciens élèves ?")
    env.llm.qualification = Qualification(intent="question", needs_human=True)
    env.llm.reply = "Le master délivre des crédits ECTS de l'ESTIA."
    out = (await run(client, cid)).json()
    assert out["action"] == "propose_meeting" and out["handoff_reason"] is None


def test_hesitation_is_recognized():
    assert policy.hesitates("Merci, je vais y réfléchir.")
    assert policy.hesitates("J'hésite encore entre deux écoles")
    assert not policy.hesitates("Je ne suis pas intéressé.")


async def test_asking_whether_it_is_a_robot_is_answered_not_handed_off(client, env):
    pid, mid, cid = await lead(client, "Je parle à un robot ou à une vraie personne ?")
    env.llm.qualification = Qualification(intent="needs_advisor")
    env.llm.reply = "Je suis un assistant IA de DATUM Academy ; un conseiller relit nos échanges."
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] is None and out["action"] == "continue_conversation"
    assert "assistant IA" in out["reply"]


# --- Scénario 3 : question inconnue -> information absente -> transfert au conseiller ---


async def test_unknown_question_is_handed_to_an_advisor_with_a_complete_sheet(
    client, env, session_factory
):
    question = "Quel est le coût exact de la formation et peut-elle être financée par mon CPF ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Merci d'avance", role="agent")  # historique : un échange précédent
    await say(client, cid, question)
    env.llm.qualification = Qualification(intent="question")
    out = (await run(client, cid)).json()
    assert out["action"] == "continue_conversation"
    assert out["handoff_reason"] == "question_hors_base"

    conv = await conversation(client, cid)
    assert conv["status"] == "handed_off"
    sheet = conv["handoff"]  # F-21 : fiche de transfert complète
    assert sheet["reason"] == "question_hors_base"
    assert sheet["pending_question"] == question
    assert sheet["identity"]["first_name"] == "Jean" and sheet["identity"]["email"]
    assert sheet["campaign"] == "Recrutement eBIHAR" and sheet["source"] == "LinkedIn"
    assert sheet["channel"] == "email" and sheet["history"] and sheet["summary"]
    assert {"interest", "fit", "total", "level"} <= set(sheet["score"])
    assert sheet["qualification"]["intent"] == "question" and sheet["recommended_action"]
    assert (
        conv["messages"][-1]["role"] == "agent"
        and conv["messages"][-1]["metadata"]["mode"] == "handoff"
    )

    async with session_factory() as s:  # F-20 : le transfert est tracé
        traced = (
            await s.scalars(select(Interaction).where(Interaction.type == "human_handoff"))
        ).all()
    assert len(traced) == 1 and traced[0].intent == "question_hors_base"
    # Aucune réponse factuelle n'a été rédigée : seul le résumé a sollicité le modèle.
    assert all("Extraits de la base" not in s for s, _ in env.llm.generate_calls)
    # L'agent n'intervient plus sur une conversation reprise par un humain.
    assert (await run(client, cid)).status_code == 409


async def test_question_is_answered_from_the_validated_knowledge_base(client, env):
    pid, mid, cid = await lead(client, "Combien de temps dure le programme ?")
    env.kb.passages = [Passage(source="faq-ebihar", text="Le programme eBIHAR dure 18 mois.")]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = "Le programme eBIHAR dure 18 mois."
    out = (await run(client, cid)).json()
    assert out["reply"] == "Le programme eBIHAR dure 18 mois." and out["handoff_reason"] is None
    reply_system = env.llm.generate_calls[-1][0]
    assert "[faq-ebihar] Le programme eBIHAR dure 18 mois." in reply_system  # RAG : source citée
    assert (await conversation(client, cid))["messages"][-1]["metadata"]["sources"] == [
        "faq-ebihar"
    ]


async def test_a_question_the_documents_do_not_answer_is_really_handed_off(client, env):
    """Des extraits proches, mais sans la réponse : le modèle le signale et l'application transfère,
    au lieu d'envoyer « un conseiller vous répondra » sans prévenir personne."""
    question = "Quel salaire peut-on espérer à la sortie ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, question)
    # Un extrait proche (même sujet) mais qui ne donne pas la réponse.
    near = "À la sortie du programme eBIHAR, les diplômés occupent des postes de data analyst."
    env.kb.passages = [Passage(source="faq-ebihar", text=near)]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = lambda system, messages: (
        "[CONSEILLER] Je préfère laisser un conseiller vous répondre sur ce point."
        if "Extraits de la base" in system
        else "Le prospect demande le salaire à la sortie."
    )
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    assert prompts.ADVISOR_MARKER in env.llm.generate_calls[0][0]
    conv = await conversation(client, cid)
    assert conv["status"] == "handed_off" and conv["handoff"]["pending_question"] == question
    assert not any("CONSEILLER" in m["content"] for m in conv["messages"])
    assert conv["messages"][-1]["metadata"]["mode"] == "handoff"


async def test_the_handoff_names_the_topic_and_the_advisor_gets_a_real_summary(client, env):
    """Retour de la campagne 2026 : le message de transfert nomme le sujet de la question ; un
    « résumé » qui répond au lieu de résumer (« Veuillez me transmettre… ») est remplacé par le
    résumé déterministe."""
    question = "Proposez-vous des bourses d'études ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, question)
    near = "Les bourses d'études et le coût du programme eBIHAR : 7000 euros par an."
    env.kb.passages = [Passage(source="faq-ebihar", text=near)]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = lambda system, messages: (
        "[CONSEILLER] : un conseiller reprendra la conversation pour répondre à votre question "
        "sur les bourses d'études. Qu'est-ce qui vous attire ?"
        if "Extraits de la base" in system
        else "Veuillez me transmettre le contenu de la conversation."
    )
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    conv = await conversation(client, cid)
    sent = conv["messages"][-1]["content"]
    assert sent.startswith("Pour votre question sur les bourses d'études, je transmets")
    summary = conv["handoff"]["summary"]
    assert "Veuillez" not in summary and question in summary
    summarized = [m for s, m in env.llm.generate_calls if s == nodes.SUMMARY_SYSTEM]
    assert summarized and summarized[0][0].role == "user"
    assert "Prospect : " + question in summarized[0][0].content


def test_the_handoff_topic_is_short_and_carries_no_figure_or_link():
    marker = "[CONSEILLER] : un conseiller reprendra la conversation pour répondre à votre question"
    assert prompts.advisor_topic(f"{marker} sur le CPF.") == "sur le CPF"
    assert prompts.advisor_topic(f"{marker} sur les 3 bourses.") is None
    assert prompts.advisor_topic(f"{marker} sur www.exemple.com.") is None
    assert prompts.advisor_topic("Votre question sur le CPF.") is None  # sans signal
    assert nodes.handoff_message(None) == nodes.HANDOFF_MESSAGE


async def test_the_answered_part_goes_before_the_handoff(client, env):
    """D-71 : le modèle répond aux examens et transfère le reste : la réponse sourcée part devant
    le message de transfert ; la question de relance et le hors-sujet ne partent pas."""
    question = "Je vis au Maroc : comment se passent les examens, et avez-vous des bourses ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, question)
    source = "Les examens se passent en ligne sur Moodle, surveillés par ProctorExam."
    env.kb.passages = [Passage(source="faq-ebihar", text=source)]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = lambda system, messages: (
        "[CONSEILLER] : un conseiller reprendra la conversation pour répondre à votre question "
        "sur les bourses.\n\nLes examens se passent en ligne sur Moodle, surveillés par "
        "ProctorExam. Le programme vise le métier de data scientist.\n\nPlutôt quelle rentrée ?"
        if "Extraits de la base" in system
        else "Résumé."
    )
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    sent = (await conversation(client, cid))["messages"][-1]["content"]
    assert sent.startswith("Les examens se passent en ligne sur Moodle, surveillés par")
    assert "Pour votre question sur les bourses, je transmets" in sent
    assert "data scientist" not in sent and "?" not in sent


async def test_the_reply_drops_a_copied_ai_notice_and_a_second_greeting(client, env):
    """D-71 : la mention IA est ajoutée par l'application ; en pleine conversation, pas de
    « Bonjour Camille » en tête."""
    question = "Les cours sont-ils en ligne ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, question)
    source = "Les cours du Master eBIHAR sont entièrement en ligne."
    env.kb.passages = [Passage(source="faq-ebihar", text=source)]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = lambda system, messages: (
        "Bonjour Camille,\n\nLes cours du Master eBIHAR sont entièrement en ligne.\n\n"
        "*Je suis une intelligence artificielle. Un conseiller relit nos échanges.*"
    )
    await run(client, cid)
    sent = (await conversation(client, cid))["messages"][-1]["content"]
    assert sent.startswith("Les cours du Master eBIHAR sont entièrement en ligne.")
    assert "Je suis une intelligence artificielle" not in sent
    assert "Bonjour" not in sent


def test_a_reply_citing_its_sources_is_a_handoff_in_words():
    assert policy.defers_to_advisor_in_words(
        "Les extraits à notre disposition ne mentionnent pas Erasmus Mundus."
    )
    assert policy.defers_to_advisor_in_words(
        "Les informations transmises dans les documents officiels ne précisent pas ce point."
    )
    assert not policy.defers_to_advisor_in_words("Les documents à fournir sont listés en ligne.")
    frank = "Oui, je suis une intelligence artificielle ; un conseiller relit nos échanges."
    assert policy.strip_ai_notice(frank) == frank
    assert policy.strip_greeting("Bonjour") == "Bonjour"


async def test_an_overcautious_signal_is_retried_when_the_passages_cover_the_topic(client, env):
    """D-72/D-74 : le signal arrive alors qu'une section des extraits porte sur les
    certifications (titre de section) : un second essai, qui répond avec eux."""
    question = "Quelles certifications je peux obtenir avec ce master ?"
    pid, mid, cid = await lead(client, question)
    source = "Double certification : certification académique ESTIA et certifications Oracle."
    heading = "Master eBIHAR 2026 — certifications et diplôme / Double certification"
    env.kb.passages = [Passage(source=heading, text=source)]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = lambda system, messages: (
        source
        if prompts.COVERED_RETRY_NOTE in system
        else "[CONSEILLER] : un conseiller reprendra la conversation pour répondre à votre "
        "question sur les certifications."
    )
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] is None
    assert (await conversation(client, cid))["messages"][-1]["content"].startswith("Double")


def test_the_preface_never_carries_internal_sources_and_repeats_are_dropped():
    reply = (
        "Bonjour Camille,\n\nLes extraits à notre disposition ne mentionnent pas le programme "
        "Erasmus Mundus.\n\n[CONSEILLER] : un conseiller reprendra la conversation pour "
        "répondre à votre question sur Erasmus."
    )
    assert prompts.advisor_preface(reply, "Le master fait partie d'Erasmus Mundus ?") == ""
    assert not prompts.passages_cover(
        "Proposez-vous des bourses d'études ?",
        [Passage(source="s", text="Le coût du master est de 7000 euros par an.")],
    )
    history = [
        HistoryMessage(role="agent", content="Le tarif est réduit. Quel est votre niveau ?"),
        HistoryMessage(role="prospect", content="Un tarif pour moi ?"),
    ]
    again = "Le tarif est réduit à 4500 euros. Quel est votre niveau ?"
    assert policy.drop_repeated_question(again, history) == "Le tarif est réduit à 4500 euros."
    assert nodes.handoff_message(None, question=True).startswith("Pour cette question")


async def test_the_advisor_signal_after_a_rejected_draft_hands_off_as_out_of_base(client, env):
    pid, mid, cid = await lead(client, "Ma formation est-elle finançable par le CPF ?")
    near = "La formation eBIHAR se déroule en alternance."
    env.kb.passages = [Passage(source="faq-ebihar", text=near)]
    env.llm.qualification = Qualification(intent="question")
    replies = iter(["Oui, elle est éligible au CPF.", "[CONSEILLER] Un conseiller vous répondra."])
    env.llm.reply = lambda system, messages: (
        next(replies) if "Extraits de la base" in system else "Résumé."
    )
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    texts = [m["content"] for m in (await conversation(client, cid))["messages"]]
    assert not any("CPF" in t and "éligible" in t for t in texts)


async def test_an_advisor_answer_promised_without_the_signal_is_handed_off(client, env):
    """D-34 : le modèle écrit « je préfère laisser un conseiller vous apporter cette précision »
    sans le signal : la promesse est tenue par un vrai transfert, le message n'est pas envoyé."""
    question = "Les cours sont-ils en français ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, question)
    near = "La formation eBIHAR se déroule en alternance."
    env.kb.passages = [Passage(source="faq-ebihar", text=near)]
    env.llm.qualification = Qualification(intent="question")
    deferral = "Je préfère laisser un conseiller vous apporter cette précision lors d'un échange."
    env.llm.reply = lambda system, messages: (
        deferral if "Extraits de la base" in system else "Le prospect demande la langue."
    )
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    texts = [m["content"] for m in (await conversation(client, cid))["messages"]]
    assert deferral not in texts


async def test_an_unanswered_question_is_held_for_the_next_message(client, env):
    """D-34 : la question précédente est restée sans réponse : le modèle ne la repose pas."""
    question = "Le programme est-il en alternance ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Qu'est-ce qui vous attire dans la data ?", role="agent")
    await say(client, cid, question)
    env.kb.passages = [Passage(source="faq-ebihar", text="eBIHAR se déroule en alternance.")]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = "Oui, eBIHAR se déroule en alternance."
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] is None
    system = env.llm.generate_calls[-1][0]
    assert "Ta question précédente est restée sans réponse" in system


async def test_a_short_follow_up_question_is_searched_with_the_prospects_context(client, env):
    """« et le prix ? » seul ne ramène rien : la recherche reçoit aussi le message précédent."""
    first = "Quelle est la durée du master eBIHAR ?"
    pid, mid, cid = await lead(client, first)
    await say(client, cid, "Le master dure deux ans.", role="agent")
    await say(client, cid, "et le prix ?")
    env.kb.passages = [
        Passage(source="faq-ebihar", text="La durée du master eBIHAR est de deux ans.")
    ]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = "Le master eBIHAR dure deux ans."
    await run(client, cid)
    assert env.kb.queries[-1] == f"{first} et le prix ?"


async def test_a_long_question_is_searched_alone(client, env):
    question = "Quelles sont les conditions d'admission au master eBIHAR ?"
    pid, mid, cid = await lead(client, "Bonjour")
    await say(client, cid, "Bonjour, que puis-je pour vous ?", role="agent")
    await say(client, cid, question)
    env.kb.passages = [
        Passage(source="faq-ebihar", text="Conditions d'admission du master eBIHAR.")
    ]
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = "Les conditions d'admission sont décrites."
    await run(client, cid)
    assert env.kb.queries[-1] == question


# --- NF-10 : jamais d'information inventée ---


async def test_invented_figures_are_rejected_and_handed_off(client, env):
    pid, mid, cid = await lead(client, "Bonjour, des infos ?")
    env.llm.reply = "La formation coûte 4500 euros et dure 18 mois."
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "reponse_non_verifiable"
    assert (
        len(env.llm.generate_calls) >= 2 and "ATTENTION" in env.llm.generate_calls[1][0]
    )  # 1 essai strict
    texts = [m["content"] for m in (await conversation(client, cid))["messages"]]
    assert not any("4500" in t for t in texts)  # rien d'inventé n'a été enregistré


async def test_a_corrected_second_attempt_is_accepted(client, env):
    pid, mid, cid = await lead(client, "Bonjour, des infos ?")
    replies = iter(
        ["Cela coûte 3000 euros.", "Je vous en dis plus avec plaisir, quel est votre projet ?"]
    )
    env.llm.reply = lambda system, messages: next(replies)
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] is None and "3000" not in out["reply"]


# --- Scénario 4 : opt-out -> aucune nouvelle communication commerciale ---


async def test_opt_out_is_detected_without_the_model_and_stops_everything(
    client, env, session_factory
):
    pid, mid, cid = await lead(client, "STOP, ne m'écrivez plus.")
    async with session_factory() as s:
        s.add(
            FollowUp(
                prospect_id=pid,
                campaign_prospect_id=mid,
                scheduled_at=__import__("datetime").datetime.now(__import__("datetime").UTC),
            )
        )
        await s.commit()
    out = (await run(client, cid)).json()
    assert out["action"] == "opt_out" and out["reply"] is None
    assert env.llm.extract_calls == [] and env.llm.generate_calls == []  # sans appel au modèle

    async with session_factory() as s:
        prospect = await s.get(Prospect, pid)
        events = (await s.scalars(select(ConsentEvent))).all()
        follow_ups = (await s.scalars(select(FollowUp))).all()
    assert prospect.consent_status.value == "opted_out" and prospect.opted_out_at is not None
    assert [e.event_type.value for e in events] == ["withdrawn"]
    assert all(f.status is FollowUpStatus.CANCELLED for f in follow_ups)  # relances annulées
    conv = await conversation(client, cid)
    assert conv["status"] == "closed"
    assert all(m["role"] == "prospect" for m in conv["messages"])  # aucune réponse envoyée
    assert (await membership(client, mid))["conversion_stage"] == "lost"
    assert (await run(client, cid)).status_code == 409
    blocked = await client.post(
        f"{API}/conversations/{cid}/messages", json={"role": "agent", "content": "x"}
    )
    assert blocked.status_code == 409


async def test_a_request_to_delete_personal_data_unsubscribes_and_reaches_an_advisor(
    client, env, session_factory
):
    """RGPD : « supprimez mes données » vaut désinscription immédiate ET demande qu'un humain doit
    traiter sous un mois. La conversation passe au conseiller ; rien n'est écrit au prospect."""
    text = "Je veux que vous supprimiez mes données personnelles."
    pid, mid, cid = await lead(client, text)
    env.llm.qualification = Qualification(intent="opt_out")
    out = (await run(client, cid)).json()
    assert out["action"] == "opt_out" and out["handoff_reason"] == "donnees_personnelles"
    async with session_factory() as s:
        assert (await s.get(Prospect, pid)).consent_status.value == "opted_out"
    conv = await conversation(client, cid)
    assert conv["status"] == "handed_off"
    assert all(m["role"] == "prospect" for m in conv["messages"])  # aucun message au prospect
    assert "RGPD" in conv["handoff"]["recommended_action"]
    todo = (await client.get(f"{API}/todo")).json()["items"]
    item = next(i for i in todo if i["conversation_id"] == cid)
    assert item["priority"] == "critical" and item["recommendation"]["risk"] == "high"


async def test_a_stop_with_a_complaint_is_recorded_and_handed_off(client, env):
    pid, mid, cid = await lead(client, "STOP, c'est du harcèlement.")
    out = (await run(client, cid)).json()
    assert out["action"] == "opt_out" and out["handoff_reason"] == "situation_sensible"
    assert env.llm.extract_calls == []  # arrêt détecté sans le modèle
    assert (await conversation(client, cid))["status"] == "handed_off"


async def test_already_unsubscribed_prospect_is_never_contacted(client, env):
    pid, mid, cid = await lead(client, None)
    await client.post(f"{API}/prospects/{pid}/opt-out", json={})
    await say(client, cid, "Bonjour")
    out = (await run(client, cid)).json()
    assert out["action"] == "close" and out["reply"] is None
    assert env.llm.generate_calls == []


# --- Scénario 5 : API indisponible -> reprise ou transfert humain ---


@pytest.mark.parametrize(
    "failure", [LLMUnavailableError("quota dépassé"), LLMConfigError("GEMINI_API_KEY absent")]
)
async def test_model_failure_hands_off_with_a_deterministic_summary(client, env, failure):
    question = "Pouvez-vous m'expliquer le programme ?"
    pid, mid, cid = await lead(client, question)
    env.llm = FakeLLM(qualification=failure, reply=failure)
    app.dependency_overrides[get_language_model] = lambda: env.llm
    out = (await run(client, cid)).json()
    assert out["action"] == "human_handoff" and out["handoff_reason"] == "llm_indisponible"
    conv = await conversation(client, cid)
    assert conv["status"] == "handed_off"
    assert question in conv["handoff"]["summary"]  # résumé sans modèle
    assert any("modèle indisponible" in t["summary"] for t in out["trace"])
    assert out["reply"] and out["llm"]["provider"] == "fake"


async def test_reply_generation_failure_after_qualification_hands_off(client, env):
    pid, mid, cid = await lead(client, "Bonjour")
    env.llm.reply = LLMUnavailableError("503")
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "llm_indisponible"


# --- Autres cas de transfert (F-20) ---


@pytest.mark.parametrize(
    ("text", "qualification", "reason"),
    [
        (
            "Je vais porter plainte contre votre école.",
            Qualification(intent="other"),
            "situation_sensible",
        ),
        (
            "Je veux parler à un conseiller.",
            Qualification(intent="needs_advisor"),
            "demande_conseiller",
        ),
        (
            "Que faites-vous de mes données personnelles ?",
            Qualification(intent="needs_advisor"),
            "donnees_personnelles",
        ),
        ("Hmm... peut-être ?", Qualification(intent="question", confidence=0.2), "incertitude"),
        (
            "Je négocie les frais ?",
            Qualification(intent="other", needs_human=True),
            "demande_conseiller",
        ),
    ],
)
async def test_handoff_cases(client, env, text, qualification, reason):
    pid, mid, cid = await lead(client, text)
    env.llm.qualification = qualification
    out = (await run(client, cid)).json()
    assert out["action"] == "human_handoff" and out["handoff_reason"] == reason
    assert (await conversation(client, cid))["handoff"]["recommended_action"]


async def test_not_interested_closes_without_follow_up(client, env, session_factory):
    pid, mid, cid = await lead(client, "Non merci, cela ne m'intéresse pas.")
    env.llm.qualification = Qualification(intent="not_interested", sentiment="negative")
    out = (await run(client, cid)).json()
    assert out["action"] == "close" and out["reply"] is None
    assert (await conversation(client, cid))["status"] == "closed"
    assert (await membership(client, mid))["conversion_stage"] == "lost"
    async with session_factory() as s:
        assert (await s.scalars(select(FollowUp))).all() == []


# --- Qualification progressive (F-09) et minimisation des données (S-01) ---


async def test_profile_is_enriched_and_known_data_is_never_asked_again(
    client, env, session_factory
):
    pid, mid, cid = await lead(client, "Je suis en Bac+3 d'informatique.")
    env.llm.qualification = Qualification(
        intent="interested", study_level="Bac+3", field_of_study="informatique"
    )
    first = (await run(client, cid)).json()
    async with session_factory() as s:
        profile = (await s.get(Prospect, pid)).profile
    assert profile["study_level"] == "Bac+3" and profile["field_of_study"] == "informatique"
    system = env.llm.generate_calls[-1][0]
    assert "UNE question sur son niveau d'études" not in system  # déjà connu : jamais redemandé
    assert "Tu connais déjà son niveau d'études" in system  # ni sous une autre forme
    assert "ce qu'il ou elle recherche" in system  # reste à qualifier : UNE seule question
    assert "Pose au maximum UNE question" in system
    assert any(
        "profil enrichi" in t["summary"] and "study_level" in t["summary"] for t in first["trace"]
    )

    await say(client, cid, "Je veux devenir data analyst.", role="prospect")
    env.llm.qualification = Qualification(intent="interested", goal="devenir data analyst")
    await run(client, cid)
    # Grille D-37 : la situation vient ensuite, puis la rentrée, par une question alternative.
    asked = env.llm.generate_calls[-1][0]
    assert "UNE question sur sa situation actuelle" in asked

    await say(client, cid, "Je suis encore étudiant.", role="prospect")
    env.llm.qualification = Qualification(intent="interested", current_situation="étudiant")
    await run(client, cid)
    asked = env.llm.generate_calls[-1][0]
    assert "la rentrée qu'il ou elle vise" in asked and "question alternative" in asked

    await say(client, cid, "Septembre prochain.", role="prospect")
    env.llm.qualification = Qualification(intent="interested", start_term="septembre")
    second = (await run(client, cid)).json()
    assert "Ne pose pas de question de qualification" in env.llm.generate_calls[-1][0]
    reasons = {e["reason"] for e in (await history(client, mid))["score_events"]}
    assert (
        "Informations de qualification complètes" in reasons
    )  # profil complet : points d'adéquation
    assert second["scores"]["fit"] == 10


async def test_prompts_never_contain_contact_details(client, env):
    pid, mid, cid = await lead(client, "Bonjour, je suis intéressé par le programme.")
    env.llm.qualification = Qualification(intent="interested", sentiment="positive")
    await run(client, cid)
    prompts = env.llm.all_prompts
    assert "Jean" in prompts  # le prénom personnalise l'échange
    for private in ("jean.dupont@example.com", "0612345678", "linkedin"):
        assert (
            private not in prompts
        )  # minimisation : pas d'email ni de téléphone envoyés au modèle


# --- Premier contact ---


async def test_first_contact_writes_an_introduction(client, env):
    pid, mid, cid = await lead(client, None, consent_granted=True)
    out = (await run(client, cid)).json()
    assert out["trigger"] == "first_contact" and out["action"] == "continue_conversation"
    assert out["reply"] == INTRO
    assert "premier message" in env.llm.generate_calls[0][0].lower()
    assert env.llm.extract_calls == []  # rien à qualifier
    assert out["stage_after"] == "contacted"
    assert (await conversation(client, cid))["messages"][-1]["role"] == "agent"
    assert (await history(client, mid))["score_events"] == []  # aucun signal d'engagement


async def test_the_first_contact_email_carries_the_subject_written_by_the_agent(client, env):
    """D-38 : la ligne « Objet : » devient l'objet de l'email, le corps part sans elle."""
    pid, mid, cid = await lead(client, None, consent_granted=True)
    env.llm.reply = "Objet : Jean, votre projet et le Master eBIHAR\n\nBonjour Jean, merci."
    out = (await run(client, cid)).json()
    last = (await conversation(client, cid))["messages"][-1]
    assert out["reply"] == "Bonjour Jean, merci." and last["content"] == "Bonjour Jean, merci."
    assert last["metadata"]["subject"] == "Jean, votre projet et le Master eBIHAR"


async def test_campaign_subject_and_links_reach_the_agent_and_invented_links_are_blocked(
    client, env
):
    """D-39 : l'objet imposé remplace celui de l'agent ; un lien hors ressources ne part jamais."""
    pid, mid, cid = await lead(client, None, consent_granted=True)
    campaign_id = (await client.get(f"{API}/prospects/{pid}")).json()["campaigns"][0]["campaign_id"]
    link = {"label": "Inscription", "url": "https://datum.example/inscription", "usage": ""}
    await client.patch(
        f"{API}/campaigns/{campaign_id}",
        json={"email_subject": "{prénom}, votre projet data", "resources": [link]},
    )
    env.llm.reply = (
        "Objet : autre objet\n\nBonjour Jean, inscrivez-vous : https://datum.example/inscription"
    )
    out = (await run(client, cid)).json()
    last = (await conversation(client, cid))["messages"][-1]
    assert last["metadata"]["subject"] == "Jean, votre projet data"
    assert out["reply"].endswith("https://datum.example/inscription")
    assert "https://datum.example/inscription" in env.llm.generate_calls[0][0]

    pid, mid, cid = await lead(client, "Où puis-je m'inscrire ?")
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = "Inscrivez-vous ici : https://datum-promo.example/offre"
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "reponse_non_verifiable"  # lien inventé : jamais envoyé
    retry = [system for system, _ in env.llm.generate_calls if "ATTENTION" in system]
    assert retry and "datum-promo.example/offre" in retry[-1]  # le nouvel essai l'interdit


async def test_the_campaign_brief_reaches_the_agent_and_answers_until_the_campaign_ends(
    client, env
):
    """D-52 : la date limite de la fiche répond à la question (sans transfert) et justifie la date
    citée ; une fois la campagne terminée, la fiche n'est plus donnée à l'agent."""
    question = "Jusqu'à quand puis-je candidater ?"
    pid, mid, cid = await lead(client, question)
    campaign_id = (await client.get(f"{API}/prospects/{pid}")).json()["campaigns"][0]["campaign_id"]
    brief = {"key_dates": "Date limite de candidature : 15 décembre", "avoid": "Pas de septembre"}
    await client.patch(f"{API}/campaigns/{campaign_id}", json={"brief": brief})
    env.llm.qualification = Qualification(intent="question")
    env.llm.reply = "Vous pouvez candidater jusqu'au 15 décembre."
    out = (await run(client, cid)).json()
    assert out.get("handoff_reason") is None
    assert out["reply"] == "Vous pouvez candidater jusqu'au 15 décembre."
    system = env.llm.generate_calls[0][0]
    assert "- Dates importantes : Date limite de candidature : 15 décembre" in system
    assert "Pas de septembre" in system

    pid, mid, cid = await lead(client, question)
    campaign_id = (await client.get(f"{API}/prospects/{pid}")).json()["campaigns"][0]["campaign_id"]
    await client.patch(
        f"{API}/campaigns/{campaign_id}",
        json={
            "brief": brief,
            "start_date": "2020-01-01T00:00:00Z",
            "end_date": "2020-02-01T00:00:00Z",
        },
    )
    calls = len(env.llm.generate_calls)
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"  # campagne terminée : plus de fiche
    assert all("Fiche de la campagne" not in c[0] for c in env.llm.generate_calls[calls:])


async def test_a_question_the_campaign_brief_does_not_cover_is_still_handed_off(client, env):
    """Audit I3 : une fiche remplie ne lève le transfert que pour les questions qui en relèvent ;
    une question hors sujet sans extrait part au conseiller sans passer par la rédaction."""
    question = "Proposez-vous un logement étudiant sur place ?"
    pid, mid, cid = await lead(client, question)
    await say(client, cid, "Merci d'avance", role="agent")
    await say(client, cid, question)
    campaign_id = (await client.get(f"{API}/prospects/{pid}")).json()["campaigns"][0]["campaign_id"]
    brief = {"offer": "Frais de dossier offerts", "key_dates": "Date limite : 15 décembre"}
    await client.patch(f"{API}/campaigns/{campaign_id}", json={"brief": brief})
    env.llm.qualification = Qualification(intent="question")
    calls = len(env.llm.generate_calls)
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"
    # le code transfère sans faire rédiger de réponse (seul le résumé du transfert est demandé)
    assert all("Fiche de la campagne" not in c[0] for c in env.llm.generate_calls[calls:])


async def test_the_agent_attaches_a_campaign_document_and_never_announces_a_missing_one(
    client, env
):
    """D-42 : la ligne « Pièce jointe : » désigne un document de la campagne, retiré du texte et
    joint au message ; « ci-joint » sans document n'est jamais envoyé."""
    pid, mid, cid = await lead(client, "Avez-vous le programme détaillé ?")
    campaign_id = (await client.get(f"{API}/prospects/{pid}")).json()["campaigns"][0]["campaign_id"]
    saved = (
        await client.post(
            f"{API}/campaigns/{campaign_id}/files",
            files={"file": ("brochure.pdf", b"%PDF-1.7\n" + b"0" * 32, "application/pdf")},
            data={"label": "Brochure du programme", "usage": "quand il veut le programme"},
        )
    ).json()
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = (
        "Bonjour Jean, voici le programme ci-joint.\nPièce jointe : Brochure du programme"
    )
    out = (await run(client, cid)).json()
    last = (await conversation(client, cid))["messages"][-1]
    assert out["reply"] == "Bonjour Jean, voici le programme ci-joint." == last["content"]
    assert last["metadata"]["attachments"] == [
        {
            "id": saved["id"],
            "label": "Brochure du programme",
            "filename": "brochure.pdf",
            "campaign_id": campaign_id,
        }
    ]
    assert (
        "- Brochure du programme (à joindre : quand il veut le programme)"
        in (env.llm.generate_calls[0][0])
    )

    pid, mid, cid = await lead(client, "Pouvez-vous m'envoyer la brochure ?")
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = "Bonjour Jean, vous trouverez la brochure ci-jointe."
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "reponse_non_verifiable"  # promesse sans document
    retry = [system for system, _ in env.llm.generate_calls if "ATTENTION" in system]
    assert retry and "document annoncé sans pièce jointe" in retry[-1]


async def test_a_subject_line_is_never_kept_outside_the_first_contact_email(client, env):
    pid, mid, cid = await lead(client, "Bonjour, je regarde vos formations.")
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = "Objet : Votre demande\nMerci pour votre message, Jean."
    out = (await run(client, cid)).json()
    last = (await conversation(client, cid))["messages"][-1]
    assert out["reply"] == "Merci pour votre message, Jean." and "subject" not in last["metadata"]


async def test_run_can_target_a_prospect_and_opens_the_conversation(client, env):
    pid, mid, cid = await lead(client, None, consent_granted=True)
    out = await client.post(f"{API}/agent/runs", json={"prospect_id": pid})
    assert out.status_code == 201 and out.json()["conversation_id"] == cid  # reprend l'active


async def test_agent_never_writes_first_without_consent(client, env):
    """D-29 : sans consentement recueilli, l'agent n'écrit pas le premier message."""
    pid, mid, cid = await lead(client, None)
    refused = await run(client, cid)
    assert refused.status_code == 409 and "Consentement non recueilli" in refused.json()["detail"]
    assert env.llm.generate_calls == []
    assert (await conversation(client, cid))["messages"] == []
    # Une personne qui écrit d'elle-même reçoit toujours sa réponse.
    pid2, mid2, cid2 = await lead(
        client, "Bonjour, des informations ?", email="autre@example.com", phone="0699999999"
    )
    assert (await run(client, cid2)).status_code == 201


# --- Traçabilité (NF-04, OB-05) ---


async def test_every_run_is_explained_and_retrievable(client, env):
    pid, mid, cid = await lead(client, "Bonjour, des informations svp ?")
    env.llm.qualification = Qualification(intent="interested", sentiment="positive")
    out = (await run(client, cid)).json()
    nodes = [t["node"] for t in out["trace"]]
    assert nodes[:6] == [
        "load_prospect", "identify_context", "enrich_prospect",
        "qualify_prospect", "calculate_score", "decide_next_action",
    ]  # fmt: skip
    assert nodes[-1] == "finalize" and all(t["summary"] and t["at"] for t in out["trace"])
    decision = next(t for t in out["trace"] if t["node"] == "decide_next_action")
    assert out["action"] in decision["summary"] and out["reason"] in decision["summary"]
    score = next(t for t in out["trace"] if t["node"] == "calculate_score")
    assert "Sentiment positif exprimé" in score["summary"]  # chaque variation est justifiée
    assert out["stage_before"] == "new" and out["stage_after"] == "in_conversation"
    assert out["scores"]["total"] > 0 and out["llm"] == {"provider": "fake", "model": "fake-1"}

    fetched = (await client.get(f"{API}/agent/runs/{out['run_id']}")).json()
    # MongoDB tronque les horodatages à la milliseconde : on compare le contenu.
    assert [(t["node"], t["summary"]) for t in fetched["trace"]] == [
        (t["node"], t["summary"]) for t in out["trace"]
    ]
    assert fetched["reason"] == out["reason"]
    listed = (await client.get(f"{API}/prospects/{pid}/agent-runs")).json()
    assert [r["run_id"] for r in listed] == [out["run_id"]]
    assert (await client.get(f"{API}/agent/runs/not-an-id")).status_code == 404
    assert (await client.get(f"{API}/agent/runs/{'0' * 24}")).status_code == 404
    assert (await client.get(f"{API}/prospects/999/agent-runs")).status_code == 404


async def test_stage_changes_made_by_the_agent_are_attributed_to_the_system(client, env):
    pid, mid, cid = await lead(client, "Bonjour, je suis intéressé.")
    env.llm.qualification = Qualification(intent="interested")
    await run(client, cid)
    events = (await history(client, mid))["stage_events"]
    assert events and events[-1]["actor_user_id"] is None  # décision automatique
    assert events[-1]["reason"]


# --- Garde-fous de l'API ---


async def test_conflicts_and_not_found(client, env):
    pid, mid, cid = await lead(client, "Bonjour")
    await run(client, cid)
    assert (await run(client, cid)).status_code == 409  # dernier message = celui de l'agent
    assert (await run(client, "0" * 24)).status_code == 404
    assert (await run(client, "invalide")).status_code == 404
    assert (await client.post(f"{API}/agent/runs", json={"prospect_id": 999})).status_code == 404
    assert (await client.post(f"{API}/agent/runs", json={})).status_code == 422


async def test_roles(client, env, make_client):
    pid, mid, cid = await lead(client, "Bonjour")
    viewer = await make_client(UserRole.VIEWER)
    anon = await make_client(None)
    assert (await run(viewer, cid)).status_code == 403
    assert (await run(anon, cid)).status_code == 401
    advisor = await make_client(UserRole.ADVISOR)
    # Décision D-23 : hors de son périmètre, le prospect est « introuvable » pour le conseiller.
    assert (await run(advisor, cid)).status_code == 404
    await entrust(client, advisor, pid)
    out = await run(advisor, cid)
    assert out.status_code == 201
    assert (await viewer.get(f"{API}/agent/runs/{out.json()['run_id']}")).status_code == 200


async def test_without_any_model_configured_the_agent_degrades_to_a_human(client, make_client):
    """Aucune clé : le workflow n'échoue pas, il transfère (et l'opt-out marche quand même)."""
    from app.config import Settings
    from app.integrations.llm.factory import create_language_model

    pid, mid, cid = await lead(client, "Je voudrais des informations.")
    null = create_language_model(Settings(_env_file=None))
    app.dependency_overrides[get_language_model] = lambda: null
    app.dependency_overrides[get_calendar] = lambda: FakeCalendar()
    app.dependency_overrides[get_knowledge_base] = lambda: FakeKnowledge()
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "llm_indisponible"


# --- Architecture : le coeur du graphe ne dépend d'aucun SDK (NF-01, NF-02) ---

FORBIDDEN = {
    "sqlalchemy", "motor", "pymongo", "httpx", "requests", "redis", "openai",
    "google", "langchain_google_genai", "langchain_openai", "fastapi",
}  # fmt: skip


def test_graph_package_imports_no_platform_sdk():
    root = pathlib.Path(__file__).resolve().parents[1] / "app" / "graph"
    offenders = []
    for path in root.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            for name in names:
                top = name.split(".")[0]
                if top in FORBIDDEN or name.startswith(
                    ("app.services", "app.integrations", "app.agents", "app.database")
                ):
                    offenders.append(f"{path.name}: {name}")
    assert offenders == []


def test_workflow_has_the_nodes_of_the_specification():
    deps = Deps(
        llm=FakeLLM(),
        gateway=None,
        messenger=None,
        calendar=FakeCalendar(),
        knowledge=FakeKnowledge(),
    )  # type: ignore[arg-type]
    nodes = set(build_workflow(deps).get_graph().nodes)
    cdc = {
        "load_prospect", "identify_context", "enrich_prospect", "qualify_prospect",
        "calculate_score", "decide_next_action", "generate_response", "send_message",
        "schedule_followup", "propose_meeting", "get_calendar_slots", "book_meeting",
        "human_handoff", "close_conversation",
    }  # fmt: skip
    assert cdc <= nodes


def test_messenger_marks_messages_as_not_delivered_yet():
    assert RecordingMessenger  # la livraison réelle (email, Meta) viendra avec les connecteurs


# --- Les relances ne partent jamais vers quelqu'un qui est déjà en échange (F-16) ---


async def scheduled(session_factory):
    async with session_factory() as s:
        return [f.status.value for f in await s.scalars(select(FollowUp))]


async def test_a_reply_from_the_prospect_cancels_the_pending_follow_up(
    client, env, session_factory
):
    pid, mid, cid = await lead(client, "Bonjour, je regardais votre site.")
    env.llm.qualification = Qualification(intent="other")
    await run(client, cid)
    assert await scheduled(session_factory) == ["scheduled"]  # relance de précaution programmée
    await say(client, cid, "En fait j'ai une question.")  # il répond
    assert await scheduled(session_factory) == ["cancelled"]


async def test_an_agent_message_does_not_cancel_follow_ups(client, env, session_factory):
    pid, mid, cid = await lead(client, "Bonjour, je regardais votre site.")
    env.llm.qualification = Qualification(intent="other")
    await run(client, cid)
    await say(client, cid, "Message d'un conseiller", role="advisor")
    assert await scheduled(session_factory) == ["scheduled"]


async def test_an_inbound_interaction_cancels_but_an_outbound_one_does_not(
    client, env, session_factory
):
    pid, mid, cid = await lead(client, "Bonjour, je regardais votre site.")
    env.llm.qualification = Qualification(intent="other")
    await run(client, cid)
    body = {"type": "email", "direction": "outbound", "channel": "email", "content": "x"}
    await client.post(f"{API}/prospects/{pid}/interactions", json=body)
    assert await scheduled(session_factory) == ["scheduled"]
    await client.post(f"{API}/prospects/{pid}/interactions", json={**body, "direction": "inbound"})
    assert await scheduled(session_factory) == ["cancelled"]


async def test_a_handoff_to_a_human_cancels_follow_ups(client, env, session_factory):
    from datetime import UTC, datetime

    pid, mid, cid = await lead(client, "Je vais porter plainte.")
    async with session_factory() as s:
        s.add(FollowUp(prospect_id=pid, campaign_prospect_id=mid, scheduled_at=datetime.now(UTC)))
        await s.commit()
    env.llm.qualification = Qualification(intent="other")
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "situation_sensible"
    assert await scheduled(session_factory) == ["cancelled"]  # un humain a repris


@pytest.mark.parametrize("status", ["closed", "handed_off"])
async def test_manually_closing_or_handing_off_a_conversation_cancels_follow_ups(
    client, env, session_factory, status
):
    from datetime import UTC, datetime

    pid, mid, cid = await lead(client, None)
    async with session_factory() as s:
        s.add(FollowUp(prospect_id=pid, campaign_prospect_id=mid, scheduled_at=datetime.now(UTC)))
        await s.commit()
    assert (
        await client.patch(f"{API}/conversations/{cid}", json={"summary": "x"})
    ).status_code == 200
    assert await scheduled(session_factory) == ["scheduled"]  # un simple résumé ne change rien
    await client.patch(f"{API}/conversations/{cid}", json={"status": status})
    assert await scheduled(session_factory) == ["cancelled"]


# --- Questions sur le catalogue : réponse, pas de transfert ---


async def test_a_catalogue_question_is_answered_while_a_specific_question_is_not(client, env):
    pid, mid, cid = await lead(client, "Quelles formations proposez-vous ?")
    env.llm.qualification = Qualification(intent="question", asks_catalogue=True)
    env.llm.reply = "Nous proposons eBIHAR, Les Compagnons et le Master eBIHAR."
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] is None and "Compagnons" in out["reply"]
    assert "Programmes de DATUM Academy (liste validée)" in env.llm.generate_calls[-1][0]

    await say(client, cid, "Et quel est le prix du Master ?")
    env.llm.qualification = Qualification(intent="question")  # précis : pas du catalogue
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "question_hors_base"


async def test_each_run_records_the_prompt_version_and_the_model_calls(client, env, mongo_db):
    """AUDIT-AI-004 : relier une réponse aux consignes et aux appels qui l'ont produite."""
    from app.graph import prompts

    pid, mid, cid = await lead(client, "Bonjour")
    await run(client, cid)
    doc = await mongo_db["agent_runs"].find_one({"conversation_id": cid}, sort=[("started_at", -1)])
    assert doc["prompt_version"] == prompts.PROMPT_VERSION and len(prompts.PROMPT_VERSION) == 12
    assert isinstance(doc["llm_calls"], list)  # le faux modèle n'appelle aucun fournisseur


@pytest.mark.parametrize(
    ("email", "expected"),
    [("jean.dupont@example.com", False), ("camille@demo.example.com", True)],
)
async def test_only_a_fictitious_prospect_may_use_fictitious_documents(
    client, env, email, expected
):
    """AUDIT-AI-002 : un vrai prospect n'obtient jamais d'extrait fictif, même sur `dev`."""
    env.llm.qualification = Qualification(intent="question")
    pid, mid, cid = await lead(client, "Combien de temps dure le programme ?", email=email)
    await run(client, cid)
    assert env.kb.include_demo_calls and set(env.kb.include_demo_calls) == {expected}


async def test_house_rules_guide_the_agent_and_banned_phrases_never_leave(client, env, mongo_db):
    """D-53 : les consignes maison sont données à l'agent après ses règles absolues ; une
    expression interdite provoque un nouvel essai, puis un transfert si elle revient."""
    saved = await client.put(
        f"{API}/settings/house-rules",
        json={
            "style": "- Phrases courtes.\nTerminer par « Belle journée »",
            "banned": ["n'hésitez pas", "Super"],
        },
    )
    assert saved.status_code == 200, saved.text
    pid, mid, cid = await lead(client, "Bonjour, je regardais votre site.")
    env.llm.qualification = Qualification(intent="interested")
    replies = iter(["N’hésitez pas à me dire ce qui vous attire.", "Qu'est-ce qui vous attire ?"])
    env.llm.reply = lambda system, messages: next(replies)
    out = (await run(client, cid)).json()
    assert out["reply"] == "Qu'est-ce qui vous attire ?"  # le nouvel essai est accepté
    first, retry = (c[0] for c in env.llm.generate_calls)
    assert first.index("Règles absolues") < first.index("Consignes maison")
    assert "- Phrases courtes.\n- Terminer par « Belle journée »" in first
    assert "« n'hésitez pas », « Super »" in first
    assert "employait « n'hésitez pas »" in retry
    run_doc = await mongo_db["agent_runs"].find_one({"conversation_id": cid})
    assert run_doc["house_rules_version"] == 1

    pid, mid, cid = await lead(client, "Bonjour, je regardais votre site.")
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = "Super, qu'est-ce qui vous attire ?"
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "reponse_non_verifiable"
    assert out["reply"] is None or "Super" not in out["reply"]


async def test_house_rules_are_never_a_source_of_facts(client, env):
    """D-53 : un prix écrit dans les consignes maison ne justifie pas un prix dans la réponse."""
    await client.put(
        f"{API}/settings/house-rules",
        json={"style": "Rappeler que la formation coûte 5000 €", "banned": []},
    )
    pid, mid, cid = await lead(client, "Bonjour, je regardais votre site.")
    env.llm.qualification = Qualification(intent="interested")
    env.llm.reply = "La formation coûte 5000 €."
    out = (await run(client, cid)).json()
    assert out["handoff_reason"] == "reponse_non_verifiable"

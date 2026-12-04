"""Non-régression (D-74) : chaque cas reprend une sortie fautive réellement produite par le modèle
lors des évaluations de la campagne 2026. Le contrôle de sortie et la couverture sont jugés par le
code ; ces phrases ne doivent plus jamais partir telles quelles."""

from types import SimpleNamespace

import pytest
from app.graph import policy, prompts
from app.graph.ports import HistoryMessage, Passage
from app.models.enums import ConversionStage

DOC = "Master eBIHAR 2026"


def _passage(section: str) -> Passage:
    return Passage(source=f"{DOC} / {section}", text="…")


@pytest.mark.parametrize(
    "reply",
    [
        "Les extraits à notre disposition ne précisent pas si l'école propose un accompagnement "
        "pour trouver l'entreprise d'accueil.",
        "Le Master eBIHAR est proposé en ligne, mais les informations disponibles ne précisent "
        "pas s'il est ouvert en alternance.",
        "D'après la base de connaissances, le master dure deux ans.",
    ],
)
def test_internal_sources_are_detected(reply):
    assert policy.mentions_internal_sources(reply)


def test_a_plain_answer_does_not_mention_internal_sources():
    assert not policy.mentions_internal_sources(
        "Le Master eBIHAR dure deux ans et se suit entièrement en ligne."
    )


def test_the_preface_never_keeps_an_internal_sentence():
    reply = (
        "Bonjour Camille,\n\nLes extraits à notre disposition ne mentionnent pas le programme "
        "Erasmus Mundus.\n\n[CONSEILLER] : un conseiller reprendra la conversation pour "
        "répondre à votre question sur Erasmus."
    )
    assert prompts.advisor_preface(reply, "Le master fait partie d'Erasmus Mundus ?") == ""


def test_a_thank_you_is_not_a_question_and_gets_no_invented_topic():
    inbound = (
        "Je suis développeur web à Abidjan depuis deux ans. Je crois avoir toutes les "
        "informations nécessaires, merci pour vos réponses."
    )
    assert not prompts.asks_something(inbound, "interested")
    assert prompts.topic_from_question("sur les modalités de la rentrée", inbound) is None


def test_the_topic_is_kept_when_the_prospect_asked_about_it():
    inbound = "Proposez-vous des bourses d'études ?"
    assert prompts.topic_from_question("sur les bourses d'études", inbound) is not None


@pytest.mark.parametrize(
    ("question", "section", "covered"),
    [
        ("Combien de temps dure le Master eBIHAR ?", "Durée et crédits", True),
        ("Quelles certifications puis-je obtenir ?", "Double certification", True),
        ("Proposez-vous des bourses d'études ?", "Coût du master", False),
        (
            "Proposez-vous des bourses d'études ?",
            "Tarif réduit pour les clients et employés Oracle",
            False,
        ),
    ],
)
def test_coverage_is_judged_on_section_headings(question, section, covered):
    assert prompts.passages_cover(question, [_passage(section)]) is covered


@pytest.mark.parametrize(
    "notice",
    [
        "*Je suis une intelligence artificielle. Un conseiller relit nos échanges et peut prendre "
        "le relais si nécessaire.*",
        "Cette réponse a été générée par une intelligence artificielle.",
    ],
)
def test_a_copied_ai_notice_never_leaves(notice):
    reply = f"Le master se suit entièrement en ligne.\n\n{notice}"
    out = policy.exit_check(reply, [], inbound=True)
    assert out == "Le master se suit entièrement en ligne."


def test_a_question_already_asked_is_not_asked_again():
    asked = "Travaillez-vous actuellement chez Oracle ou chez l'un de ses clients ?"
    history = [
        HistoryMessage(role="agent", content=f"Le tarif réduit existe. {asked}"),
        HistoryMessage(role="prospect", content="Et le tarif normal ?"),
    ]
    reply = f"Le tarif normal figure dans la brochure. {asked}"
    out = policy.exit_check(reply, history, inbound=True)
    assert out == "Le tarif normal figure dans la brochure."


def test_the_exit_check_drops_a_second_greeting_only_mid_conversation():
    reply = "Bonjour Camille, le master se suit entièrement en ligne."
    history = [HistoryMessage(role="agent", content="Bonjour, que puis-je pour vous ?")]
    assert policy.exit_check(reply, history, inbound=True).startswith("Le master")
    assert policy.exit_check(reply, [], inbound=True).startswith("Bonjour")


def _state(history):
    ctx = SimpleNamespace(
        history=history,
        profile={"study_level": "Licence 3"},
        stage=ConversionStage.NEW,
        pending_slots=[],
    )
    return {"ctx": ctx, "trigger": "inbound_message"}


def test_no_meeting_on_the_first_message_even_with_a_known_profile():
    first = [HistoryMessage(role="prospect", content="Proposez-vous des bourses ?")]
    assert not policy.can_offer_meeting(_state(first))  # type: ignore[arg-type]
    spoke = [HistoryMessage(role="agent", content="Bonjour, que puis-je pour vous ?"), *first]
    assert policy.can_offer_meeting(_state(spoke))  # type: ignore[arg-type]

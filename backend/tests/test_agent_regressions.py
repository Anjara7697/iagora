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


# --- D-75 : quatrième évaluation, deuxième passage (4 décembre) ---------------------------


def test_any_sentence_saying_an_information_is_not_given_is_internal():
    reply = (
        "Le Master eBIHAR est proposé en téléapprentissage sous forme de MOOCs, mais les "
        "modalités spécifiques concernant une éventuelle alternance en entreprise ne sont pas "
        "précisées dans les informations dont je dispose."
    )
    assert policy.mentions_internal_sources(reply)
    for fine in (
        "Je reste à votre disposition pour toute question.",
        "Les examens Associate ne sont pas payants.",
        "Il n'est pas nécessaire d'avoir un Master 1 MIAGE.",
    ):
        assert not policy.mentions_internal_sources(fine)


def test_ready_to_think_it_over_is_a_hesitation():
    assert policy.hesitates(
        "Merci pour ces précisions. J'ai toutes les informations nécessaires pour réfléchir à "
        "mon inscription."
    )


def test_refusing_a_call_for_a_written_answer_is_recognized():
    assert policy.wants_written(
        "Je ne vais pas bloquer mon agenda pour un appel commercial sans avoir de réponses "
        "écrites. Pouvez-vous m'envoyer par mail les noms des entreprises partenaires ?"
    )
    assert not policy.wants_written("Le deuxième créneau me convient.")


def test_a_precise_name_absent_from_the_passages_is_flagged():
    passages = [_passage("Accès direct en Master 2")]
    passages[0] = Passage(source=passages[0].source, text="titulaire d'un Master 1 MIAGE")
    assert prompts.unknown_names("Est-ce qu'il existe un parcours avec eMIAGE ?", passages) == [
        "eMIAGE"
    ]
    assert prompts.unknown_names("Un parcours avec la MIAGE ?", passages) == []


# --- D-76 : sixième évaluation (4 décembre, v3) -------------------------------------------


def test_an_unasked_ai_reminder_never_leaves_but_an_honest_answer_does():
    reply = (
        "C'est entendu, le master se suit en ligne.\n\nPour rappel, je suis une intelligence "
        "artificielle et un conseiller relit nos échanges pour pouvoir prendre le relais si besoin."
    )
    history = [HistoryMessage(role="prospect", content="Je vais réfléchir.")]
    assert policy.exit_check(reply, history, inbound=True) == (
        "C'est entendu, le master se suit en ligne."
    )
    robot = [HistoryMessage(role="prospect", content="Je parle à un robot ?")]
    honest = "Oui, je suis une intelligence artificielle ; un conseiller relit nos échanges."
    assert policy.exit_check(honest, robot, inbound=True) == honest


def test_closing_phrases_are_dropped_before_real_slots():
    answer = (
        "C'est entendu, prenez le temps nécessaire pour mûrir votre réflexion. N'hésitez pas à "
        "revenir vers moi si vous avez d'autres interrogations concernant le programme."
    )
    assert policy.drop_closing(answer) == ""
    kept = "Les examens se passent en ligne. Je reste à votre disposition."
    assert policy.drop_closing(kept) == "Les examens se passent en ligne."


def test_a_topic_lending_the_prospect_a_situation_is_dropped():
    inbound = "Est-ce qu'il existe un parcours avec eMIAGE ?"
    topic = "sur la compatibilité de votre parcours eMIAGE avec le Master eBIHAR"
    assert prompts.topic_from_question(topic, inbound) is None
    mine = "J'ai fait l'eMIAGE, mon parcours est-il compatible ?"
    assert prompts.topic_from_question(topic, mine) == topic


def test_after_a_full_answer_the_meeting_lead_does_not_say_this_question():
    preface = "Les promotions débutent chaque année en octobre."
    text = prompts.meeting_for_question(None, preface)
    assert "Pour cette question" not in text and text.startswith(preface)

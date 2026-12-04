"""Noeuds du workflow LangGraph (CdC §9.3).

Chaque noeud lit l'état, agit via les ports (`Deps`) et retourne une mise à jour partielle de
l'état plus une entrée de journal. Aucune dépendance à une API ou à un SDK de plateforme (NF-02).
"""

import logging
import re
from typing import Any

from app.graph import policy, prompts
from app.graph.ports import (
    CalendarError,
    CalendarNotConfiguredError,
    ChatMessage,
    Deps,
    HandoffSheet,
    LLMError,
    MessageBlockedError,
    Passage,
)
from app.graph.state import Action, Decision, Qualification, SalesAgentState, TraceEntry
from app.models.enums import ConversionStage

logger = logging.getLogger(__name__)

Update = dict[str, Any]

# Action recommandée au conseiller selon le motif du transfert (F-21).
RECOMMENDED_ACTIONS = {
    "question_hors_base": "Répondre à la question du prospect, absente de la base de connaissances",
    "demande_conseiller": "Reprendre la conversation : le prospect demande un échange humain",
    "situation_sensible": "Reprendre la conversation avec prudence : situation sensible détectée",
    "incertitude": "Relire le dernier message et clarifier la demande du prospect",
    "llm_indisponible": "Répondre au dernier message : l'assistant n'a pas pu le traiter",
    "agenda_non_configure": "Proposer un rendez-vous manuellement : aucun agenda n'est branché",
    "agenda_indisponible": "Proposer un rendez-vous manuellement : l'agenda est indisponible",
    "aucun_creneau": "Proposer un rendez-vous manuellement : aucun créneau disponible",
    "reservation_impossible": "Confirmer le rendez-vous manuellement : la réservation a échoué",
    "reponse_non_verifiable": "Répondre au prospect : la réponse de l'assistant était invérifiable",
    "donnees_personnelles": "Traiter la demande sur ses données personnelles (effacement, accès) "
    "dans le délai d'un mois (RGPD) ; le prospect est déjà désinscrit",
}
HANDOFF_MESSAGE = (
    "Je transmets votre demande à un conseiller de DATUM Academy, qui reprendra la "
    "conversation avec vous."
)


def handoff_message(topic: str | None, *, question: bool = False) -> str:
    """Message de transfert ; il nomme le sujet de la question quand le modèle l'a donné. Sans
    sujet, une question sans réponse est tout de même reprise (« Pour cette question… »)."""
    if not topic:
        if question:
            return (
                "Pour cette question, je transmets votre demande à un conseiller de DATUM "
                "Academy, qui reprendra la conversation avec vous."
            )
        return HANDOFF_MESSAGE
    return (
        f"Pour votre question {topic}, je transmets votre demande à un conseiller de DATUM "
        "Academy, qui reprendra la conversation avec vous."
    )


SUMMARY_SYSTEM = (
    "Tu rédiges une note interne pour un conseiller commercial. Résume en 3 phrases maximum la "
    "conversation fournie entre un prospect et l'agent : ce que le prospect cherche, ce qu'il a "
    "déjà dit, et la question ou la demande qui attend la réponse du conseiller. N'ajoute "
    "aucune information absente de la conversation. "
    "Ne t'adresse ni au prospect ni au conseiller : écris seulement le résumé."
)
_NOT_A_SUMMARY = re.compile(
    r"\b(veuillez|transmettez|pourriez-vous|pouvez-vous|je n'ai pas|aucune conversation)\b",
    re.IGNORECASE,
)


def transcript(history: Any, limit: int = 12) -> str:
    """Conversation en texte, à résumer (et non à continuer)."""
    return "\n".join(
        f"{'Prospect' if m.role == 'prospect' else 'Agent'} : {m.content}" for m in history[-limit:]
    )


NUMBER_OF_SLOTS = 3


def _t(node: str, summary: str) -> list[TraceEntry]:
    logger.info("agent.%s : %s", node, summary)
    return [TraceEntry(node=node, summary=summary)]


def _attachment(found: dict[str, Any]) -> dict[str, Any]:
    """Document joint, tel qu'il est gardé avec le message (D-42) : l'envoi le recharge par son
    identifiant ; le conseiller le voit et peut le relire dans le brouillon."""
    keys = ("id", "label", "filename", "campaign_id")
    return {key: found[key] for key in keys if found.get(key) is not None}


class WorkflowNodes:
    def __init__(self, deps: Deps) -> None:
        self.deps = deps

    # --- Chargement et contexte ---

    async def load_prospect(self, state: SalesAgentState) -> Update:
        ctx = await self.deps.gateway.load_context(state["prospect_id"], state["conversation_id"])
        return {
            "ctx": ctx,
            "trace": _t(
                "load_prospect",
                f"prospect {ctx.prospect_id}, étape {ctx.stage.value if ctx.stage else '-'}, "
                f"score {ctx.total_score}, {len(ctx.history)} message(s) d'historique",
            ),
        }

    async def identify_context(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        # F-08 : on répond sur le canal où la conversation a lieu.
        return {
            "answer_channel": ctx.channel,
            "target_code": ctx.target_code,
            "trace": _t(
                "identify_context",
                f"cible {ctx.target_code or '-'}, campagne {ctx.campaign_name or '-'}, "
                f"source {ctx.source_name or '-'}, canal {ctx.channel}",
            ),
        }

    async def enrich_prospect(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        profile = dict(ctx.profile)
        missing = policy.missing_fields(profile, state.get("target_code"))
        return {
            "profile": profile,
            "missing_fields": missing,
            "trace": _t(
                "enrich_prospect",
                f"profil connu : {sorted(k for k, v in profile.items() if v)}, "
                f"à compléter : {missing}",
            ),
        }

    # --- Qualification et score ---

    async def qualify_prospect(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        text = state.get("inbound_text", "")
        if state["trigger"] == "first_contact" or not text.strip():
            return {
                "qualification": None,
                "risk_alerts": [],
                "llm_failed": False,
                "trace": _t(
                    "qualify_prospect",
                    "relance programmée : rien à qualifier"
                    if state["trigger"] == "follow_up"
                    else "premier contact : rien à qualifier",
                ),
            }

        alerts = policy.sensitive_alerts(text)
        # Filet de sécurité : une demande d'arrêt est détectée sans dépendre du modèle (S-03).
        if policy.is_opt_out(text):
            q = Qualification(intent="opt_out", confidence=1.0)
            return {
                "qualification": q,
                "risk_alerts": alerts,
                "llm_failed": False,
                "trace": _t("qualify_prospect", "demande d'arrêt détectée (mots-clés)"),
            }

        system = prompts.qualification_system(ctx, state["profile"], ctx.pending_slots)
        try:
            q = await self.deps.llm.extract(system, prompts.to_chat(ctx.history), Qualification)
        except LLMError as exc:
            logger.warning("Qualification impossible (%s) : %s", type(exc).__name__, exc)
            return {
                "qualification": None,
                "risk_alerts": alerts,
                "llm_failed": True,
                "trace": _t(
                    "qualify_prospect",
                    f"modèle indisponible : {type(exc).__name__}",
                ),
            }

        if q.intent == "needs_advisor" and policy.asks_about_agent(text):
            # « Je parle à un robot ? » : une question à laquelle l'agent répond franchement,
            # pas une demande de conseiller (sauf demande explicite d'un humain).
            q = q.model_copy(update={"intent": "other", "needs_human": False})
        profile = dict(state["profile"])
        updates = {k: v for k, v in q.profile_updates().items() if profile.get(k) != v}
        if updates:
            await self.deps.gateway.save_profile(ctx.prospect_id, updates)
            profile.update(updates)
        missing = policy.missing_fields(profile, state.get("target_code"))
        return {
            "qualification": q,
            "profile": profile,
            "missing_fields": missing,
            "risk_alerts": alerts,
            "llm_failed": False,
            "trace": _t(
                "qualify_prospect",
                f"intention {q.intent}, sentiment {q.sentiment}, confiance {q.confidence:.2f}, "
                f"profil enrichi : {sorted(updates)}",
            ),
        }

    async def calculate_score(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        if ctx.membership_id is None:
            return {
                "interest_score": ctx.interest_score,
                "fit_score": ctx.fit_score,
                "total_score": ctx.total_score,
                "interest_level": ctx.interest_level,
                "trace": _t("calculate_score", "prospect sans campagne : pas de score"),
            }
        was_incomplete = bool(policy.missing_fields(ctx.profile, state.get("target_code")))
        now_complete = not state["missing_fields"]
        signals = policy.signals_from(
            state.get("qualification"),
            inbound=state["trigger"] == "inbound_message",
            profile_just_completed=was_incomplete and now_complete,
        )
        if not signals:
            return {
                "interest_score": ctx.interest_score,
                "fit_score": ctx.fit_score,
                "total_score": ctx.total_score,
                "interest_level": ctx.interest_level,
                "trace": _t("calculate_score", "aucun signal : score inchangé"),
            }
        snap = await self.deps.gateway.apply_signals(ctx.membership_id, signals)
        detail = "; ".join(f"{c.score_type.value} {c.points:+d} ({c.reason})" for c in snap.changes)
        return {
            "interest_score": snap.interest,
            "fit_score": snap.fit,
            "total_score": snap.total,
            "interest_level": snap.level,
            "trace": _t(
                "calculate_score",
                f"total {ctx.total_score} -> {snap.total}, niveau {snap.level} : "
                f"{detail or 'sans variation'}",
            ),
        }

    async def decide_next_action(self, state: SalesAgentState) -> Update:
        decision: Decision = policy.decide(state, self.deps.tuning)
        return {
            "decision": decision,
            "trace": _t("decide_next_action", f"{decision.action.value} : {decision.reason}"),
        }

    # --- Actions ---

    async def generate_response(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        decision = state["decision"]
        mode = "nurture" if decision.action is Action.NURTURE else "continue"
        text = state.get("inbound_text", "")
        q = state.get("qualification")

        query = text if text.strip() else (ctx.campaign_name or "")
        if text.strip() and q is not None and q.intent == "question":
            # Question de suivi courte (« et le prix ? ») : complétée par le contexte du prospect.
            query = policy.retrieval_query(text, ctx.history)
        # Les documents fictifs ne servent qu'aux prospects fictifs, quel que soit l'environnement.
        passages: list[Passage] = await self.deps.knowledge.search(
            query, state.get("target_code"), include_demo=ctx.is_demo
        )
        instruction = state.get("instruction") or None
        if instruction:
            # « Parle du financement » : les extraits sur ce sujet rejoignent ceux de la question,
            # seule source de faits (la consigne n'en apporte aucun).
            seen = {p.text for p in passages}
            extra_passages = await self.deps.knowledge.search(
                instruction, state.get("target_code"), include_demo=ctx.is_demo
            )
            passages += [p for p in extra_passages if p.text not in seen][:2]
        asks_catalogue = q is not None and q.asks_catalogue
        # « Je parle à un robot ? » se répond sans document (D-32) : pas de transfert.
        about_agent = policy.asks_about_agent(text)
        if (
            q is not None
            and q.intent == "question"
            and not passages
            # D-52 : la fiche de la campagne peut répondre (date limite, offre), seulement si la
            # question porte sur ce qu'elle dit ; toute autre question reste transférée (audit I3).
            and not prompts.brief_covers(text, ctx.campaign_brief)
            and not asks_catalogue
            and not about_agent
        ):
            # F-20 / NF-10 : question hors base de connaissances -> on ne devine pas.
            if policy.can_offer_meeting(state):
                return self._meeting_for_question(None, "", "question sans extrait validé")
            return {
                "needs_human": True,
                "handoff_reason": "question_hors_base",
                "trace": _t("generate_response", "question sans extrait validé : transfert"),
            }

        system = prompts.reply_system(
            ctx,
            state["profile"],
            passages,
            state.get("missing_fields", []),
            mode=mode,
            then_meeting=decision.answer_first,
            # D-34 : une question restée sans réponse n'est pas reposée au message suivant.
            hold_question=policy.question_unanswered(ctx.history, q, text),
            instruction=instruction,
            house_rules=self.deps.house_rules,
            # D-74 : sans question, pas de consigne « questions sans réponse ».
            asks_question=prompts.asks_something(text, q.intent if q is not None else None),
            unknown_names=prompts.unknown_names(text, passages),
        )
        messages = prompts.to_chat(ctx.history) or [
            ChatMessage(
                role="user", content="(le prospect vient d'arriver : écris le premier message)"
            )
        ]
        sources = [p.text for p in passages]
        sources += [ctx.campaign_name or "", ctx.source_name or "", prompts.CATALOGUE]
        sources += prompts.brief_sources(ctx.campaign_brief)
        # D-39 : seuls les liens des ressources de la campagne et des sources peuvent partir.
        allowed_links = sources + [str(r.get("url", "")) for r in ctx.campaign_resources]
        conversation = [m.content for m in ctx.history]
        # D-42 : documents joignables, sur l'email seulement ; la ligne « Pièce jointe : » est
        # retirée du message avant toute vérification.
        files = ctx.campaign_files if prompts.is_email(ctx.channel) else []

        claims: list[str] = []
        banned: list[str] = []
        attached: list[dict[str, Any]] = []
        extra = self.deps.tuning.extra_terms
        forbidden = self.deps.house_rules.banned

        def check(reply: str, attached: list[dict[str, Any]]) -> tuple[list[str], list[str]]:
            if prompts.defers_to_advisor(reply):
                return [], []
            return (
                policy.ungrounded_claims(
                    reply, sources, conversation=conversation, extra_terms=extra
                )
                + policy.unlisted_links(reply, allowed_links)
                + policy.attachment_claims(reply, attached)
            ), policy.banned_phrases(reply, forbidden)

        try:
            attached, reply = prompts.split_attachments(
                await self.deps.llm.generate(system, messages), files
            )
            claims, banned = check(reply, attached)
            if prompts.defers_to_advisor(reply) and prompts.passages_cover(text, passages):
                # D-72 : signal trop prudent alors que les extraits parlent du sujet : un essai
                # de plus, qui garde le signal s'ils ne répondent vraiment pas.
                attached, reply = prompts.split_attachments(
                    await self.deps.llm.generate(system + prompts.COVERED_RETRY_NOTE, messages),
                    files,
                )
                claims, banned = check(reply, attached)
            if claims or banned:  # un seul nouvel essai, plus strict
                note = (prompts.strict_retry_note(claims) if claims else "") + (
                    prompts.banned_retry_note(banned) if banned else ""
                )
                attached, reply = prompts.split_attachments(
                    await self.deps.llm.generate(system + note, messages), files
                )
                claims, banned = check(reply, attached)
        except LLMError as exc:
            logger.warning("Rédaction impossible (%s) : %s", type(exc).__name__, exc)
            return {
                "needs_human": True,
                "handoff_reason": "llm_indisponible",
                "llm_failed": True,
                "trace": _t(
                    "generate_response",
                    f"modèle indisponible : {type(exc).__name__}",
                ),
            }
        # D-34 : « je préfère laisser un conseiller vous apporter cette précision » écrit sans le
        # signal vaut le signal, sauf quand des créneaux suivent (le conseiller répondra alors au
        # rendez-vous proposé) ou en réponse à « je parle à un robot ? ».
        in_words = (
            mode != "nurture"
            and bool(ctx.history)
            and not decision.answer_first
            and not about_agent
            and policy.defers_to_advisor_in_words(reply)
        )
        # D-74 : un texte qui cite les sources internes ne part jamais, quel que soit le chemin.
        internal = policy.mentions_internal_sources(reply)
        if prompts.defers_to_advisor(reply) or in_words or internal:
            # Les extraits ne répondent pas à la question : le message (« un conseiller vous
            # répondra ») n'est pas envoyé, le transfert le remplace et la promesse est tenue.
            # D-71 : la partie de la question à laquelle les extraits répondent part devant.
            preface = prompts.advisor_preface(reply, text)
            if preface and any(check(preface, [])):
                preface = ""
            # D-74 : le sujet nommé au prospect vient de sa question, jamais d'une invention.
            topic = prompts.topic_from_question(prompts.advisor_topic(reply), text)
            if policy.can_offer_meeting(state) and mode != "nurture":
                return self._meeting_for_question(topic, preface, "réponse absente des extraits")
            return {
                "needs_human": True,
                "handoff_reason": "question_hors_base",
                "handoff_topic": topic,
                "handoff_preface": preface or None,
                "trace": _t(
                    "generate_response",
                    "réponse absente des extraits : transfert"
                    + (" (sources internes citées)" if internal else "")
                    + (" (renvoi au conseiller sans signal)" if in_words and not internal else ""),
                ),
            }
        # D-38 : l'email de premier contact porte un objet écrit par le modèle (vérifié avec le
        # message par le garde-fou ci-dessus) ; ailleurs, une ligne « Objet : » est retirée.
        subject, reply = prompts.split_subject(reply)
        # D-74 : contrôle de sortie unique (mention IA, salutation, question reposée).
        reply = policy.exit_check(reply, ctx.history, inbound=state["trigger"] == "inbound_message")
        if state["trigger"] != "first_contact" or not prompts.is_email(ctx.channel):
            subject = None
        elif imposed := prompts.imposed_subject(ctx):
            subject = imposed  # la campagne impose l'objet (D-39)
        if claims or not reply:
            return {
                "needs_human": True,
                "handoff_reason": "reponse_non_verifiable",
                "trace": _t(
                    "generate_response",
                    f"réponse rejetée (infos non sourcées : {claims or 'vide'})",
                ),
            }
        if banned:
            # D-53 : une expression interdite par les consignes maison ne part jamais, même
            # après un nouvel essai : le conseiller reprend la main.
            return {
                "needs_human": True,
                "handoff_reason": "reponse_non_verifiable",
                "trace": _t(
                    "generate_response",
                    f"réponse rejetée (expressions interdites : {', '.join(banned)})",
                ),
            }
        return {
            "reply_text": reply,
            "reply_metadata": {
                "mode": mode,
                "sources": [p.source for p in passages],
                "confidence": q.confidence if q is not None else None,
                **({"subject": subject} if subject else {}),
                **({"attachments": [_attachment(f) for f in attached]} if attached else {}),
                **({"instruction": instruction} if instruction else {}),
            },
            "needs_human": False,
            "trace": _t(
                "generate_response",
                f"réponse générée ({len(reply.split())} mots, {len(passages)} extrait(s)"
                + (f", joint : {', '.join(f['label'] for f in attached)}" if attached else "")
                + (", consigne du conseiller suivie" if instruction else "")
                + ")",
            ),
        }

    @staticmethod
    def _meeting_for_question(topic: str | None, preface: str, why: str) -> Update:
        """D-73 : prospect engagé et question sans réponse dans la base -> de vrais créneaux
        avec un conseiller, qui répondra, plutôt qu'un transfert sec. Sans créneau, le
        transfert a lieu (get_calendar_slots)."""
        return {
            "decision": Decision(
                Action.PROPOSE_MEETING,
                "Question sans réponse dans la base, prospect engagé : créneaux avec un conseiller",
                answer_first=True,
            ),
            "meeting_for_question": True,
            "handoff_topic": topic,
            "handoff_preface": preface or None,
            "reply_text": prompts.meeting_for_question(topic, preface),
            "reply_metadata": {"mode": "continue"},
            "needs_human": False,
            "trace": _t("generate_response", f"{why} : créneaux avec un conseiller"),
        }

    async def send_message(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        text = state.get("reply_text")
        if not text:
            return {"trace": _t("send_message", "aucun message à envoyer")}
        metadata = dict(state.get("reply_metadata", {}))
        if state["trigger"] == "follow_up":
            metadata["follow_up"] = {"membership_id": ctx.membership_id}
        if state["trigger"] == "first_contact":
            # L'agent écrit en premier : envoi étalé et limité à la fenêtre d'envoi.
            metadata["first_contact"] = True
        try:
            await self.deps.messenger.send(ctx, text, metadata)
        except MessageBlockedError as exc:
            return {
                "reply_text": None,
                "outcome": "blocked",
                "trace": _t("send_message", f"envoi refusé : {exc}"),
            }
        return {"trace": _t("send_message", f"message enregistré sur le canal {ctx.channel}")}

    async def schedule_followup(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        if state.get("outcome") == "blocked":
            return {"trace": _t("schedule_followup", "pas de relance : envoi refusé")}
        if ctx.stage in {ConversionStage.CONVERTED, ConversionStage.LOST}:
            return {"trace": _t("schedule_followup", "pas de relance : parcours terminé")}
        q = state.get("qualification")
        declined = q is not None and q.intent == "meeting_declined"
        delay = policy.follow_up_delay(state.get("interest_level"), declined=declined)
        reason = (
            "Rendez-vous refusé : relance" if declined else "Entretien d'un prospect peu engagé"
        )
        await self.deps.gateway.schedule_follow_up(
            ctx.prospect_id, ctx.membership_id, state["answer_channel"], delay, reason
        )
        return {
            "followup_scheduled": True,
            "trace": _t("schedule_followup", f"relance dans {delay.days} jour(s) : {reason}"),
        }

    async def get_calendar_slots(self, state: SalesAgentState) -> Update:
        # Créneaux proposés après une réponse (D-33) : sans agenda, la réponse part seule, sans
        # transfert ; le rendez-vous reste possible si le prospect le demande ensuite.
        after_answer = state["decision"].answer_first and bool(state.get("reply_text"))
        if state.get("meeting_for_question"):
            # D-73 : le message promet un conseiller ; sans créneau, le transfert tient parole.
            after_answer = False
        try:
            slots = await self.deps.calendar.get_available_slots(
                NUMBER_OF_SLOTS,
                advisor_email=state["ctx"].advisor_email,
                advisor_id=state["ctx"].advisor_id,
            )
        except CalendarError as exc:
            if after_answer:
                return {
                    "slots": [],
                    "trace": _t("get_calendar_slots", f"réponse sans créneaux : {exc}"),
                }
            # Pas d'agenda branché = transfert normal ; agenda en panne = incident.
            reason = (
                "agenda_non_configure"
                if isinstance(exc, CalendarNotConfiguredError)
                else "agenda_indisponible"
            )
            if state.get("meeting_for_question"):
                reason = "question_hors_base"
            return {
                "slots": [],
                "needs_human": True,
                "handoff_reason": reason,
                "trace": _t("get_calendar_slots", f"agenda indisponible : {exc}"),
            }
        if not slots and after_answer:
            return {"slots": [], "trace": _t("get_calendar_slots", "réponse sans créneaux")}
        if not slots:
            return {
                "slots": [],
                "needs_human": True,
                "handoff_reason": "question_hors_base"
                if state.get("meeting_for_question")
                else "aucun_creneau",
                "trace": _t("get_calendar_slots", "aucun créneau disponible"),
            }
        return {
            "slots": slots,
            "needs_human": False,
            "trace": _t("get_calendar_slots", f"{len(slots)} créneau(x) réellement disponible(s)"),
        }

    async def propose_meeting(self, state: SalesAgentState) -> Update:
        """Message déterministe : seuls des créneaux réels de l'agenda sont cités (NF-10)."""
        ctx = state["ctx"]
        slots = state["slots"]
        lines = "\n".join(f"{i}. {prompts.format_slot(s)}" for i, s in enumerate(slots, start=1))
        zone = prompts.zone_label(slots[0].timezone) if slots else ""
        offer = (
            f"des créneaux disponibles ({zone}) pour échanger avec un conseiller de DATUM "
            f"Academy :\n{lines}\nRépondez avec le numéro du créneau qui vous convient."
        )
        answer = state.get("reply_text") if state["decision"].answer_first else None
        if answer:
            # D-76 : pas de « n'hésitez pas à revenir vers moi » juste avant des créneaux.
            answer = policy.drop_closing(answer) or None
        if answer and state.get("meeting_for_question"):
            text = f"{answer}\n\nVoici {offer}"  # D-73 : la question attend le conseiller
        elif answer:
            # D-33 : la réponse rédigée (et vérifiée) d'abord, puis les vrais créneaux.
            text = f"{answer}\n\nPour avancer, voici {offer}"
        else:
            q = state.get("qualification")
            # D-75 : une demande de rendez-vous reçoit d'abord un accord, pas une liste sèche.
            lead = (
                "Avec plaisir, faisons le point sur votre situation.\n\n"
                if q is not None and q.intent == "meeting_request"
                else ""
            )
            text = prompts.opening(ctx) + lead + f"Voici {offer}"
        metadata: dict[str, Any] = {
            "mode": "meeting_proposal",
            "proposed_slots": [
                {
                    "id": s.id,
                    "start": s.start.isoformat(),
                    "end": s.end.isoformat(),
                    "timezone": s.timezone,
                }
                for s in slots
            ],
        }
        if state.get("meeting_for_question"):
            metadata["pending_question"] = state.get("inbound_text", "")
            # Seule la réponse partielle est rédigée par le modèle ; le reste est écrit ici.
            answer = state.get("handoff_preface") or None
        if answer:
            # Les `answer_chars` premiers caractères sont rédigés par le modèle ; la suite (les
            # créneaux) est écrite par le code.
            metadata["with_answer"] = True
            metadata["answer_chars"] = len(answer)
            metadata["sources"] = state.get("reply_metadata", {}).get("sources", [])
            if instruction := state.get("reply_metadata", {}).get("instruction"):
                metadata["instruction"] = instruction
        return {
            "reply_text": text,
            "reply_metadata": metadata,
            "trace": _t("propose_meeting", f"{len(slots)} créneau(x) proposé(s)"),
        }

    async def book_meeting(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        q = state["qualification"]
        assert q is not None and q.chosen_slot is not None  # noqa: S101 - garanti par decide()
        slot = ctx.pending_slots[q.chosen_slot - 1]
        try:
            meeting = await self.deps.calendar.book(
                slot,
                ctx.first_name,
                advisor_email=ctx.advisor_email,
                advisor_id=ctx.advisor_id,
                prospect_email=ctx.email,
            )
        except CalendarError as exc:
            return {
                "needs_human": True,
                "handoff_reason": "reservation_impossible",
                "trace": _t("book_meeting", f"réservation impossible : {exc}"),
            }
        appointment_id = await self.deps.gateway.create_appointment(
            ctx.prospect_id, ctx.advisor_id, meeting
        )
        text = (
            f"{prompts.opening(ctx)}C'est noté : rendez-vous {prompts.format_slot(slot)} "
            f"({prompts.zone_label(slot.timezone)})."
        )
        if meeting.meeting_url:
            text += f"\nLien de connexion : {meeting.meeting_url}"
        return {
            "appointment_id": appointment_id,
            "needs_human": False,
            "reply_text": text,
            "reply_metadata": {"mode": "meeting_confirmation", "appointment_id": appointment_id},
            "trace": _t("book_meeting", f"rendez-vous {appointment_id} créé ({slot.id})"),
        }

    # --- Transfert, désinscription, clôture ---

    async def human_handoff(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        reason = state.get("handoff_reason") or self._reason_from_decision(state)
        q = state.get("qualification")
        text = state.get("inbound_text", "")
        history = [
            {
                "role": m.role,
                "content": m.content,
                "at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in ctx.history[-10:]
        ]
        sheet = HandoffSheet(
            reason=reason,
            identity={
                "first_name": ctx.first_name,
                "last_name": ctx.last_name,
                "email": ctx.email,
                "phone": ctx.phone,
            },
            campaign=ctx.campaign_name,
            source=ctx.source_name,
            channel=ctx.channel,
            summary=await self._summary(state),
            history=history,
            score={
                "interest": state.get("interest_score", ctx.interest_score),
                "fit": state.get("fit_score", ctx.fit_score),
                "total": state.get("total_score", ctx.total_score),
                "level": state.get("interest_level", ctx.interest_level),
            },
            qualification={
                "intent": q.intent if q else None,
                "sentiment": q.sentiment if q else None,
                "profile": state.get("profile", ctx.profile),
                "missing": state.get("missing_fields", []),
            },
            pending_question=text
            if q is not None and q.intent in ("question", "needs_advisor")
            else None,
            recommended_action=RECOMMENDED_ACTIONS.get(reason, "Reprendre la conversation"),
            target_code=ctx.target_code,
        )
        await self.deps.gateway.save_handoff(ctx.conversation_id, sheet)
        out_of_base = reason == "question_hors_base"
        message = handoff_message(
            state.get("handoff_topic") if out_of_base else None, question=out_of_base
        )
        if not out_of_base and policy.wants_written(text):
            # D-75 : le prospect refuse l'appel et veut une réponse écrite : on la lui promet.
            message = (
                "Je transmets votre demande à un conseiller de DATUM Academy, qui vous répondra "
                "par écrit dans cette conversation."
            )
        if reason == "question_hors_base" and (preface := state.get("handoff_preface")):
            message = f"{preface}\n\n{message}"
        update: Update = {
            "handoff_reason": reason,
            "needs_human": True,
            "reply_text": message,
            "reply_metadata": {"mode": "handoff", "reason": reason},
            "trace": _t("human_handoff", f"transfert au conseiller : {reason}"),
        }
        try:
            await self.deps.messenger.send(ctx, message, update["reply_metadata"])
        except MessageBlockedError:
            update["reply_text"] = None
        return update

    def _reason_from_decision(self, state: SalesAgentState) -> str:
        if state.get("llm_failed"):
            return "llm_indisponible"
        if state.get("risk_alerts"):
            if policy.asks_about_personal_data(state.get("inbound_text", "")):
                return "donnees_personnelles"
            return "situation_sensible"
        q = state.get("qualification")
        if q is not None and q.confidence < self.deps.tuning.min_confidence:
            return "incertitude"
        return "demande_conseiller"

    async def _summary(self, state: SalesAgentState) -> str:
        """Résumé pour le conseiller : par le modèle si possible, sinon déterministe."""
        ctx = state["ctx"]
        fallback = (
            f"{ctx.first_name or 'Le prospect'} ({ctx.target_code or 'cible inconnue'}), "
            f"campagne {ctx.campaign_name or '-'}, "
            f"score {state.get('total_score', ctx.total_score)}. "
            f"Dernier message : « {state.get('inbound_text', '')[:300]} »"
        )
        if state.get("llm_failed") or not ctx.history:
            return fallback
        try:
            # La conversation est donnée comme un texte à résumer : en messages, le modèle
            # répondait parfois au prospect (« Veuillez me transmettre la conversation… »).
            summary = await self.deps.llm.generate(
                SUMMARY_SYSTEM,
                [ChatMessage(role="user", content=f"Conversation :\n{transcript(ctx.history)}")],
            )
        except LLMError:
            return fallback
        summary = summary.strip()
        if not summary or _NOT_A_SUMMARY.search(summary):
            return fallback
        return summary

    async def handle_opt_out(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        await self.deps.gateway.record_opt_out(ctx.prospect_id, ctx.channel, "agent_detection")
        update: Update = {
            "opted_out": True,
            "reply_text": None,
            "trace": _t("handle_opt_out", "opt-out enregistré, relances annulées, plus de message"),
        }
        if state.get("risk_alerts"):
            # Arrêt ET situation à traiter par un humain (« supprimez mes données », plainte) :
            # la désinscription est faite, la conversation passe au conseiller. Le prospect étant
            # désinscrit, aucun message ne lui est envoyé.
            text = state.get("inbound_text", "")
            data = policy.asks_about_personal_data(text)
            update["needs_human"] = True
            update["handoff_reason"] = "donnees_personnelles" if data else "situation_sensible"
        return update

    async def close_conversation(self, state: SalesAgentState) -> Update:
        ctx = state["ctx"]
        decision = state["decision"]
        await self.deps.gateway.close_conversation(ctx.conversation_id, decision.reason)
        return {
            "reply_text": None,
            "trace": _t("close_conversation", f"conversation clôturée : {decision.reason}"),
        }

    async def finalize(self, state: SalesAgentState) -> Update:
        """Applique le changement d'étape décidé, avec sa justification (F-13)."""
        ctx = state["ctx"]
        decision = state["decision"]
        action = decision.action
        if state.get("needs_human") and action is not Action.HUMAN_HANDOFF:
            action = Action.HUMAN_HANDOFF  # un noeud a demandé le transfert en cours de route
        outcome = state.get("outcome") or action.value
        stage_after = ctx.stage.value if ctx.stage else None
        if ctx.membership_id is not None and ctx.stage is not None:
            already_opted_out = ctx.consent_status == "opted_out" and action is Action.CLOSE
            change = policy.stage_for(
                action,
                ctx.stage,
                qualification_complete=not state.get("missing_fields", ["x"]),
                first_contact=state["trigger"] == "first_contact",
            )
            if change is not None and state.get("outcome") != "blocked" and not already_opted_out:
                stage, reason = change
                await self.deps.gateway.change_stage(ctx.membership_id, stage, reason)
                stage_after = stage.value
        return {
            "outcome": outcome,
            "stage_before": ctx.stage.value if ctx.stage else None,
            "stage_after": stage_after,
            "trace": _t(
                "finalize",
                f"issue {outcome}, étape {ctx.stage and ctx.stage.value} -> {stage_after}",
            ),
        }

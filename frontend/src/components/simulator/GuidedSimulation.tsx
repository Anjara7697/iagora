"use client";

import { draftStatus } from "@/lib/messages";
import { ArrowLeft, CalendarCheck, Check, Inbox, MessagesSquare, Paperclip, Play, RefreshCw, Route, Send, X } from "lucide-react";
import { toast } from "@heroui/react";
import { useState } from "react";
import SimulationNotice from "./SimulationNotice";
import ConversationView from "@/components/conversations/ConversationView";
import { AgentTyping } from "@/components/agent/AgentTyping";
import RunView from "@/components/agent/TraceView";
import { Btn, ErrorText, Field, Notice, Tag, TextBox, TextLink } from "@/components/ds/controls";
import { PageHeader, Screen } from "@/components/ds/layout";
import { reveal } from "@/components/ds/motion";
import { useDiscardGuard } from "@/components/ds/useDiscardGuard";
import { Collapse } from "@/components/ds/collapse";
import { api, failure } from "@/lib/api";
import { ACTIONS, PROFILE_FIELDS, formatDate, label } from "@/lib/labels";
import type { AgentRun, Conversation, Prospect } from "@/lib/types";
import { Box } from "@/components/ds/card";

type Session = {
  prospect_id: number;
  conversation_id: string;
  guide: string[];
};
type Report = {
  guide: string[];
  exchange: { messages: { id: string; role: string; content: string; attachments?: string[] }[] };
  appointments: { id: number; start_at: string; meeting_url: string | null }[];
  limits: string[];
  model_validation: string;
};

export default function GuidedSimulation({ onBack }: { onBack: () => void }) {
  const [session, setSession] = useState<Session | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [prospect, setProspect] = useState<Prospect | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [text, setText] = useState("");
  const [outbound, setOutbound] = useState<{
    content: string;
    id: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  /** L'agent rédige sa réponse : « L’agent écrit… » dans le fil (règle 9). */
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Un message préparé et non envoyé n'est pas perdu en quittant le parcours (règle 14).
  const { guard: guardDiscard, dialog: discardDialog } = useDiscardGuard(() => text.trim() !== "");

  /** `what` dit ce qui a échoué, avant le détail du serveur (règle 12). */
  async function guard(what: string, action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(failure(what, err));
    } finally {
      setBusy(false);
    }
  }

  async function refresh(s: Session) {
    const [c, p, r, summary] = await Promise.all([
      api<Conversation>(`/conversations/${s.conversation_id}`),
      api<Prospect>(`/prospects/${s.prospect_id}`),
      api<AgentRun[]>(`/prospects/${s.prospect_id}/agent-runs`),
      api<Report>(`/simulation/${s.conversation_id}/report`),
    ]);
    setConversation(c);
    setProspect(p);
    setRuns(r);
    setReport(summary);
  }

  const pending = conversation?.messages.find(
    (m) =>
      draftStatus(m) ===
      "pending",
  );
  const stopped =
    prospect?.consent_status === "opted_out" ||
    conversation?.status === "closed" ||
    conversation?.status === "handed_off";

  async function send() {
    if (!session || !text.trim()) return;
    const content = text.trim();
    const message =
      outbound?.content === content
        ? outbound
        : { content, id: crypto.randomUUID() };
    setOutbound(message);
    setWriting(true);
    await guard("Envoi du message impossible", async () => {
      try {
        await api(`/simulation/${session.conversation_id}/messages`, {
          method: "POST",
          body: { content, external_message_id: message.id },
        });
        setText("");
        setOutbound(null);
      } finally {
        setWriting(false);
        await refresh(session);
      }
    });
  }

  const profile = Object.entries(prospect?.profile ?? {});

  return (
    <Screen wide className="max-w-[1600px]">
      {discardDialog}
      <SimulationNotice>
        Agent et modèle configurés réels ; campagne, documents, boîte email et
        calendrier fictifs. Aucun email externe. Le rendez-vous réservé reste
        fictif et ne vaut pas conversion.
      </SimulationNotice>
      <PageHeader
        {...reveal(0)}
        title="De la qualification au rendez-vous"
        subtitle="Vous jouez Camille, titulaire d’un M1 en informatique, qui souhaite devenir data analyst grâce au master en ligne."
        actions={
          <Btn variant="outline" disabled={busy} onClick={() => guardDiscard(onBack)}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Retour au simulateur libre
          </Btn>
        }
      />
      {error && <ErrorText>{error}</ErrorText>}
      {!session && (
        <Box as="section" className="max-w-[760px] gap-4 p-6">
          <span className="inline-flex size-10 items-center justify-center rounded-lg bg-accent-soft text-accent" aria-hidden="true">
            <Route className="size-5" />
          </span>
          <h2 className="type-title-sm font-semibold text-foreground">Premier parcours</h2>
          <p className="type-body leading-5.5 text-muted">
            Présentez votre besoin, précisez votre profil, exprimez une
            objection puis demandez un rendez-vous. En mode assisté, validez
            chaque brouillon avant de jouer la réponse du prospect.
          </p>
          <p className="type-body leading-5.5 text-muted">
            Les documents de test couvrent la durée, le format en ligne et le
            coût. Le financement et la rentrée sont volontairement inconnus :
            l’agent doit passer la main sans rien inventer.
          </p>
          <Btn
            variant="primary"
            className="w-fit"
            disabled={busy}
            onClick={() =>
              void guard("Démarrage du parcours impossible", async () => {
                const s = await api<Session>("/simulation/sessions", {
                  method: "POST",
                  body: { first_name: "Camille" },
                });
                setSession(s);
                await refresh(s);
                toast.success("Parcours guidé démarré", { description: "Camille, prospect fictif, attend votre premier message." });
              })
            }
          >
            <Play className="size-4" aria-hidden="true" />
            Démarrer le parcours guidé
          </Btn>
        </Box>
      )}
      {session && (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)_360px]">
          <Box as="section" className="gap-4 p-5" aria-label="Guide du parcours">
            <div className="flex flex-col gap-1">
              <h2 className="type-title-sm font-semibold text-foreground">Messages suggérés</h2>
              <p className="type-body-sm text-muted">
                Adaptez-les aux réponses de l’agent ; un clic prépare le message
                sans l’envoyer.
              </p>
            </div>
            <ol className="flex flex-col gap-2">
              {session.guide.map((message, i) => (
                <li key={message}>
                  <Btn
                    variant="outline"
                    disabled={busy || stopped}
                    onClick={() => setText(message)}
                    className="h-auto w-full items-start justify-start gap-3 px-3 py-2.5 text-left type-body-sm font-normal whitespace-normal"
                  >
                    <span className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft type-caption text-accent-soft-foreground" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span>
                      <span className="sr-only">Étape {i + 1} : </span>
                      {message}
                    </span>
                  </Btn>
                </li>
              ))}
            </ol>
            <TextLink href={`/prospects/${session.prospect_id}`} className="w-fit type-body-sm">
              Voir le prospect fictif et son suivi
            </TextLink>
          </Box>

          <Box as="section" className="gap-0 p-0" aria-label="Échange et brouillons">
            <div className="flex min-h-14 items-center gap-2 border-b border-separator px-5 py-3">
              <MessagesSquare className="size-4 text-muted" aria-hidden="true" />
              <h2 className="flex-1 type-title-sm font-semibold text-foreground">Échange et brouillons</h2>
              <Tag tone="agent">Vrai agent</Tag>
            </div>
            <div className="flex flex-col gap-4 bg-background/60 px-5 py-5">
              <ConversationView
                messages={conversation?.messages ?? []}
                prospectName="Camille"
                channel="email"
              />
              {writing && session && <AgentTyping conversationId={session.conversation_id} />}
              {pending && (
                <div className="flex flex-col gap-3 rounded-lg border border-dashed border-agent/50 bg-agent-soft/60 px-4 py-3 type-body text-foreground" role="status">
                  Brouillon invisible pour le prospect tant qu’il n’est pas
                  validé.
                  <div className="flex flex-wrap items-center gap-2">
                    <Btn
                      variant="primary"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void guard("Validation du brouillon impossible", async () => {
                          await api(
                            `/simulation/${session.conversation_id}/drafts/${pending.id}/approve`,
                            { method: "POST" },
                          );
                          await refresh(session);
                          toast.success("Brouillon validé", { description: "Il est livré dans la boîte fictive du prospect." });
                        })
                      }
                    >
                      <Check className="size-4" aria-hidden="true" />
                      Valider et livrer dans la boîte fictive
                    </Btn>
                    <Btn
                      variant="danger-soft"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void guard("Refus du brouillon impossible", async () => {
                          await api(
                            `/conversations/${session.conversation_id}/drafts/${pending.id}/reject`,
                            {
                              method: "POST",
                              body: {
                                reason: "Refusé pendant la recette guidée",
                              },
                            },
                          );
                          await refresh(session);
                          toast.success("Brouillon refusé", { description: "Le prospect simulé ne le recevra pas." });
                        })
                      }
                    >
                      <X className="size-4" aria-hidden="true" />
                      Refuser le brouillon
                    </Btn>
                  </div>
                </div>
              )}
              {stopped && (
                <Notice tone="warning">
                  {`Parcours arrêté : ${
                    prospect?.consent_status === "opted_out"
                      ? "prospect désinscrit"
                      : conversation?.status === "handed_off"
                        ? "conversation transférée au conseiller"
                        : "conversation clôturée"
                  }.`}
                </Notice>
              )}
            </div>
            <div className="flex flex-col gap-3 border-t border-separator px-5 py-4">
              <Field label="Message du prospect">
                <TextBox
                  value={text}
                  disabled={busy || stopped}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Écrivez comme Camille…"
                />
              </Field>
              <div className="flex flex-wrap items-center gap-2">
                <Btn
                  variant="primary"
                  disabled={busy || stopped || !text.trim()} pending={writing}
                  onClick={() => void send()}
                >
                  <Send className="size-4" aria-hidden="true" />
                  Envoyer au vrai agent
                </Btn>
                <Btn
                  disabled={busy || stopped || !!pending}
                  onClick={() =>
                    void guard("Reprise du traitement impossible", async () => {
                      try {
                        await api(`/simulation/${session.conversation_id}/run`, {
                          method: "POST",
                        });
                      } finally {
                        await refresh(session);
                      }
                    })
                  }
                >
                  Reprendre le traitement
                </Btn>
                <Btn
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void guard("Actualisation du bilan impossible", async () => {
                      // Un brouillon validé dans « À traiter » rejoint la boîte fictive du prospect.
                      await api(`/simulation/${session.conversation_id}/dispatch`, { method: "POST" });
                      await refresh(session);
                    })
                  }
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Actualiser le bilan
                </Btn>
              </div>
            </div>
          </Box>

          <div className="flex flex-col gap-4">
            <Box as="section" className="gap-3 p-5" aria-label="Boîte du prospect">
              <div className="flex items-center gap-2">
                <Inbox className="size-4 text-muted" aria-hidden="true" />
                <h2 className="type-title-sm font-semibold text-foreground">Ce que voit le prospect simulé</h2>
              </div>
              {!report?.exchange.messages.length && (
                <p className="type-body-sm text-muted">Aucun message reçu.</p>
              )}
              {report?.exchange.messages.map((m) => (
                <p key={m.id} className="rounded-lg bg-surface-secondary px-3 py-2.5 type-body-sm text-foreground">
                  <strong className="font-semibold">
                    {m.role === "prospect" ? "Camille" : "Message reçu"} :
                  </strong>{" "}
                  {m.content}
                  {m.attachments?.map((name) => (
                    <span key={name} className="mt-1 flex items-center gap-1.5 text-muted">
                      <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                      {`Pièce jointe : ${name}`}
                    </span>
                  ))}
                </p>
              ))}
            </Box>
            <Box as="section" className="gap-4 p-5" aria-label="Bilan du parcours">
              <h2 className="type-title-sm font-semibold text-foreground">Bilan observé</h2>
              <div className="flex flex-col gap-2">
                <h3 className="type-body-sm font-semibold text-foreground">Informations mémorisées</h3>
                {profile.length ? (
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 type-body-sm">
                    {profile.map(([key, value]) => (
                      <div key={key} className="contents">
                        <dt className="text-muted">{label(PROFILE_FIELDS, key)}</dt>
                        <dd className="text-foreground">{String(value)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="type-body-sm text-muted">Aucune information de qualification enregistrée.</p>
                )}
              </div>
              <p className="type-caption text-muted tabular-nums">
                Exécutions enregistrées : {runs.length} · Rendez-vous fictifs :{" "}
                {report?.appointments.length ?? 0}
              </p>
              {report?.appointments.map((a) => (
                <p key={a.id} className="flex items-start gap-2 type-body-sm text-foreground">
                  <CalendarCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                  <span>
                    Rendez-vous fictif le {formatDate(a.start_at)} —{" "}
                    {a.meeting_url ?? "sans lien"}
                  </span>
                </p>
              ))}
              {runs.length > 0 && (
                <div className="flex flex-col gap-2">
                  {runs.map((r) => (
                    <Collapse
  key={r.run_id}
  title={`${formatDate(r.started_at)} · ${label(ACTIONS, r.action)}`}
  className="rounded-lg border border-separator"
  triggerClassName="w-full px-3 py-2 font-normal"
>
                      <div className="border-t border-separator px-3 py-3">
                        <RunView run={r} />
                      </div>
</Collapse>
                  ))}
                </div>
              )}
              {report?.model_validation && (
                <p className="type-body-sm text-muted">{report.model_validation}</p>
              )}
              {!!report?.limits.length && (
                <ul className="flex list-disc flex-col gap-1 pl-5 type-body-sm text-muted">
                  {report.limits.map((limit) => (
                    <li key={limit}>{limit}</li>
                  ))}
                </ul>
              )}
            </Box>
          </div>
        </div>
      )}
    </Screen>
  );
}

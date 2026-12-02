"use client";

/**
 * Détail d'un élément à traiter (UX-01) : quand l'élément a un panneau de décision (brouillon, candidature, opposition,
 * inscription), la décision suit directement la demande, pour être visible sans défiler ; la recommandation, les
 * sources et le contexte viennent ensuite, ou dans une colonne à droite sur grand écran. Sans panneau de décision
 * (question sans réponse, escalade), la recommandation reste le contenu principal.
 */

import { Alert } from "@heroui/react";
import { AlertTriangle, BookOpen, ExternalLink, ShieldAlert, Sparkles } from "lucide-react";
import { LinkButton, Notice, Tag, TextLink } from "@/components/ds/controls";
import { Eyebrow, cx } from "@/components/ds/layout";
import { Collapse } from "@/components/ds/collapse";
import { reveal } from "@/components/ds/motion";
import { DemoBadge, ScoreBadge, StageBadge } from "@/components/ds/ui";
import { qs } from "@/lib/api";
import { CHANNELS, HANDOFF_REASONS, PRIORITIES, RISKS, formatDate, label, EXECUTION } from "@/lib/labels";
import { Box } from "@/components/ds/card";
import { KindFilter, revealed, PanelProps, TASK_LABELS, itemName, KIND_TONE, PRIORITY_TONE, RISK_TONE, Confidence, DetailHead } from "@/components/todo/shared";
import { DraftPanel } from "@/components/todo/DraftPanel";
import { ApplicationReview, AppointmentReview, EnrollmentReview, OptOutReview } from "@/components/todo/ReviewPanels";
import { AddToKnowledge } from "@/components/knowledge/AddToKnowledge";

export function TodoDetail({
  kind,
  autoFocus,
  ...panel
}: PanelProps & { kind: KindFilter; autoFocus: boolean }) {
  const { item } = panel;
  const name = itemName(item);
  const rec = item.recommendation;
  /** Un panneau de décision existe pour ce type : il passe avant la recommandation. */
  const decides =
    !!item.draft ||
    item.kind === "application" ||
    item.kind === "opt_out_check" ||
    item.kind === "enrollment" ||
    item.kind === "appointment";
  const evidence = (
    <>
      {rec && (
        <Box
          as="section"
          aria-label="Éléments pour décider"
          {...revealed(
            2,
            "gap-0 overflow-hidden p-0 shadow-[var(--surface-shadow),inset_0_0_0_1px_color-mix(in_oklab,var(--agent)_22%,transparent)]",
          )}
        >
          <div className="flex flex-col gap-3 bg-agent-soft px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="inline-flex size-6 items-center justify-center rounded-lg bg-agent text-agent-foreground" aria-hidden="true">
                <Sparkles className="size-3.5" />
              </span>
              <span className="type-caption font-medium text-agent-soft-foreground">Prochaine action recommandée</span>
            </div>
            <h3 className="type-title-sm font-semibold text-foreground">{rec.action}</h3>
            {(() => {
              // Recommandation et fiche de transfert se recoupent souvent : on
              // n'affiche qu'une fois le texte le plus complet.
              const reason = rec.reason ?? "";
              const summary = item.handoff?.summary ?? "";
              const merged = summary.includes(reason) ? summary : reason;
              const extra =
                summary && !summary.includes(reason) && !reason.includes(summary);
              return (
                <>
                  {merged && <p className="type-body text-foreground/85">{merged}</p>}
                  {extra && item.handoff && (
                    <p className="type-body text-foreground/85">
                      <span className="text-muted">
                        {label(HANDOFF_REASONS, item.handoff.reason)} :
                      </span>{" "}
                      {summary}
                    </p>
                  )}
                </>
              );
            })()}
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone={RISK_TONE[rec.risk] ?? "neutral"} icon={<ShieldAlert className="size-3" aria-hidden="true" />}>
                Risque : {label(RISKS, rec.risk).toLowerCase()}
              </Tag>
              {rec.sources.length === 0 && (
                <span className="inline-flex items-center gap-1.5 type-caption font-medium text-warning-soft-foreground">
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  Aucune source de la base de connaissances.
                </span>
              )}
            </div>
          </div>
          <Collapse
title="Sources, confiance et contexte"
triggerClassName="w-full px-5 py-3 hover:bg-surface-secondary focus-visible:ring-inset"
>
            <div className="grid grid-cols-1 gap-5 border-t border-separator px-5 py-4 sm:grid-cols-3">
              <div className="flex flex-col gap-2">
                <Eyebrow>Sources utilisées</Eyebrow>
                {rec.sources.length > 0 ? (
                  <ul className="flex flex-col gap-1.5">
                    {rec.sources.map((s) => (
                      <li key={s} className="flex items-start gap-2 type-body text-foreground">
                        <BookOpen className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden="true" />
                        {s}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="type-body text-muted">Aucune source disponible.</p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Eyebrow>Confiance de l’agent</Eyebrow>
                <Confidence value={rec.confidence} />
                {item.draft && (
                  <>
                    <Eyebrow className="pt-2">Exécution</Eyebrow>
                    <div>
                      <Tag tone="warning">{label(EXECUTION, "pending")}</Tag>
                    </div>
                  </>
                )}
              </div>
              {item.prospect && (
                <div className="flex flex-col gap-2">
                  <Eyebrow>Contexte commercial</Eyebrow>
                  <div className="flex flex-wrap gap-1.5">
                    {item.prospect.stage && <StageBadge stage={item.prospect.stage} />}
                    {item.prospect.total_score != null && (
                      <ScoreBadge total={item.prospect.total_score} level={item.prospect.level} />
                    )}
                  </div>
                </div>
              )}
            </div>
</Collapse>
        </Box>
      )}
    </>
  );
  return (
    <section className="mx-auto flex w-full max-w-[980px] min-w-0 flex-1 flex-col gap-4" aria-label={`À traiter : ${name}`}>
      <DetailHead
        name={name}
        autoFocus={autoFocus}
        incident={item.kind === "incident"}
        chips={
          <>
            <Tag tone={KIND_TONE[item.kind]}>{TASK_LABELS[item.kind]}</Tag>
            <Tag tone={PRIORITY_TONE[item.priority] ?? "neutral"}>
              Priorité {label(PRIORITIES, item.priority).toLowerCase()}
            </Tag>
            {!rec && item.prospect?.stage && <StageBadge stage={item.prospect.stage} />}
            {!rec && item.prospect?.total_score != null && (
              <ScoreBadge total={item.prospect.total_score} level={item.prospect.level} />
            )}
            <DemoBadge email={item.prospect?.email} />
          </>
        }
        action={
          item.prospect && (
            <LinkButton
              variant="outline"
              size="sm"
              href={`/prospects/${item.prospect.id}${qs({ task: item.id, kind })}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Ouvrir la fiche prospect dans un nouvel onglet"
            >
              Ouvrir la fiche
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </LinkButton>
          )
        }
      />

      <Box as="div" {...revealed(1, "gap-2 p-5")}>
        <span className="sr-only">La demande à examiner</span>
        <h3 className="type-body font-semibold text-foreground">{item.title}</h3>
        {item.detail && (
          <blockquote className="rounded-lg border-l-2 border-border bg-surface-secondary px-4 py-3 type-body whitespace-pre-wrap text-foreground">
            « {item.detail} »
          </blockquote>
        )}
        <span className="type-caption text-muted">
          {item.appointment
            ? `Rendez-vous terminé ${formatDate(item.appointment.end_at)}`
            : `${label(CHANNELS, item.channel)} · ${formatDate(item.created_at)}`}
        </span>
      </Box>

      <div className={cx("flex flex-col gap-4", decides && rec && "2xl:grid 2xl:grid-cols-[minmax(0,1fr)_320px] 2xl:items-start")}>
        <div className="flex min-w-0 flex-col gap-4">
          {item.draft && (
            <div {...reveal(3)}>
              <DraftPanel key={item.id} {...panel} shortcuts />
            </div>
          )}
          {item.kind === "application" && <ApplicationReview {...panel} />}
          {item.kind === "opt_out_check" && <OptOutReview {...panel} />}
          {item.kind === "enrollment" && <EnrollmentReview {...panel} />}
          {item.kind === "appointment" && <AppointmentReview {...panel} />}
          {!decides && evidence}
          {item.kind === "kb_gap" && <AddToKnowledge key={item.id} conversationId={item.conversation_id} />}
        </div>
        {decides && rec && <aside aria-label="Contexte de la décision" className="flex min-w-0 flex-col gap-4">{evidence}</aside>}
      </div>

      {item.handoff && rec && (
        <p {...reveal(4)}>
          <TextLink href={`/conversations?id=${item.conversation_id}`}>
            Répondre dans la conversation →
          </TextLink>
        </p>
      )}

      {item.handoff && !rec && (
        <Notice tone="warning" {...reveal(3)}>
          <Alert.Title>Fiche de transfert — {label(HANDOFF_REASONS, item.handoff.reason)}</Alert.Title>
          <Alert.Description className="flex flex-col items-start gap-2">
            <span>{item.handoff.summary}</span>
            <TextLink href={`/conversations?id=${item.conversation_id}`}>Répondre dans la conversation →</TextLink>
          </Alert.Description>
        </Notice>
      )}
    </section>
  );
}

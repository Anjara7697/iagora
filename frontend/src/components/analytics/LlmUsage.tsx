"use client";

/**
 * Consommation du modèle par l'agent (D-58) : appels, jetons et coût estimé avec les prix saisis par l'administrateur
 * (Paramètres, « Coût du modèle »). Sans prix, l'écran le dit et ne calcule rien. Administrateur seulement.
 */

import { TextLink } from "@/components/ds/controls";
import { BarList, EmptyText, ErrorState, KpiStrip, Panel, Section } from "@/components/ds/layout";
import { Skeleton } from "@/components/ds/ui";
import type { LlmUsage } from "@/lib/types";
import { useApi } from "@/lib/useApi";

const SETTINGS = "/settings?section=couts";

/** Euros : quatre décimales sous un euro (les coûts par réponse sont souvent de l'ordre du centime). */
export function formatEuros(value: number): string {
  const digits = value !== 0 && Math.abs(value) < 1 ? 4 : 2;
  return value.toLocaleString("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Jetons : « 850 », « 12,4 k », « 3,2 M ». */
export function formatTokens(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} k`;
  return `${(value / 1_000_000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M`;
}

const unknownCost = (data: LlmUsage) => data.models.some((m) => !m.priced && m.input_tokens + m.output_tokens > 0);

export function useLlmUsage(days: string, enabled = true) {
  return useApi<LlmUsage>(enabled ? `/analytics/llm-usage?days=${days}` : null, { keepPrevious: true });
}

/** Page Analyses : section complète, même période que le reste de la page. */
export function LlmUsageSection({ days }: { days: string }) {
  const usage = useLlmUsage(days);
  const data = usage.data;
  const loading = !data && !usage.error;
  return (
    <Section title="Consommation du modèle" label="Consommation du modèle">
      {usage.error && <ErrorState message={`Consommation indisponible : ${usage.error.message}`} onRetry={usage.reload} />}
      {!usage.error && (
        <>
          <KpiStrip
            label="Coût du modèle"
            items={[
              { key: "cost", label: "Coût estimé", loading, value: data?.cost != null ? formatEuros(data.cost) : "—", hint: data && costHint(data) },
              {
                key: "per-reply",
                label: "Coût moyen par réponse",
                loading,
                value: data?.cost_per_reply != null ? formatEuros(data.cost_per_reply) : "—",
                hint: data ? `${data.replies} réponse(s) rédigée(s) · ${data.runs} traitement(s)` : undefined,
              },
              {
                key: "tokens",
                label: "Jetons",
                loading,
                value: data ? formatTokens(data.input_tokens + data.output_tokens) : "—",
                hint: data ? `${formatTokens(data.input_tokens)} en entrée · ${formatTokens(data.output_tokens)} en sortie` : undefined,
              },
              {
                key: "calls",
                label: "Appels au modèle",
                loading,
                value: data ? String(data.calls) : "—",
                hint: data ? `${data.failed} en échec${data.without_tokens ? ` · ${data.without_tokens} sans jetons renvoyés` : ""}` : undefined,
              },
            ]}
          />
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <Panel label="Par modèle" title="Par modèle">
              {loading && <Skeleton shape="rows" />}
              {data && data.models.length === 0 && <EmptyText>Aucun appel au modèle sur la période.</EmptyText>}
              {data && data.models.length > 0 && (
                <ul className="flex flex-col divide-y divide-separator">
                  {data.models.map((m) => (
                    <li key={m.model} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
                      <span className="min-w-0 flex-1 break-all type-body font-medium text-foreground">{m.model}</span>
                      <span className="type-body-sm text-muted tabular-nums">
                        {m.calls} appel(s) · {formatTokens(m.input_tokens)} / {formatTokens(m.output_tokens)} jetons
                      </span>
                      <span className="type-body-sm font-medium tabular-nums text-foreground">
                        {m.cost != null ? formatEuros(m.cost) : m.input_tokens + m.output_tokens > 0 ? "prix non renseigné" : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel label="Par jour" title="Jetons par jour">
              {loading && <Skeleton shape="rows" />}
              {data && data.per_day.length === 0 && <EmptyText>Aucun traitement sur la période.</EmptyText>}
              {data && data.per_day.length > 0 && (
                <BarList
                  labelWidth={96}
                  rows={data.per_day.map((d) => ({
                    key: d.day,
                    title: d.day,
                    label: new Date(`${d.day}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
                    value: d.input_tokens + d.output_tokens,
                  }))}
                />
              )}
            </Panel>
          </div>
          <p className="type-caption text-muted">
            Coût estimé : jetons renvoyés par le fournisseur × prix saisis dans{" "}
            <TextLink href={SETTINGS} className="type-caption">
              Paramètres, Coût du modèle
            </TextLink>
            . Prospects fictifs exclus ; la recherche documentaire (embeddings) et les outils d’évaluation ne sont pas
            comptés. Un modèle sans prix laisse le total « — » plutôt qu’un chiffre faux.
          </p>
        </>
      )}
    </Section>
  );
}

function costHint(data: LlmUsage) {
  if (data.calls === 0) return "aucun appel sur la période";
  if (unknownCost(data)) return "prix à renseigner pour au moins un modèle";
  return `sur ${data.days} jours`;
}

/** Page Agent : résumé du mois, lien vers le détail. */
export function LlmCostSummary() {
  const usage = useLlmUsage("30");
  const data = usage.data;
  return (
    <Panel
      label="Coût du modèle"
      title="Coût du modèle · 30 jours"
      action={
        <TextLink href="/analytics" className="type-body-sm">
          Détail dans Analyses
        </TextLink>
      }
    >
      {!data && !usage.error && <Skeleton shape="lines" />}
      {usage.error && <ErrorState message={`Coût indisponible : ${usage.error.message}`} onRetry={usage.reload} />}
      {data && (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-0.5">
            <dt className="type-caption text-muted">Coût estimé</dt>
            <dd className="type-title-sm font-semibold text-foreground tabular-nums">{data.cost != null ? formatEuros(data.cost) : "—"}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="type-caption text-muted">Par réponse</dt>
            <dd className="type-title-sm font-semibold text-foreground tabular-nums">
              {data.cost_per_reply != null ? formatEuros(data.cost_per_reply) : "—"}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="type-caption text-muted">Jetons</dt>
            <dd className="type-title-sm font-semibold text-foreground tabular-nums">{formatTokens(data.input_tokens + data.output_tokens)}</dd>
          </div>
          {unknownCost(data) && (
            <p className="type-caption text-muted sm:col-span-3">
              Prix à renseigner dans{" "}
              <TextLink href={SETTINGS} className="type-caption">
                Paramètres, Coût du modèle
              </TextLink>{" "}
              pour estimer le coût.
            </p>
          )}
        </dl>
      )}
    </Panel>
  );
}

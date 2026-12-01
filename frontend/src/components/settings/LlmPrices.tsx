"use client";

/**
 * Coût du modèle (D-58) : prix en euros d'un million de jetons, en entrée et en sortie, pour chaque modèle utilisé.
 * Aucun tarif n'est écrit dans le code : sans prix, Analyses montre les jetons et « prix non renseigné ». Enregistré à
 * part de la barre commune (comme les consignes maison, règle 31).
 */

import { toast } from "@heroui/react";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Btn, ErrorText, Field, NumberInput, TextInput } from "@/components/ds/controls";
import { SettingsCard } from "@/components/ds/settings";
import { Loading } from "@/components/ds/ui";
import { ApiError, api } from "@/lib/api";
import { formatDate } from "@/lib/labels";
import type { LlmPrices, LlmUsage } from "@/lib/types";
import { useApi } from "@/lib/useApi";

type Row = { model: string; input: number; output: number };
const MAX_MODELS = 20;

const toRows = (saved: LlmPrices["prices"], used: string[]): Row[] => {
  const prices = saved ?? {};
  const names = [...Object.keys(prices), ...used.filter((m) => !(m in prices))];
  return names.map((model) => ({ model, input: prices[model]?.input ?? 0, output: prices[model]?.output ?? 0 }));
};

export function LlmPricesSection({ hidden, onDirty }: { hidden: boolean; onDirty: (dirty: boolean) => void }) {
  const current = useApi<LlmPrices>("/settings/llm-prices");
  // Modèles utilisés sur 90 jours : proposés même sans prix, pour savoir quoi renseigner.
  const usage = useApi<LlmUsage>("/analytics/llm-usage?days=90");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!current.data || usage.loading) return;
    const next = toRows(current.data.prices, (usage.data?.models ?? []).map((m) => m.model));
    setRows(next);
    setSaved(JSON.stringify(next));
  }, [current.data, usage.data, usage.loading]);

  const dirty = rows !== null && JSON.stringify(rows) !== saved;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const trimmed = name.trim();
  const duplicate = !!rows?.some((r) => r.model === trimmed);
  const full = (rows?.length ?? 0) >= MAX_MODELS;

  const update = (model: string, patch: Partial<Row>) =>
    setRows((list) => (list ?? []).map((r) => (r.model === model ? { ...r, ...patch } : r)));

  async function save() {
    if (!rows) return;
    setBusy(true);
    setError(null);
    try {
      const prices = Object.fromEntries(rows.map((r) => [r.model, { input: r.input, output: r.output }]));
      await api<LlmPrices>("/settings/llm-prices", { method: "PUT", body: { prices } });
      toast.success("Prix du modèle enregistrés", { description: "Le coût estimé d’Analyses les utilise aussitôt." });
      setSaved(JSON.stringify(rows));
      current.reload();
    } catch (e) {
      setError(`Enregistrement impossible${e instanceof ApiError ? ` : ${e.message}` : "."}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      region="Coût du modèle"
      label="Paramètres"
      title="Coût du modèle"
      hidden={hidden}
      intro="Prix en euros d’un million de jetons, en entrée et en sortie, pour chaque modèle. Ils servent au coût estimé d’Analyses et de la page Agent. Reprenez le tarif de votre contrat ou de la page du fournisseur ; 0 pour une offre gratuite."
      aside={
        current.data?.updated_at ? (
          <span className="type-caption text-muted">Modifiés le {formatDate(current.data.updated_at)}</span>
        ) : undefined
      }
    >
      <Loading loading={!rows && !current.error} error={current.error} onRetry={current.reload} />
      {rows && (
        <div className="flex flex-col gap-4">
          {rows.length === 0 && <p className="type-body-sm text-muted">Aucun modèle utilisé ni renseigné pour l’instant.</p>}
          <ul className="flex flex-col divide-y divide-separator">
            {rows.map((r) => (
              <li key={r.model} className="flex flex-col gap-3 py-3 first:pt-0 sm:flex-row sm:items-end">
                <span className="min-w-0 flex-1 break-all type-body font-medium text-foreground sm:pb-2">{r.model}</span>
                <Field label="Entrée (€ / M jetons)" className="sm:w-44">
                  <NumberInput value={r.input} min={0} max={1000} step={0.01} onValueChange={(v) => update(r.model, { input: v })} />
                </Field>
                <Field label="Sortie (€ / M jetons)" className="sm:w-44">
                  <NumberInput value={r.output} min={0} max={1000} step={0.01} onValueChange={(v) => update(r.model, { output: v })} />
                </Field>
                <Btn
                  variant="ghost"
                  isIconOnly
                  aria-label={`Retirer le prix de ${r.model}`}
                  onClick={() => setRows((list) => (list ?? []).filter((x) => x.model !== r.model))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Btn>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Field
              label="Ajouter un modèle"
              hint="Nom exact, tel qu’il apparaît dans Analyses (ex. gemini-3.5-flash-lite)."
              error={duplicate ? "Ce modèle est déjà dans la liste." : full ? `${MAX_MODELS} modèles au plus.` : undefined}
              className="flex-1"
            >
              <TextInput value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Btn
              variant="secondary"
              disabled={!trimmed || duplicate || full}
              onClick={() => {
                setRows((list) => [...(list ?? []), { model: trimmed, input: 0, output: 0 }]);
                setName("");
              }}
            >
              <Plus className="size-4" aria-hidden="true" />
              Ajouter
            </Btn>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <div>
            <Btn variant="primary" onClick={() => void save()} disabled={!dirty} pending={busy}>
              Enregistrer les prix
            </Btn>
          </div>
        </div>
      )}
    </SettingsCard>
  );
}

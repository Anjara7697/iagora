"use client";

/**
 * Onglet « Cas de test » de la page Évaluation (D-65) : les cas « un message » créés dans la console, à créer,
 * modifier, dupliquer ou supprimer, et les cas du dépôt en lecture seule, qu'on peut copier pour en faire un cas à soi.
 * Les cas de la console se jouent avec le vrai modèle (onglet Lancer, suite « Cas un par un »).
 */

import { toast } from "@heroui/react";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Box } from "@/components/ds/card";
import { Collapse } from "@/components/ds/collapse";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { Btn, ErrorText, Segmented, Tag } from "@/components/ds/controls";
import { EmptyPanel, ErrorState } from "@/components/ds/layout";
import { Skeleton } from "@/components/ds/ui";
import CaseEditor, { EMPTY_CASE } from "@/components/evaluation/CaseEditor";
import ConsoleItems from "@/components/evaluation/ConsoleItems";
import KbQuestions from "@/components/evaluation/KbQuestions";
import { api, failure } from "@/lib/api";
import type { CaseExpectations, CasesResponse, TestCase } from "@/lib/evaluation";
import { ACTIONS, CHANNELS, HANDOFF_REASONS, INTENTS, label } from "@/lib/labels";
import { useApi } from "@/lib/useApi";

/** Les attentes vérifiées, en clair (une puce par attente). */
export function expectations(c: CaseExpectations): string[] {
  const out: string[] = [];
  if (c.intents.length) out.push(`Intention : ${c.intents.map((v) => label(INTENTS, v)).join(" ou ")}`);
  if (c.actions.length) out.push(`Action : ${c.actions.map((v) => label(ACTIONS, v)).join(" ou ")}`);
  if (c.handoff === true)
    out.push(
      c.handoff_reasons.length
        ? `Transfert : ${c.handoff_reasons.map((v) => label(HANDOFF_REASONS, v)).join(" ou ")}`
        : "Transfert attendu",
    );
  if (c.handoff === false) out.push("Pas de transfert");
  for (const m of c.must_mention) out.push(`Mentionne « ${m.split("|").join(" » ou « ")} »`);
  if (c.subject !== null) out.push(c.subject ? "Avec objet" : "Sans objet");
  if (c.words.length === 2) out.push(`${c.words[0]} à ${c.words[1]} mots`);
  return out;
}

function CaseRow({ c, actions }: { c: TestCase; actions: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2 border-t border-separator px-5 py-4 first:border-t-0 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone="accent">{c.category}</Tag>
          <Tag tone="muted">{label(CHANNELS, c.channel)}</Tag>
          <span className="type-caption text-muted">{c.id}</span>
        </div>
        <p className="type-body text-foreground">« {c.message || "(premier contact)"} »</p>
        <ul className="flex flex-wrap gap-1.5" aria-label="Attentes vérifiées">
          {expectations(c).map((e) => (
            <li key={e}>
              <Tag tone="neutral">{e}</Tag>
            </li>
          ))}
        </ul>
        {c.notes && <p className="type-body-sm text-muted">{c.notes}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-1.5">{actions}</div>
    </li>
  );
}

type CaseKind = "agent" | "conversations" | "simulation" | "kb";

export default function CaseLibrary({ kind, onKind }: { kind: CaseKind; onKind: (kind: CaseKind) => void }) {
  const cases = useApi<CasesResponse>("/evaluations/cases");
  const [editor, setEditor] = useState<{ initial: CaseExpectations; id: string | null; key: number } | null>(null);
  const [removing, setRemoving] = useState<TestCase | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = (initial: CaseExpectations, id: string | null) => setEditor({ initial, id, key: Date.now() });
  const copyOf = (c: TestCase): CaseExpectations => ({ ...EMPTY_CASE, ...c, notes: c.notes ?? "" });
  const remove = async (c: TestCase) => {
    setError(null);
    try {
      await api(`/evaluations/cases/${c.id}`, { method: "DELETE" });
      toast.success("Cas de test supprimé", { description: c.message.slice(0, 80) });
      cases.reload();
    } catch (err) {
      setError(failure("Suppression impossible", err));
    }
  };

  if (cases.error) return <ErrorState message={`Impossible de charger les cas : ${cases.error.message}`} onRetry={cases.reload} />;
  if (!cases.data) return <Skeleton shape="rows" />;
  const { builtin, custom, vocabulary } = cases.data;
  const targets = [...new Set(builtin.map((c) => c.target))];

  const kinds = (
    <Segmented<CaseKind>
      label="Sorte d’élément"
      value={kind}
      onChange={onKind}
      options={[
        { value: "agent", text: "Cas un par un" },
        { value: "conversations", text: "Conversations" },
        { value: "simulation", text: "Prospects simulés" },
        { value: "kb", text: "Base de connaissances" },
      ]}
    />
  );
  if (kind !== "agent")
    return (
      <div className="flex flex-col gap-4">
        {kinds}
        {kind === "kb" ? (
          <KbQuestions />
        ) : (
          <ConsoleItems kind={kind === "conversations" ? "conversations" : "personas"} vocabulary={vocabulary} />
        )}
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      {kinds}
      <p className="max-w-3xl type-body-sm text-muted">
        Un cas décrit un message de prospect et ce qu’on attend de l’agent. Il est vérifié par des règles (intention,
        action, transfert, mots attendus, forme), sans IA pour juger l’IA. Ceux créés ici sont gardés dans la base et se
        jouent avec le vrai modèle depuis l’onglet Lancer.
      </p>
      {error && <ErrorText>{error}</ErrorText>}

      <section aria-label="Cas créés dans la console" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-title-sm font-semibold text-foreground">Cas créés dans la console ({custom.length})</h2>
          <Btn variant="secondary" onClick={() => open(EMPTY_CASE, null)}>
            <Plus className="size-4" aria-hidden="true" />
            Nouveau cas
          </Btn>
        </div>
        {custom.length ? (
          <Box as="ul" className="gap-0 overflow-hidden p-0">
            {custom.map((c) => (
              <CaseRow
                key={c.id}
                c={c}
                actions={
                  <>
                    <Btn size="sm" variant="secondary" onClick={() => open(copyOf(c), c.id)} aria-label={`Modifier le cas ${c.id}`}>
                      <Pencil className="size-4" aria-hidden="true" />
                      Modifier
                    </Btn>
                    <Btn size="sm" variant="tertiary" onClick={() => open(copyOf(c), null)} aria-label={`Dupliquer le cas ${c.id}`}>
                      <Copy className="size-4" aria-hidden="true" />
                      Dupliquer
                    </Btn>
                    <Btn size="sm" variant="tertiary" onClick={() => setRemoving(c)} aria-label={`Supprimer le cas ${c.id}`}>
                      <Trash2 className="size-4" aria-hidden="true" />
                      Supprimer
                    </Btn>
                  </>
                }
              />
            ))}
          </Box>
        ) : (
          <Box as="div" className="p-0">
            <EmptyPanel
              icon={Plus}
              title="Aucun cas créé dans la console"
              description="Écrivez une question que posent vos prospects et ce que l’agent doit en faire, ou partez d’un cas du dépôt."
              action={<Btn onClick={() => open(EMPTY_CASE, null)}>Créer un cas</Btn>}
            />
          </Box>
        )}
      </section>

      <Collapse
        title={`Cas fournis avec l’application (${builtin.length}), en lecture seule`}
        className="rounded-lg border border-border px-4 py-3"
        triggerClassName="w-full type-body"
        headingLevel={2}
      >
        <p className="mt-2 type-body-sm text-muted">
          Écrits avec le code, ils se jouent aussi avec le faux modèle. « Partir de ce cas » en fait une copie modifiable.
        </p>
        <Box as="ul" className="mt-3 gap-0 overflow-hidden p-0">
          {builtin.map((c) => (
            <CaseRow
              key={c.id}
              c={c}
              actions={
                <Btn size="sm" variant="tertiary" onClick={() => open(copyOf(c), null)} aria-label={`Partir du cas ${c.id}`}>
                  <Copy className="size-4" aria-hidden="true" />
                  Partir de ce cas
                </Btn>
              }
            />
          ))}
        </Box>
      </Collapse>

      {editor && (
        <CaseEditor
          key={editor.key}
          open
          initial={editor.initial}
          editingId={editor.id}
          vocabulary={vocabulary}
          targets={targets}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            cases.reload();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={removing !== null}
        onOpenChange={(isOpen) => !isOpen && setRemoving(null)}
        title="Supprimer ce cas de test ?"
        description="Il ne sera plus proposé au lancement. Les passages déjà joués gardent leurs résultats."
        confirmLabel="Supprimer le cas"
        cancelLabel="Garder le cas"
        onConfirm={() => removing && void remove(removing)}
      />
    </div>
  );
}

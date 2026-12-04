"use client";

/**
 * Questions sur la vraie base de connaissances (D-67), dans l'onglet « Cas de test » : la question d'un prospect et ce
 * que la recherche doit retenir parmi les documents importés dans la console. Pas de modèle : seule la recherche est
 * mesurée (bon document retenu, rien retenu hors sujet).
 */

import { toast } from "@heroui/react";
import { Copy, LibraryBig, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Box } from "@/components/ds/card";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { Drawer } from "@/components/ds/Drawer";
import { Btn, ErrorText, Field, Notice, Segmented, SelectInput, Tag, TextBox, TextInput, TextLink } from "@/components/ds/controls";
import { EmptyPanel, ErrorState } from "@/components/ds/layout";
import { ActionsBar } from "@/components/ds/settings";
import { Skeleton } from "@/components/ds/ui";
import { useDiscardGuard } from "@/components/ds/useDiscardGuard";
import { api, failure } from "@/lib/api";
import type { KnowledgeDocument } from "@/lib/types";
import { useApi } from "@/lib/useApi";

export type KbQuestion = {
  id?: string;
  question: string;
  target: string;
  expect: string | null;
  same_topic: boolean;
  notes?: string;
};
type Expect = "document" | "none" | "same_topic";

const API_PATH = "/evaluations/custom-kb";
const EMPTY: KbQuestion = { question: "", target: "ebihar_students", expect: null, same_topic: false, notes: "" };
const expectOf = (q: KbQuestion): Expect => (q.same_topic ? "same_topic" : q.expect ? "document" : "none");

function Editor({
  initial,
  editingId,
  documents,
  onClose,
  onSaved,
}: {
  initial: KbQuestion;
  editingId: string | null;
  documents: KnowledgeDocument[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<KbQuestion>(initial);
  const [mode, setMode] = useState<Expect>(initial.expect || initial.same_topic ? expectOf(initial) : "document");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { guard, dialog } = useDiscardGuard(() => dirty);
  const edit = (patch: Partial<KbQuestion>) => {
    setForm({ ...form, ...patch });
    setDirty(true);
  };
  const body: KbQuestion = {
    ...form,
    expect: mode === "document" ? form.expect : null,
    same_topic: mode === "same_topic",
  };
  const missing = !form.question.trim()
    ? "Écrivez la question du prospect."
    : mode === "document" && !form.expect
      ? "Choisissez le document qui doit répondre."
      : null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(editingId ? `${API_PATH}/${editingId}` : API_PATH, { method: editingId ? "PUT" : "POST", body });
      toast.success(editingId ? "Question enregistrée" : "Question créée", { description: form.question.slice(0, 80) });
      setDirty(false);
      onSaved();
    } catch (err) {
      setError(failure("Enregistrement impossible", err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Drawer
        open
        onClose={() => guard(onClose)}
        eyebrow="Cas de test"
        title={editingId ? "Modifier la question" : "Nouvelle question"}
        icon={<LibraryBig aria-hidden="true" />}
      >
        <div className="flex flex-col gap-4">
          <p className="type-body-sm text-muted">
            La question est cherchée dans les documents importés, comme le fait l’agent. Sans modèle : on vérifie
            seulement ce que la recherche retient.
          </p>
          <Field label="Question du prospect">
            <TextBox rows={2} maxLength={500} value={form.question} onChange={(e) => edit({ question: e.target.value })} />
          </Field>
          <Field label="Programme du prospect">
            <TextInput maxLength={60} value={form.target} onChange={(e) => edit({ target: e.target.value })} />
          </Field>
          <Segmented<Expect>
            label="Ce que la recherche doit retenir"
            value={mode}
            onChange={(v) => {
              setMode(v);
              setDirty(true);
            }}
            options={[
              { value: "document", text: "Un document précis" },
              { value: "none", text: "Rien : hors sujet" },
              { value: "same_topic", text: "Même sujet, sans réponse" },
            ]}
          />
          {mode === "document" && (
            <SelectInput
              label="Document qui doit répondre"
              value={form.expect ?? ""}
              onChange={(v) => edit({ expect: v || null })}
              options={[
                { value: "", label: "Choisir un document" },
                ...documents.map((d) => ({ value: d.slug, label: d.title })),
              ]}
            />
          )}
          <p className="type-body-sm text-muted">
            {mode === "document"
              ? "Conforme si ce document est retenu, en premier."
              : mode === "none"
                ? "Conforme si rien n’est retenu : l’agent ne doit pas répondre avec un document hors sujet."
                : "La base parle du sujet sans répondre à la question : le score est mesuré, jamais compté en échec."}
          </p>
          <Field label="Notes" hint="Facultatif : d’où vient la question.">
            <TextBox rows={2} maxLength={1000} value={form.notes ?? ""} onChange={(e) => edit({ notes: e.target.value })} />
          </Field>
          {error && <ErrorText>{error}</ErrorText>}
          <ActionsBar>
            <Btn variant="primary" pending={busy} disabled={!!missing} onClick={() => void save()}>
              {editingId ? "Enregistrer" : "Créer"}
            </Btn>
            <Btn variant="tertiary" onClick={() => guard(onClose)}>
              Annuler
            </Btn>
            {missing && <span className="type-body-sm text-muted">{missing}</span>}
          </ActionsBar>
        </div>
      </Drawer>
      {dialog}
    </>
  );
}

export default function KbQuestions() {
  const list = useApi<(KbQuestion & { id: string })[]>(API_PATH);
  const documents = useApi<KnowledgeDocument[]>("/knowledge/documents");
  const [editor, setEditor] = useState<{ initial: KbQuestion; id: string | null; key: number } | null>(null);
  const [removing, setRemoving] = useState<{ id: string; question: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = (initial: KbQuestion, id: string | null) => setEditor({ initial, id, key: Date.now() });
  const remove = async (item: { id: string; question: string }) => {
    setError(null);
    try {
      await api(`${API_PATH}/${item.id}`, { method: "DELETE" });
      toast.success("Question supprimée", { description: item.question.slice(0, 80) });
      list.reload();
    } catch (err) {
      setError(failure("Suppression impossible", err));
    }
  };

  if (list.error)
    return <ErrorState message={`Impossible de charger les questions : ${list.error.message}`} onRetry={list.reload} />;
  if (!list.data || !documents.data) return <Skeleton shape="rows" />;
  const docs = documents.data;
  const titleOf = (slug: string) => docs.find((d) => d.slug === slug)?.title ?? `${slug} (document absent de la base)`;

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl type-body-sm text-muted">
        Ces questions mesurent la recherche dans la vraie base de connaissances : les documents de la campagne importés
        dans la console. Le simulateur et toutes les évaluations lisent cette même base. Sans modèle, gratuit, à
        relancer après chaque import.
      </p>
      {docs.length === 0 && (
        <Notice tone="warning">
          La base de connaissances est vide : importez les documents de la campagne dans{" "}
          <TextLink href="/knowledge">Base de connaissances</TextLink>{" "}
          avant d’écrire des questions.
        </Notice>
      )}
      <section aria-label="Questions créées dans la console" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-title-sm font-semibold text-foreground">Questions créées dans la console ({list.data.length})</h2>
          <Btn variant="secondary" onClick={() => open(EMPTY, null)}>
            <Plus className="size-4" aria-hidden="true" />
            Nouvelle question
          </Btn>
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        {list.data.length ? (
          <Box as="ul" className="gap-0 overflow-hidden p-0">
            {list.data.map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-2 border-t border-separator px-5 py-4 first:border-t-0 sm:flex-row sm:items-start"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <p className="type-body text-foreground">« {item.question} »</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag tone="muted">{item.target}</Tag>
                    <Tag tone="neutral">
                      {item.same_topic
                        ? "Même sujet, sans réponse"
                        : item.expect
                          ? `Attendu : ${titleOf(item.expect)}`
                          : "Hors sujet : rien à retenir"}
                    </Tag>
                  </div>
                  {item.notes && <p className="type-body-sm text-muted">{item.notes}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  <Btn size="sm" variant="secondary" onClick={() => open(item, item.id)} aria-label={`Modifier : ${item.question}`}>
                    <Pencil className="size-4" aria-hidden="true" />
                    Modifier
                  </Btn>
                  <Btn
                    size="sm"
                    variant="tertiary"
                    onClick={() => open({ ...item, id: undefined }, null)}
                    aria-label={`Dupliquer : ${item.question}`}
                  >
                    <Copy className="size-4" aria-hidden="true" />
                    Dupliquer
                  </Btn>
                  <Btn size="sm" variant="tertiary" onClick={() => setRemoving(item)} aria-label={`Supprimer : ${item.question}`}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    Supprimer
                  </Btn>
                </div>
              </li>
            ))}
          </Box>
        ) : (
          <Box as="div" className="p-0">
            <EmptyPanel
              icon={LibraryBig}
              title="Aucune question sur la base de connaissances"
              description="Écrivez une question que posent vos prospects et le document de la campagne qui doit y répondre."
              action={<Btn onClick={() => open(EMPTY, null)}>Créer une question</Btn>}
            />
          </Box>
        )}
      </section>
      {editor && (
        <Editor
          key={editor.key}
          initial={editor.initial}
          editingId={editor.id}
          documents={docs}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            list.reload();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={removing !== null}
        onOpenChange={(isOpen) => !isOpen && setRemoving(null)}
        title="Supprimer cette question ?"
        description="Elle ne sera plus mesurée. Les passages déjà joués gardent leurs résultats."
        confirmLabel="Supprimer"
        cancelLabel="Garder"
        onConfirm={() => removing && void remove(removing)}
      />
    </div>
  );
}

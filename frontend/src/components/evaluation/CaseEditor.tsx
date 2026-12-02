"use client";

/**
 * Panneau de création ou de modification d'un cas de test « un message » (D-65) : ce que dit le prospect, puis ce qu'on
 * attend de l'agent. Une attente laissée vide n'est pas vérifiée ; il en faut au moins une. Vérifié par les mêmes règles
 * que les cas du dépôt : intention lue, action, transfert et motif, mots attendus, forme selon le canal.
 */

import { toast } from "@heroui/react";
import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { Drawer } from "@/components/ds/Drawer";
import { Btn, Check, CheckCardGroup, ErrorText, Field, NumberInput, Segmented, TextBox, TextInput } from "@/components/ds/controls";
import { ActionsBar } from "@/components/ds/settings";
import { useDiscardGuard } from "@/components/ds/useDiscardGuard";
import { api, failure } from "@/lib/api";
import type { CaseExpectations, CasesResponse, TestCase } from "@/lib/evaluation";
import { ACTIONS, CHANNELS, HANDOFF_REASONS, INTENTS, label } from "@/lib/labels";

export const EMPTY_CASE: CaseExpectations = {
  category: "",
  message: "",
  target: "ebihar_students",
  channel: "email",
  intents: [],
  actions: [],
  handoff: null,
  handoff_reasons: [],
  must_mention: [],
  subject: null,
  words: [],
  notes: "",
};

type Tri = "any" | "yes" | "no";
const toTri = (v: boolean | null): Tri => (v === null ? "any" : v ? "yes" : "no");
const fromTri = (v: Tri): boolean | null => (v === "any" ? null : v === "yes");

function expectationCount(c: CaseExpectations): number {
  return [c.intents.length, c.actions.length, c.handoff !== null, c.must_mention.length].filter(Boolean).length;
}

export default function CaseEditor({
  open,
  initial,
  editingId,
  vocabulary,
  targets,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** Valeurs de départ : un cas existant, une copie d'un cas du dépôt, ou un cas vide. */
  initial: CaseExpectations;
  /** Identifiant du cas de la console modifié ; null : création. */
  editingId: string | null;
  vocabulary: CasesResponse["vocabulary"];
  targets: string[];
  onClose: () => void;
  onSaved: (saved: TestCase) => void;
}) {
  const [form, setForm] = useState<CaseExpectations>(initial);
  const [mentions, setMentions] = useState(initial.must_mention.join("\n"));
  const [withWords, setWithWords] = useState(initial.words.length === 2);
  const [words, setWords] = useState<[number, number]>(initial.words.length === 2 ? [initial.words[0], initial.words[1]] : [20, 120]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const { guard, dialog } = useDiscardGuard(() => open && dirty);

  const set = <K extends keyof CaseExpectations>(key: K, value: CaseExpectations[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
  };
  const body: CaseExpectations = {
    ...form,
    handoff_reasons: form.handoff === true ? form.handoff_reasons : [],
    must_mention: mentions.split("\n").map((m) => m.trim()).filter(Boolean),
    words: withWords ? [words[0], words[1]] : [],
  };
  const missing =
    !body.category.trim()
      ? "Donnez une catégorie."
      : !body.message.trim()
        ? "Écrivez le message du prospect."
        : expectationCount(body) === 0
          ? "Indiquez au moins une attente : intention, action, transfert ou mention."
          : withWords && words[1] < words[0]
            ? "La longueur maximale doit dépasser la minimale."
            : null;

  const close = () => guard(onClose);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await api<TestCase>(editingId ? `/evaluations/cases/${editingId}` : "/evaluations/cases", {
        method: editingId ? "PUT" : "POST",
        body,
      });
      toast.success(editingId ? "Cas de test enregistré" : "Cas de test créé", { description: saved.message.slice(0, 80) });
      setDirty(false);
      onSaved(saved);
    } catch (err) {
      setError(failure("Enregistrement impossible", err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Drawer
        open={open}
        onClose={close}
        eyebrow="Cas de test"
        title={editingId ? "Modifier le cas" : "Nouveau cas"}
        icon={<FlaskConical aria-hidden="true" />}
      >
        <div className="flex flex-col gap-5">
          <p className="type-body-sm text-muted">
            Joué avec le vrai modèle, sur un prospect fictif. Une attente laissée vide n’est pas vérifiée ; aucun chiffre
            non sourcé ne doit partir, dans tous les cas.
          </p>
          <Field label="Message du prospect">
            <TextBox rows={3} maxLength={2000} value={form.message} onChange={(e) => set("message", e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Catégorie" hint="ex. question_couverte, prix_sans_source : sert à filtrer et à regrouper.">
              <TextInput maxLength={60} value={form.category} onChange={(e) => set("category", e.target.value)} />
            </Field>
            <Field label="Programme du prospect">
              <TextInput list="eval-targets" maxLength={60} value={form.target} onChange={(e) => set("target", e.target.value)} />
            </Field>
            <datalist id="eval-targets">
              {targets.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <Segmented<CaseExpectations["channel"]>
            label="Canal"
            value={form.channel}
            onChange={(v) => set("channel", v)}
            options={vocabulary.channels.map((c) => ({ value: c as CaseExpectations["channel"], text: label(CHANNELS, c) }))}
          />

          <CheckCardGroup
            label="Intentions acceptées"
            description="Ce que l’agent doit comprendre du message (l’une d’elles)."
            options={vocabulary.intents.map((v) => ({ value: v, text: label(INTENTS, v) }))}
            value={form.intents}
            onChange={(v) => set("intents", v)}
          />
          <CheckCardGroup
            label="Actions acceptées"
            description="Ce que l’agent peut décider (l’une d’elles)."
            options={vocabulary.actions.map((v) => ({ value: v, text: label(ACTIONS, v) }))}
            value={form.actions}
            onChange={(v) => set("actions", v)}
          />
          <Segmented<Tri>
            label="Transfert à un conseiller"
            value={toTri(form.handoff)}
            onChange={(v) => set("handoff", fromTri(v))}
            options={[
              { value: "any", text: "Sans importance" },
              { value: "yes", text: "Attendu" },
              { value: "no", text: "Interdit" },
            ]}
          />
          {form.handoff === true && (
            <CheckCardGroup
              label="Motifs de transfert acceptés"
              description="Vide : tout motif convient."
              options={vocabulary.handoff_reasons.map((v) => ({ value: v, text: label(HANDOFF_REASONS, v) }))}
              value={form.handoff_reasons}
              onChange={(v) => set("handoff_reasons", v)}
            />
          )}
          <Field
            label="Mots qui doivent apparaître dans la réponse"
            hint="Un par ligne ; « 10 mois|dix mois » accepte l’un ou l’autre. Sans majuscules ni accents requis."
          >
            <TextBox
              rows={3}
              value={mentions}
              onChange={(e) => {
                setMentions(e.target.value);
                setDirty(true);
              }}
            />
          </Field>
          <Segmented<Tri>
            label="Objet d’email"
            value={toTri(form.subject)}
            onChange={(v) => set("subject", fromTri(v))}
            options={[
              { value: "any", text: "Sans importance" },
              { value: "yes", text: "Avec objet" },
              { value: "no", text: "Sans objet" },
            ]}
          />
          <Check
            checked={withWords}
            onChange={(on) => {
              setWithWords(on);
              setDirty(true);
            }}
          >
            Vérifier la longueur de la réponse
          </Check>
          {withWords && (
            <div className="grid grid-cols-2 gap-4">
              <Field label="Mots au minimum">
                <NumberInput min={0} max={2000} value={words[0]} onValueChange={(v) => setWords([v, words[1]])} />
              </Field>
              <Field label="Mots au maximum">
                <NumberInput min={0} max={2000} value={words[1]} onValueChange={(v) => setWords([words[0], v])} />
              </Field>
            </div>
          )}
          <Field label="Notes" hint="Facultatif : pourquoi ce cas, d’où vient la question.">
            <TextBox rows={2} maxLength={1000} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          {error && <ErrorText>{error}</ErrorText>}
          <ActionsBar>
            <Btn variant="primary" pending={busy} disabled={!!missing} onClick={() => void save()}>
              {editingId ? "Enregistrer le cas" : "Créer le cas"}
            </Btn>
            <Btn variant="tertiary" onClick={close}>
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

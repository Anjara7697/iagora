"use client";

/**
 * Conversations et profils de prospects simulés écrits dans la console (D-66), dans l'onglet « Cas de test ».
 * Une conversation : des messages du prospect, chacun avec ses attentes facultatives (transfert, mots attendus,
 * intention, action), vérifiés comme un cas. Un profil : un second modèle joue ce prospect. Les deux se jouent avec
 * le vrai modèle seulement ; ceux du dépôt restent dans leurs fichiers.
 */

import { toast } from "@heroui/react";
import {
  Copy,
  MessagesSquare,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { Box } from "@/components/ds/card";
import { Collapse } from "@/components/ds/collapse";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { Drawer } from "@/components/ds/Drawer";
import {
  Btn,
  CheckCardGroup,
  ErrorText,
  Field,
  NumberInput,
  Segmented,
  Tag,
  TextBox,
  TextInput,
} from "@/components/ds/controls";
import { EmptyPanel, ErrorState } from "@/components/ds/layout";
import { ActionsBar } from "@/components/ds/settings";
import { Skeleton } from "@/components/ds/ui";
import { useDiscardGuard } from "@/components/ds/useDiscardGuard";
import { expectations } from "@/components/evaluation/CaseLibrary";
import { EMPTY_CASE } from "@/components/evaluation/CaseEditor";
import { api, failure } from "@/lib/api";
import type { CasesResponse, Catalog } from "@/lib/evaluation";
import { ACTIONS, HANDOFF_REASONS, INTENTS, label } from "@/lib/labels";
import { useApi } from "@/lib/useApi";

type Turn = {
  says: string;
  intents: string[];
  actions: string[];
  handoff: boolean | null;
  handoff_reasons: string[];
  must_mention: string[];
};
export type ConsoleConversation = {
  id?: string;
  title: string;
  target: string;
  turns: Turn[];
  notes?: string;
};
export type ConsolePersona = {
  id?: string;
  title: string;
  target: string;
  goal: string;
  style: string;
  facts: string;
  opening: string;
  max_turns: number;
  notes?: string;
};
type Kind = "conversations" | "personas";

const EMPTY_TURN: Turn = {
  says: "",
  intents: [],
  actions: [],
  handoff: null,
  handoff_reasons: [],
  must_mention: [],
};
const EMPTY: { conversations: ConsoleConversation; personas: ConsolePersona } =
  {
    conversations: {
      title: "",
      target: "ebihar_students",
      turns: [{ ...EMPTY_TURN }],
      notes: "",
    },
    personas: {
      title: "",
      target: "ebihar_students",
      goal: "",
      style: "",
      facts: "",
      opening: "",
      max_turns: 6,
      notes: "",
    },
  };
const API_PATH: Record<Kind, string> = {
  conversations: "/evaluations/custom-conversations",
  personas: "/evaluations/custom-personas",
};
const NAMES: Record<
  Kind,
  { created: string; saved: string; removed: string; icon: typeof Plus }
> = {
  conversations: {
    created: "Conversation créée",
    saved: "Conversation enregistrée",
    removed: "Conversation supprimée",
    icon: MessagesSquare,
  },
  personas: {
    created: "Profil créé",
    saved: "Profil enregistré",
    removed: "Profil supprimé",
    icon: UserRound,
  },
};

type Tri = "any" | "yes" | "no";
const toTri = (v: boolean | null): Tri =>
  v === null ? "any" : v ? "yes" : "no";
const fromTri = (v: Tri): boolean | null => (v === "any" ? null : v === "yes");

function TurnFields({
  turn,
  index,
  vocabulary,
  onChange,
  onRemove,
}: {
  turn: Turn;
  index: number;
  vocabulary: CasesResponse["vocabulary"];
  onChange: (turn: Turn) => void;
  onRemove?: () => void;
}) {
  const n = index + 1;
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <legend className="px-1 type-body font-medium text-foreground">
        Message {n} du prospect
      </legend>
      <Field label={`Ce que dit le prospect (message ${n})`}>
        <TextBox
          rows={2}
          maxLength={2000}
          value={turn.says}
          onChange={(e) => onChange({ ...turn, says: e.target.value })}
        />
      </Field>
      <Segmented<Tri>
        label={`Transfert attendu au message ${n}`}
        value={toTri(turn.handoff)}
        onChange={(v) =>
          onChange({
            ...turn,
            handoff: fromTri(v),
            handoff_reasons: v === "yes" ? turn.handoff_reasons : [],
          })
        }
        options={[
          { value: "any", text: "Sans importance" },
          { value: "yes", text: "Attendu" },
          { value: "no", text: "Interdit" },
        ]}
      />
      <Field
        label={`Mots attendus dans la réponse au message ${n}`}
        hint="Un par ligne ; « a|b » : l’un ou l’autre."
      >
        <TextBox
          rows={2}
          value={turn.must_mention.join("\n")}
          onChange={(e) =>
            onChange({ ...turn, must_mention: e.target.value.split("\n") })
          }
        />
      </Field>
      <Collapse
        title="Intention, action et motif de transfert"
        triggerClassName="w-full type-body-sm"
      >
        <div className="mt-2 flex flex-col gap-3">
          <CheckCardGroup
            label={`Intentions acceptées au message ${n}`}
            options={vocabulary.intents.map((v) => ({
              value: v,
              text: label(INTENTS, v),
            }))}
            value={turn.intents}
            onChange={(v) => onChange({ ...turn, intents: v })}
          />
          <CheckCardGroup
            label={`Actions acceptées au message ${n}`}
            options={vocabulary.actions.map((v) => ({
              value: v,
              text: label(ACTIONS, v),
            }))}
            value={turn.actions}
            onChange={(v) => onChange({ ...turn, actions: v })}
          />
          {turn.handoff === true && (
            <CheckCardGroup
              label={`Motifs de transfert acceptés au message ${n}`}
              options={vocabulary.handoff_reasons.map((v) => ({
                value: v,
                text: label(HANDOFF_REASONS, v),
              }))}
              value={turn.handoff_reasons}
              onChange={(v) => onChange({ ...turn, handoff_reasons: v })}
            />
          )}
        </div>
      </Collapse>
      {onRemove && (
        <Btn size="sm" variant="tertiary" className="w-fit" onClick={onRemove}>
          <Trash2 className="size-4" aria-hidden="true" />
          Retirer le message {n}
        </Btn>
      )}
    </fieldset>
  );
}

function Editor({
  kind,
  initial,
  editingId,
  vocabulary,
  onClose,
  onSaved,
}: {
  kind: Kind;
  initial: ConsoleConversation | ConsolePersona;
  editingId: string | null;
  vocabulary: CasesResponse["vocabulary"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [conv, setConv] = useState(initial as ConsoleConversation);
  const [persona, setPersona] = useState(initial as ConsolePersona);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { guard, dialog } = useDiscardGuard(() => dirty);
  const names = NAMES[kind];
  const editConv = (next: ConsoleConversation) => {
    setConv(next);
    setDirty(true);
  };
  const editPersona = (patch: Partial<ConsolePersona>) => {
    setPersona({ ...persona, ...patch });
    setDirty(true);
  };
  const body =
    kind === "conversations"
      ? {
          ...conv,
          turns: conv.turns.map((t) => ({
            ...t,
            must_mention: t.must_mention.map((m) => m.trim()).filter(Boolean),
          })),
        }
      : persona;
  const missing =
    kind === "conversations"
      ? !conv.title.trim()
        ? "Donnez un titre."
        : conv.turns.some((t) => !t.says.trim())
          ? "Chaque message du prospect doit être écrit."
          : null
      : ["title", "goal", "style", "facts", "opening"].some(
            (k) => !String(persona[k as keyof ConsolePersona]).trim(),
          )
        ? "Remplissez le titre, l’objectif, la façon d’écrire, ce qu’il sait et son premier message."
        : null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(editingId ? `${API_PATH[kind]}/${editingId}` : API_PATH[kind], {
        method: editingId ? "PUT" : "POST",
        body,
      });
      toast.success(editingId ? names.saved : names.created, {
        description: (kind === "conversations" ? conv : persona).title,
      });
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
        title={
          kind === "conversations"
            ? editingId
              ? "Modifier la conversation"
              : "Nouvelle conversation"
            : editingId
              ? "Modifier le profil"
              : "Nouveau profil"
        }
        icon={<names.icon aria-hidden="true" />}
      >
        <div className="flex flex-col gap-4">
          <p className="type-body-sm text-muted">
            {kind === "conversations"
              ? "Les messages sont joués dans l’ordre, sur un prospect fictif, avec le vrai modèle. Chaque message est vérifié comme un cas ; s’y ajoutent les mesures de la conversation (redemandes, salutations répétées, présentation comme IA, parcours)."
              : "Un second modèle joue ce prospect, à partir de ces indications, jusqu’à son objectif ou au nombre maximal de messages. Il n’a pas le droit d’inventer un prix ou une durée."}
          </p>
          {kind === "conversations" ? (
            <>
              <Field label="Titre de la conversation">
                <TextInput
                  maxLength={200}
                  value={conv.title}
                  onChange={(e) => editConv({ ...conv, title: e.target.value })}
                />
              </Field>
              {conv.turns.map((t, i) => (
                <TurnFields
                  key={i}
                  turn={t}
                  index={i}
                  vocabulary={vocabulary}
                  onChange={(turn) =>
                    editConv({
                      ...conv,
                      turns: conv.turns.map((x, j) => (j === i ? turn : x)),
                    })
                  }
                  onRemove={
                    conv.turns.length > 1
                      ? () =>
                          editConv({
                            ...conv,
                            turns: conv.turns.filter((_, j) => j !== i),
                          })
                      : undefined
                  }
                />
              ))}
              {conv.turns.length < 12 && (
                <Btn
                  variant="secondary"
                  className="w-fit"
                  onClick={() =>
                    editConv({
                      ...conv,
                      turns: [...conv.turns, { ...EMPTY_TURN }],
                    })
                  }
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Ajouter un message
                </Btn>
              )}
            </>
          ) : (
            <>
              <Field label="Titre du profil">
                <TextInput
                  maxLength={200}
                  value={persona.title}
                  onChange={(e) => editPersona({ title: e.target.value })}
                />
              </Field>
              <Field
                label="Son objectif"
                hint="Ce qu’il veut obtenir : il écrit « [FIN] » une fois atteint ou s’il abandonne."
              >
                <TextBox
                  rows={2}
                  maxLength={800}
                  value={persona.goal}
                  onChange={(e) => editPersona({ goal: e.target.value })}
                />
              </Field>
              <Field label="Sa façon d’écrire">
                <TextInput
                  maxLength={400}
                  value={persona.style}
                  onChange={(e) => editPersona({ style: e.target.value })}
                />
              </Field>
              <Field
                label="Ce qu’il sait de lui"
                hint="Niveau d’études, situation, contraintes : il ne connaît pas la formation."
              >
                <TextBox
                  rows={2}
                  maxLength={800}
                  value={persona.facts}
                  onChange={(e) => editPersona({ facts: e.target.value })}
                />
              </Field>
              <Field label="Son premier message">
                <TextBox
                  rows={2}
                  maxLength={1000}
                  value={persona.opening}
                  onChange={(e) => editPersona({ opening: e.target.value })}
                />
              </Field>
              <Field label="Messages au plus (2 à 12)">
                <NumberInput
                  min={2}
                  max={12}
                  value={persona.max_turns}
                  onValueChange={(v) => editPersona({ max_turns: v })}
                />
              </Field>
            </>
          )}
          {error && <ErrorText>{error}</ErrorText>}
          <ActionsBar>
            <Btn
              variant="primary"
              pending={busy}
              disabled={!!missing}
              onClick={() => void save()}
            >
              {editingId ? "Enregistrer" : "Créer"}
            </Btn>
            <Btn variant="tertiary" onClick={() => guard(onClose)}>
              Annuler
            </Btn>
            {missing && (
              <span className="type-body-sm text-muted">{missing}</span>
            )}
          </ActionsBar>
        </div>
      </Drawer>
      {dialog}
    </>
  );
}

const INTROS: Record<Kind, string> = {
  conversations:
    "Une conversation enchaîne les messages d’un prospect. Chaque message est vérifié comme un cas, et s’y ajoutent les mesures de la conversation (questions redemandées, salutations répétées, parcours mené au bout). Celles créées ici sont gardées dans la base et se jouent avec le vrai modèle depuis l’onglet Lancer.",
  personas:
    "Un profil décrit un prospect qu’un second modèle joue, message après message, jusqu’à son objectif. On mesure le comportement de l’agent sur plusieurs passages. Ceux créés ici sont gardés dans la base et se jouent avec le vrai modèle depuis l’onglet Lancer.",
};

export default function ConsoleItems({
  kind,
  vocabulary,
}: {
  kind: Kind;
  vocabulary: CasesResponse["vocabulary"];
}) {
  const list = useApi<
    (ConsoleConversation & ConsolePersona & { id: string })[]
  >(API_PATH[kind]);
  // Ceux fournis avec l'application, en lecture seule (titres lus dans le catalogue des passages).
  const catalog = useApi<Catalog>("/evaluations/catalog");
  const provided = (
    catalog.data?.suites.find(
      (s) =>
        s.key === (kind === "conversations" ? "conversations" : "simulation"),
    )?.items ?? []
  ).filter((i) => !i.custom);
  const [editor, setEditor] = useState<{
    initial: ConsoleConversation | ConsolePersona;
    id: string | null;
    key: number;
  } | null>(null);
  const [removing, setRemoving] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = NAMES[kind];
  const title =
    kind === "conversations"
      ? "Conversations créées dans la console"
      : "Profils créés dans la console";

  const open = (
    initial: ConsoleConversation | ConsolePersona,
    id: string | null,
  ) => setEditor({ initial, id, key: Date.now() });
  const remove = async (item: { id: string; title: string }) => {
    setError(null);
    try {
      await api(`${API_PATH[kind]}/${item.id}`, { method: "DELETE" });
      toast.success(names.removed, { description: item.title });
      list.reload();
    } catch (err) {
      setError(failure("Suppression impossible", err));
    }
  };

  if (list.error)
    return (
      <ErrorState
        message={`Impossible de charger la liste : ${list.error.message}`}
        onRetry={list.reload}
      />
    );
  if (!list.data) return <Skeleton shape="rows" />;

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl type-body-sm text-muted">{INTROS[kind]}</p>
      <section aria-label={title} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-title-sm font-semibold text-foreground">
            {title} ({list.data.length})
          </h2>
          <Btn variant="secondary" onClick={() => open(EMPTY[kind], null)}>
            <Plus className="size-4" aria-hidden="true" />
            {kind === "conversations"
              ? "Nouvelle conversation"
              : "Nouveau profil"}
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
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="type-body font-semibold text-foreground">
                      {item.title}
                    </span>
                    <Tag tone="muted">
                      {kind === "conversations"
                        ? `${item.turns.length} message${item.turns.length > 1 ? "s" : ""}`
                        : `${item.max_turns} messages au plus`}
                    </Tag>
                  </div>
                  {kind === "conversations" ? (
                    <ol className="flex flex-col gap-1">
                      {item.turns.map((t, i) => (
                        <li
                          key={i}
                          className="flex flex-wrap items-center gap-1.5 type-body-sm text-foreground/85"
                        >
                          <span>
                            {i + 1}. « {t.says} »
                          </span>
                          {expectations({
                            ...EMPTY_CASE,
                            ...t,
                            message: t.says,
                          }).map((e) => (
                            <Tag key={e} tone="neutral">
                              {e}
                            </Tag>
                          ))}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="type-body-sm text-foreground/85">
                      {item.goal}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  <Btn
                    size="sm"
                    variant="secondary"
                    onClick={() => open(item, item.id)}
                    aria-label={`Modifier : ${item.title}`}
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                    Modifier
                  </Btn>
                  <Btn
                    size="sm"
                    variant="tertiary"
                    onClick={() =>
                      open(
                        {
                          ...item,
                          id: undefined,
                          title: `${item.title} (copie)`,
                        },
                        null,
                      )
                    }
                    aria-label={`Dupliquer : ${item.title}`}
                  >
                    <Copy className="size-4" aria-hidden="true" />
                    Dupliquer
                  </Btn>
                  <Btn
                    size="sm"
                    variant="tertiary"
                    onClick={() => setRemoving(item)}
                    aria-label={`Supprimer : ${item.title}`}
                  >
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
              icon={names.icon}
              title={
                kind === "conversations"
                  ? "Aucune conversation créée dans la console"
                  : "Aucun profil créé dans la console"
              }
              description={
                kind === "conversations"
                  ? "Écrivez un échange type, message après message, avec ce que l’agent doit faire à chaque étape."
                  : "Décrivez un prospect que vous rencontrez souvent : un second modèle le jouera."
              }
              action={
                <Btn onClick={() => open(EMPTY[kind], null)}>
                  {kind === "conversations"
                    ? "Créer une conversation"
                    : "Créer un profil"}
                </Btn>
              }
            />
          </Box>
        )}
        {editor && (
          <Editor
            key={editor.key}
            kind={kind}
            initial={editor.initial}
            editingId={editor.id}
            vocabulary={vocabulary}
            onClose={() => setEditor(null)}
            onSaved={() => {
              setEditor(null);
              list.reload();
            }}
          />
        )}
        {provided.length > 0 && (
          <Collapse
            title={`${kind === "conversations" ? "Conversations fournies" : "Profils fournis"} avec l’application (${provided.length}), en lecture seule`}
            className="rounded-lg border border-border px-4 py-3"
            triggerClassName="w-full type-body"
            headingLevel={2}
          >
            <p className="mt-2 type-body-sm text-muted">
              Écrits avec le code, ils se jouent aussi avec le faux modèle.
            </p>
            <Box as="ul" className="mt-3 gap-0 overflow-hidden p-0">
              {provided.map((i) => (
                <li
                  key={i.id}
                  className="flex flex-wrap items-center gap-2 border-t border-separator px-5 py-3 first:border-t-0"
                >
                  <span className="type-body text-foreground">{i.title}</span>
                  {i.turns && (
                    <Tag tone="muted">
                      {kind === "conversations"
                        ? `${i.turns} messages`
                        : `${i.turns} messages au plus`}
                    </Tag>
                  )}
                  {i.live_only && <Tag tone="muted">vrai modèle seulement</Tag>}
                </li>
              ))}
            </Box>
          </Collapse>
        )}
        <ConfirmDialog
          isOpen={removing !== null}
          onOpenChange={(isOpen) => !isOpen && setRemoving(null)}
          title={
            kind === "conversations"
              ? "Supprimer cette conversation ?"
              : "Supprimer ce profil ?"
          }
          description={`${kind === "conversations" ? "Elle ne sera plus proposée" : "Il ne sera plus proposé"} au lancement. Les passages déjà joués gardent leurs résultats.`}
          confirmLabel="Supprimer"
          cancelLabel="Garder"
          onConfirm={() => removing && void remove(removing)}
        />
      </section>
    </div>
  );
}

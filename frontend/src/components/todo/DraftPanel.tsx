"use client";

/** Brouillon de l'agent à relire : texte exact qui partira, modification, et décision (valider, régénérer, refuser). */

import { Check, Paperclip, Pencil, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useCurrentUser } from "@/lib/session";
import { Btn, ErrorText, Field, FilterChip, Notice, Tag, TextBox, TextInput, TextLink } from "@/components/ds/controls";
import { Eyebrow } from "@/components/ds/layout";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { api, ApiError, download } from "@/lib/api";
import { CHANNELS, label } from "@/lib/labels";
import { notifyWorkQueueChanged } from "@/lib/workQueue";
import { Box } from "@/components/ds/card";
import { Skeleton } from "@/components/ds/ui";
import { TypingDots } from "@/components/ds/motion";
import { useAgentActivity } from "@/components/agent/useAgentActivity";
import { currentStep } from "@/lib/agentActivity";
import { ShortcutTooltip } from "@/components/ds/shortcut";
import { PanelProps, TODO_KEYS, useReportDirty, itemName } from "@/components/todo/shared";
import { ariaKeyShortcut, type ShortcutKey } from "@/lib/shortcuts";
import { useIsMac } from "@/lib/useIsMac";
import { useShortcuts } from "@/lib/useShortcuts";

/** Longueur maximale d'une consigne (la même limite côté API). */
export const INSTRUCTION_MAX = 300;

/** Raccourcis de consigne : chacun s'ajoute au champ, ou s'en retire. Aucun ne lève une règle de l'agent. */
export const INSTRUCTION_SHORTCUTS = ["Plus court", "Plus chaleureux", "Parle du financement", "Sans question à la fin"];

/** Ajoute ou retire un raccourci de la consigne, séparé des autres par un point. */
export function toggleShortcut(instruction: string, shortcut: string): string {
  const parts = instruction
    .split(".")
    .map((p) => p.trim())
    .filter(Boolean);
  const next = parts.some((p) => p.toLowerCase() === shortcut.toLowerCase())
    ? parts.filter((p) => p.toLowerCase() !== shortcut.toLowerCase())
    : [...parts, shortcut];
  return next.length ? `${next.join(". ")}.` : "";
}

function hasShortcut(instruction: string, shortcut: string): boolean {
  return instruction.split(".").some((p) => p.trim().toLowerCase() === shortcut.toLowerCase());
}

export function DraftPanel({
  item,
  onDone,
  onDirtyChange,
  guard,
  conversationLink = true,
  shortcuts = false,
  fresh = false,
}: PanelProps & {
  /** Faux dans la conversation elle-même : le lien « Voir l'échange complet » y mènerait à la même page. */
  conversationLink?: boolean;
  /** Raccourcis de la file (« À traiter ») : ⌘/Ctrl Entrée valide, M ouvre la modification. */
  shortcuts?: boolean;
}) {
  const user = useCurrentUser();
  const draft = item.draft!;
  const [text, setText] = useState(draft.content);
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  /** Action en cours (approve, reject, regenerate) : indicateur dans son seul bouton (règle 9). */
  const [acting, setActing] = useState<string | null>(null);
  const regenerating = acting === "regenerate";
  const [error, setError] = useState<string | null>(null);
  const readOnly = user?.role === "VIEWER";
  const base = `/conversations/${item.conversation_id}/drafts/${draft.message_id}`;
  const changed = editing && text !== draft.content;
  useReportDirty(changed, onDirtyChange);
  const mac = useIsMac();
  const canApprove = !readOnly && !busy && !!text.trim();
  const approve = () => act("approve", { content: editing ? text : null });
  const approveLabel = editing ? "Valider la version modifiée" : "Valider la réponse";
  useShortcuts([
    { ...TODO_KEYS.approve, label: approveLabel, run: () => void approve(), disabled: !shortcuts || !canApprove },
    { ...TODO_KEYS.edit, label: "Modifier la réponse", run: () => setEditing(true), disabled: !shortcuts || readOnly || busy || editing },
  ]);
  const keys = (shortcut: ShortcutKey) => (shortcuts ? ariaKeyShortcut(shortcut, mac) : undefined);

  async function act(path: string, body?: unknown) {
    setBusy(true);
    setActing(path);
    setError(null);
    try {
      const run = await api<{ reply?: string | null; handoff_reason?: string | null } | null>(`${base}/${path}`, {
        method: "POST",
        body: body ?? {},
      });
      notifyWorkQueueChanged();
      const name = itemName(item);
      onDone(
        path === "approve"
          ? { title: "Réponse validée", description: `${name} : son état d’envoi est suivi dans « Traités ».`, treatedId: item.id }
          : path === "reject"
            ? { title: "Brouillon refusé", description: `${name} : aucun envoi n’a été demandé.`, treatedId: item.id }
            : run?.reply
              ? { title: "Nouvelle version prête", description: `${name} : relisez-la avant de valider.`, reopen: item.conversation_id }
              : { title: "L’agent a passé la main", description: `${name} : pas de nouvelle version, un conseiller doit répondre.` },
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Échec de l’opération");
    } finally {
      setBusy(false);
      setActing(null);
    }
  }

  return (
    <Box as="section" className="gap-0 overflow-hidden p-0" aria-label="Brouillon de l’agent">
      <header className="flex flex-wrap items-center gap-2 border-b border-separator px-5 py-3.5">
        <strong className="flex-1 type-body font-semibold text-foreground">
          Réponse proposée — {label(CHANNELS, item.channel)}
          {draft.subject ? ` · objet : ${draft.subject}` : ""}
        </strong>
        {fresh && <Tag tone="agent">Nouvelle version</Tag>}
        <Tag tone="warning">À relire avant validation</Tag>
      </header>
      {regenerating && <Regenerating conversationId={item.conversation_id} />}
      {/* Pendant la réécriture, l'ancien texte laisse place à des lignes d'attente (contraste préservé, règle 9). */}
      {regenerating && (
        <div className="px-5 py-4">
          <Skeleton />
        </div>
      )}
      <div className={`flex flex-col gap-3 px-5 py-4 ${fresh ? "flash-new" : ""}`} hidden={regenerating}>
        {editing ? (
          <TextBox
            // Le texte à modifier reçoit le focus (au clic comme avec M).
            autoFocus
            aria-label="Texte du brouillon"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-40"
          />
        ) : (
          <div className="type-body leading-6 whitespace-pre-wrap text-foreground">{text}</div>
        )}
        {(draft.attachments ?? []).length > 0 && (
          <ul className="flex flex-col gap-1.5" aria-label="Pièces jointes">
            {(draft.attachments ?? []).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-secondary px-4 py-2.5">
                <Paperclip className="size-4 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1 type-body text-foreground">
                  Pièce jointe : <strong className="font-medium">{a.label}</strong>
                  {a.filename ? <span className="text-muted"> ({a.filename})</span> : null}
                </span>
                {a.campaign_id != null && (
                  <Btn
                    size="sm"
                    variant="tertiary"
                    onClick={() =>
                      void download(`/campaigns/${a.campaign_id}/files/${a.id}`, a.filename ?? a.label).catch((err) =>
                        setError(err instanceof ApiError ? err.message : "Document introuvable"),
                      )
                    }
                  >
                    Relire le document
                  </Btn>
                )}
              </li>
            ))}
          </ul>
        )}
        {draft.footer && (
          <div className="flex flex-col gap-1 rounded-lg bg-surface-secondary px-4 py-3">
            <Eyebrow>Pied de message — ajouté automatiquement, non modifiable</Eyebrow>
            <p className="type-body-sm whitespace-pre-wrap text-muted">{draft.footer}</p>
          </div>
        )}
        {draft.instruction && (
          <p className="type-caption text-muted">
            Version rédigée avec la consigne : « {draft.instruction} »
          </p>
        )}
        <p className="type-caption text-muted">
          C’est le texte exact qui partira
          {draft.footer ? ", pied de message compris" : ""}.
        </p>
        {error && <ErrorText>{error}</ErrorText>}
      </div>
      {readOnly ? (
        <div className="border-t border-separator px-5 py-4">
          <Notice tone="info">Votre accès observateur permet de consulter les brouillons.</Notice>
        </div>
      ) : (
        // Actions sous le texte, sans effet collant : rien ne cache ce qui partira. Mobile : Valider sur toute la
        // largeur, les autres actions en dessous.
        <div className="flex flex-wrap items-center gap-2 border-t border-separator px-5 py-4" aria-label="Décision" role="group">
          <ShortcutTooltip label={approveLabel} shortcut={TODO_KEYS.approve} disabled={!shortcuts}>
            <Btn
              variant="primary"
              className="max-sm:basis-full"
              disabled={!canApprove}
              keyShortcuts={keys(TODO_KEYS.approve)}
              onClick={() => void approve()}
              pending={acting === "approve"}
            >
              {acting !== "approve" && <Check className="size-4" aria-hidden="true" />}
              {approveLabel}
            </Btn>
          </ShortcutTooltip>
          <ShortcutTooltip label="Modifier la réponse" shortcut={TODO_KEYS.edit} disabled={!shortcuts || editing}>
            <Btn
              variant="secondary"
              className="max-sm:flex-1"
              disabled={busy}
              keyShortcuts={editing ? undefined : keys(TODO_KEYS.edit)}
              onClick={() =>
                editing
                  ? guard(() => {
                      setText(draft.content);
                      setEditing(false);
                    })
                  : setEditing(true)
              }
            >
              <Pencil className="size-4" aria-hidden="true" />
              {editing ? "Annuler la modification" : "Modifier"}
            </Btn>
          </ShortcutTooltip>
          <Btn
            variant="secondary"
            className="max-sm:flex-1"
            disabled={busy}
            pending={regenerating}
            onClick={() => {
              setInstruction("");
              setConfirmRegenerate(true);
            }}
          >
            {!regenerating && <RefreshCw className="size-4" aria-hidden="true" />}
            {regenerating ? "Réécriture…" : "Régénérer"}
          </Btn>
          <Btn
            variant="danger-soft"
            className="max-sm:basis-full"
            disabled={busy}
            onClick={() => {
              setReason("");
              setRejecting(true);
            }}
          >
            Refuser le brouillon
          </Btn>
          {conversationLink && (
            <TextLink href={`/conversations?id=${item.conversation_id}`} className="ms-auto px-1 type-body max-sm:ms-0 max-sm:basis-full">
              Voir l’échange complet →
            </TextLink>
          )}
        </div>
      )}
      <p className="border-t border-separator px-5 py-3 type-caption leading-4.5 text-muted">
        Valider approuve le message : il part ensuite par le canal du prospect
        dès que l’envoi est activé (voir Intégrations) et que l’agent n’est pas
        en arrêt d’urgence. Son état reste lisible dans « Traités ».
      </p>
      <ConfirmDialog
        isOpen={confirmRegenerate}
        onOpenChange={setConfirmRegenerate}
        status={changed ? "warning" : "accent"}
        title="Régénérer la réponse ?"
        description={
          changed
            ? "Votre version modifiée sera perdue : l’agent propose une nouvelle réponse à la place."
            : "L’agent rédige une nouvelle version à la place de celle-ci."
        }
        cancelLabel={changed ? "Garder ma version" : "Annuler"}
        confirmLabel="Régénérer"
        confirmDisabled={instruction.length > INSTRUCTION_MAX}
        onConfirm={() => void act("regenerate", instruction.trim() ? { instruction: instruction.trim() } : {})}
      >
        <div className="flex flex-col gap-2 pt-3">
          <Field
            label="Consigne pour l’agent (facultative)"
            hint={`${instruction.length} / ${INSTRUCTION_MAX} caractères. Elle oriente le ton, la longueur ou le sujet ; l’agent n’écrit toujours que ce que la base de connaissances confirme.`}
          >
            <TextBox
              autoFocus
              rows={2}
              maxLength={INSTRUCTION_MAX}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="Ex. plus court, parlez des certifications"
            />
          </Field>
          <div role="group" aria-label="Consignes rapides" className="flex flex-wrap gap-1.5">
            {INSTRUCTION_SHORTCUTS.map((shortcut) => (
              <FilterChip
                key={shortcut}
                className="rounded-lg"
                pressed={hasShortcut(instruction, shortcut)}
                isDisabled={!hasShortcut(instruction, shortcut) && toggleShortcut(instruction, shortcut).length > INSTRUCTION_MAX}
                onClick={() => setInstruction((current) => toggleShortcut(current, shortcut))}
              >
                {shortcut}
              </FilterChip>
            ))}
          </div>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={rejecting}
        onOpenChange={setRejecting}
        title="Refuser le brouillon ?"
        description="Le message ne sera pas envoyé. Le motif est gardé dans la trace de la décision."
        cancelLabel="Annuler"
        confirmLabel="Refuser le brouillon"
        confirmDisabled={reason.trim().length < 3}
        onConfirm={() => void act("reject", { reason: reason.trim() })}
      >
        <Field label="Motif du refus" hint="3 caractères minimum." className="pt-3">
          <TextInput
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ex. ton trop familier"
          />
        </Field>
      </ConfirmDialog>
    </Box>
  );
}

/**
 * Pendant une régénération (règle 9) : le brouillon s'estompe et l'agent dit ce qu'il fait, avec son étape en direct
 * (journal de la conversation, relu toutes les 2 s). Annoncé poliment aux lecteurs d'écran.
 */
function Regenerating({ conversationId }: { conversationId: string }) {
  const activity = useAgentActivity(conversationId);
  const step = activity.data ? currentStep(activity.data) : null;
  return (
    <div className="flex items-center gap-3 border-b border-separator bg-agent-soft px-5 py-3 text-agent-soft-foreground" role="status">
      <TypingDots />
      <span className="type-body-sm font-medium">
        L’agent réécrit la réponse{step ? ` · ${step.label.toLowerCase()}` : "…"}
      </span>
    </div>
  );
}

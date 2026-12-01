"use client";

import { Button, Popover } from "@heroui/react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { TextLink } from "@/components/ds/controls";
import { TypingDots } from "@/components/ds/motion";
import { useCurrentActivity } from "@/components/agent/useAgentActivity";
import { activityTag, activityTitle, currentStep, isWorking, shortDuration } from "@/lib/agentActivity";
import { fullName } from "@/lib/labels";
import type { AgentActivityItem } from "@/lib/types";
import { useCurrentUser } from "@/lib/session";
import { notifyWorkQueueChanged } from "@/lib/workQueue";
import { BackgroundTasks, backgroundLabel, useBackground } from "./BackgroundTasks";

/** Temps pendant lequel un traitement terminé reste annoncé dans la bulle. */
export const FINISHED_VISIBLE_MS = 8000;

type Finished = { conversationId: string; name: string; at: number };

const nameOf = (a: AgentActivityItem) =>
  a.prospect
    ? fullName({ first_name: a.prospect.first_name ?? null, last_name: a.prospect.last_name ?? null, email: a.prospect.email ?? null })
    : `Prospect ${a.prospect_id}`;
const conversationHref = (id: string) => `/conversations?id=${encodeURIComponent(id)}`;

/**
 * Bulle de l'agent (D-55) : en bas à gauche de l'écran, sur toutes les pages, seulement quand l'agent agit.
 * Fermée, elle dit ce qu'il fait (« L’agent rédige… », trois points animés), puis « Terminé » quelques secondes ;
 * ouverte, elle liste chaque conversation traitée avec son étape et un lien. Les messages de confirmation restent en
 * bas à droite. Libellés fixes et nombres seulement (règle 38) : jamais le texte du modèle.
 *
 * Une conversation qui sort de la liste a fini son traitement : la file « À traiter » est relue tout de suite.
 */
export function AgentBubble({ enabled = true, navWidth = 0 }: { enabled?: boolean; navWidth?: number }) {
  const current = useCurrentActivity(enabled);
  // Tâches de fond (D-56) : envoi, relances, échec de la boîte email.
  const background = useBackground(enabled);
  const backgroundShown = backgroundLabel(background);
  const isAdmin = useCurrentUser()?.role === "ADMIN";
  const items = current.data ?? [];
  const working = items.filter(isWorking);
  const ids = working
    .map((a) => a.conversation_id)
    .sort()
    .join(",");

  const [finished, setFinished] = useState<Finished[]>([]);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const previous = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (current.data === null) return;
    const names = new Map(working.map((a) => [a.conversation_id, nameOf(a)]));
    const before = previous.current;
    previous.current = names;
    if (!before) return;
    const done = [...before.entries()].filter(([id]) => !names.has(id));
    if (done.length === 0) return;
    notifyWorkQueueChanged();
    const at = Date.now();
    setFinished((list) => [
      ...done.map(([conversationId, name]) => ({ conversationId, name, at })),
      ...list.filter((f) => !done.some(([id]) => id === f.conversationId)),
    ]);
    // `working` est recalculé à chaque rendu ; `ids` suffit à dire que la liste a changé.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, current.data]);

  // Horloge : durées qui avancent et effacement des traitements terminés, seulement tant que la bulle est visible.
  const visible = enabled && (working.length > 0 || finished.length > 0 || backgroundShown !== null);
  useEffect(() => {
    if (!visible) return;
    const timer = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      setFinished((list) => (list.some((f) => t - f.at > FINISHED_VISIBLE_MS) ? list.filter((f) => t - f.at <= FINISHED_VISIBLE_MS) : list));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [visible]);

  if (!visible) return null;
  const count = working.length;
  // Ordre : l'agent au travail, puis un envoi ou des relances en cours, puis un traitement terminé, puis un échec.
  const busyBackground = backgroundShown && !backgroundShown.warning ? backgroundShown : null;
  const mode: "agent" | "background" | "finished" | "failure" =
    count > 0 ? "agent" : busyBackground ? "background" : finished.length > 0 ? "finished" : "failure";
  const warning = (mode === "agent" && working.some((a) => a.state === "retrying")) || mode === "failure";
  const label =
    mode === "agent"
      ? count === 1
        ? activityTag(working[0])
        : `L’agent travaille · ${count}`
      : mode === "background"
        ? busyBackground!.text
        : mode === "finished"
          ? finished.length > 1
            ? `${finished.length} traitements terminés`
            : `Terminé · ${finished[0].name}`
          : (backgroundShown?.text ?? "");

  return (
    <div
      className="fixed bottom-4 left-4 z-40 lg:left-[var(--bubble-left)] print:hidden"
      style={{ "--bubble-left": `${navWidth + 16}px` } as CSSProperties}
    >
      <Popover isOpen={open} onOpenChange={setOpen}>
        <Button
          variant="secondary"
          className={`h-10 gap-2 rounded-full border border-border bg-surface px-4 shadow-overlay ${warning ? "text-warning-soft-foreground" : "text-agent-soft-foreground"}`}
          aria-label={`${label} · activité de l’agent`}
        >
          {warning ? (
            <CircleAlert className="size-4" aria-hidden="true" />
          ) : mode === "finished" ? (
            <CircleCheck className="pop-in size-4 text-success" aria-hidden="true" />
          ) : (
            <TypingDots />
          )}
          <span className="max-w-[220px] truncate type-body-sm font-medium">{label}</span>
        </Button>
        <Popover.Content placement="top start" offset={8} className="w-[320px] max-w-[calc(100vw-2rem)]">
          <Popover.Dialog aria-label="Activité de l’agent" className="flex flex-col gap-1 p-3">
            <p className="px-1 pb-1 type-caption font-medium text-muted">
              {count > 0
                ? `L’agent travaille sur ${count} conversation${count > 1 ? "s" : ""}`
                : finished.length > 0
                  ? "Traitements terminés"
                  : "Aucune conversation en cours"}
            </p>
            <ul className="flex flex-col divide-y divide-separator">
              {working.map((a) => {
                const step = currentStep(a);
                return (
                  <li key={a.conversation_id} className="flex flex-col gap-0.5 px-1 py-2">
                    <TextLink href={conversationHref(a.conversation_id)} className="type-body-sm font-semibold" onPress={() => setOpen(false)}>
                      {nameOf(a)}
                    </TextLink>
                    <span className="flex items-center gap-2 type-caption text-muted">
                      <TypingDots className="text-agent" />
                      <span className="min-w-0 flex-1">{step ? step.label : activityTitle(a, now)}</span>
                      {a.state === "running" && a.started_at && (
                        <span className="shrink-0 tabular-nums">{shortDuration(now - new Date(a.started_at).getTime())}</span>
                      )}
                    </span>
                  </li>
                );
              })}
              {finished.map((f) => (
                <li key={f.conversationId} className="flex items-center gap-2 px-1 py-2">
                  <CircleCheck className="pop-in size-4 shrink-0 text-success" aria-hidden="true" />
                  <span className="min-w-0 flex-1 type-body-sm text-foreground">{f.name} · terminé</span>
                  <TextLink href={conversationHref(f.conversationId)} className="type-caption" onPress={() => setOpen(false)}>
                    Ouvrir
                  </TextLink>
                </li>
              ))}
            </ul>
            {background && <BackgroundTasks data={background} now={now} isAdmin={isAdmin} />}
            <TextLink href="/agent" className="px-1 pt-1 type-caption" onPress={() => setOpen(false)}>
              Tout voir sur la page Agent
            </TextLink>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
      {/* Annonce polie des fins de traitement, sans répéter l'étape en cours à chaque relecture. */}
      <span className="sr-only" role="status">
        {finished.length > 0 ? `Traitement de l’agent terminé : ${finished.map((f) => f.name).join(", ")}` : ""}
      </span>
    </div>
  );
}

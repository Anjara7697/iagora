"use client";

/** Détail d'une décision prise dans les 24 dernières heures : trace, état d'envoi et nouvelle tentative. */

import { toast } from "@heroui/react";
import { CircleCheck, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePolling } from "@/components/agent/useAgentActivity";
import { TypingDots } from "@/components/ds/motion";
import { useCurrentUser } from "@/lib/session";
import { Btn, ErrorText, LinkButton, Tag } from "@/components/ds/controls";
import { Eyebrow } from "@/components/ds/layout";
import { DemoBadge } from "@/components/ds/ui";
import { api, ApiError } from "@/lib/api";
import { CHANNELS, formatDate, fullName, label, EXECUTION } from "@/lib/labels";
import type { TreatedItem } from "@/lib/types";
import { Box } from "@/components/ds/card";
import { revealed, EXECUTION_HELP, EXECUTION_TONE, DetailHead } from "@/components/todo/shared";

const SENDING_POLL_MS = 3000;
const IDLE_MS = 60_000;
const NOOP = () => {};

export function TreatedDetail({
  item,
  onChanged,
  refreshing,
}: {
  item: TreatedItem;
  onChanged: () => void;
  refreshing: boolean;
}) {
  const user = useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messageId = item.id.split(":")[2];
  const name = item.prospect
    ? fullName(item.prospect) || item.prospect.email || "Prospect"
    : "Prospect";
  // Envoi en attente : l'état se relit tout seul toutes les 3 s jusqu'à « Envoyée » ou un échec (règle 38).
  const inFlight = item.decision === "approved" && (item.execution === "approved" || item.execution === "sending");
  usePolling(inFlight ? onChanged : NOOP, inFlight ? SENDING_POLL_MS : IDLE_MS);
  // Passage à « Envoyée » sous les yeux du conseiller : coche et surlignage bref (règle 9).
  const previous = useRef(item.execution);
  const [justSent, setJustSent] = useState(false);
  useEffect(() => {
    if (previous.current !== item.execution && item.execution === "sent") setJustSent(true);
    previous.current = item.execution;
  }, [item.execution]);
  const canRetry =
    item.decision === "approved" &&
    (item.execution === "failed" || item.execution === "blocked") &&
    user?.role !== "VIEWER";

  async function retry() {
    setBusy(true);
    setError(null);
    try {
      await api(
        `/conversations/${item.conversation_id}/messages/${messageId}/retry-delivery`,
        {
          method: "POST",
        },
      );
      toast.success("Nouvelle tentative demandée", {
        description: `${name} : l’état d’envoi se met à jour ici.`,
      });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Échec");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-[980px] min-w-0 flex-1 flex-col gap-4" aria-label={`Traité : ${name}`}>
      <DetailHead
        name={name}
        chips={
          <>
            <DemoBadge email={item.prospect?.email} />
            <Tag tone={item.decision === "approved" ? "success" : "neutral"}>
              {item.decision === "approved" ? "Validé" : "Refusé"}
              {item.edited ? " (modifié)" : ""}
            </Tag>
            <span className="type-caption text-muted">{formatDate(item.decided_at)}</span>
          </>
        }
        action={
          <LinkButton variant="outline" size="sm" href={`/conversations?id=${item.conversation_id}`}>
            Ouvrir la conversation
          </LinkButton>
        }
      />
      <Box as="section" aria-label="État d’envoi" {...revealed(1, `gap-3 p-5 ${justSent ? "flash-new" : ""}`)}>
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex flex-1 flex-col gap-1">
            <Eyebrow>État d’envoi</Eyebrow>
            <h3 className="flex items-center gap-2 type-title-sm font-semibold text-foreground" aria-live="polite">
              {item.execution === "sent" ? (
                <CircleCheck className="pop-in size-5 text-success" aria-hidden="true" />
              ) : inFlight ? (
                <TypingDots className="text-accent" />
              ) : (
                <span
                  className={`size-2 rounded-full ${
                    EXECUTION_TONE[item.execution] === "success"
                      ? "bg-success"
                      : EXECUTION_TONE[item.execution] === "danger"
                        ? "bg-danger"
                        : EXECUTION_TONE[item.execution] === "accent"
                          ? "bg-accent"
                          : "bg-muted"
                  }`}
                  aria-hidden="true"
                />
              )}
              {label(EXECUTION, item.execution)}
            </h3>
          </div>
          <Btn size="sm" disabled={busy || refreshing} onClick={onChanged}>
            <RefreshCw className="size-4" aria-hidden="true" />
            {refreshing ? "Actualisation…" : "Actualiser l’état"}
          </Btn>
        </div>
        <p className="type-body text-foreground">{EXECUTION_HELP[item.execution]}</p>
        {item.reason && <p className="type-body text-foreground">Motif du refus : {item.reason}</p>}
        {item.execution_detail && (
          <p className="rounded-lg bg-surface-secondary px-3 py-2 type-caption text-muted">{item.execution_detail}</p>
        )}
        {canRetry && (
          <div>
            <Btn variant="primary" disabled={busy || refreshing} onClick={retry}>
              {busy ? "Nouvelle tentative…" : "Réessayer l’envoi"}
            </Btn>
          </div>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </Box>
      <Box as="section" aria-label="Message traité" {...revealed(2, "gap-0 overflow-hidden p-0")}>
        <header className="border-b border-separator px-5 py-3.5">
          <strong className="type-body font-semibold text-foreground">Message — {label(CHANNELS, item.channel)}</strong>
        </header>
        <div className="px-5 py-4 type-body leading-6 whitespace-pre-wrap text-foreground">{item.content}</div>
      </Box>
    </section>
  );
}

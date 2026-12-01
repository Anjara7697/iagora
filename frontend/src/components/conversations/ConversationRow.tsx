"use client";

/** Ligne de la liste des conversations : prospect, canal, transfert ou clôture, dernier message. */

import { Avatar } from "@heroui/react";
import { Tag, RowButton } from "@/components/ds/controls";
import { DemoBadge } from "@/components/ds/ui";
import { CHANNELS, HANDOFF_REASONS, initials, label, relativeTime } from "@/lib/labels";
import { activityTag } from "@/lib/agentActivity";
import type { AgentActivityItem, ConversationSummary } from "@/lib/types";
import { rowName } from "@/components/conversations/shared";

export function ConversationRow({
  c,
  selected,
  onSelect,
  activity,
  fresh = false,
}: {
  c: ConversationSummary;
  /** Arrivée ou mise à jour depuis la lecture précédente : surlignée une fois (règle 9). */
  fresh?: boolean;
  selected: boolean;
  onSelect: () => void;
  /** L'agent travaille ou attend pour cette conversation (journal en direct). */
  activity?: AgentActivityItem;
}) {
  const name = rowName(c);
  return (
    <li className={fresh ? "flash-new rounded-lg" : undefined}>
      <RowButton selected={selected} onClick={onSelect}>
        <Avatar size="sm" variant="soft" color="accent" aria-hidden="true">
          <Avatar.Fallback>{initials(name)}</Avatar.Fallback>
        </Avatar>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2">
            <strong className="min-w-0 truncate type-body font-semibold text-foreground">{name}</strong>
            <DemoBadge email={c.prospect?.email} />
            <span className="ms-auto shrink-0 type-caption text-muted">{relativeTime(c.last_message_at)}</span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            <Tag>{label(CHANNELS, c.channel)}</Tag>
            {activity && (
              <Tag tone={activity.state === "retrying" || activity.state === "stalled" ? "warning" : "agent"}>
                {activityTag(activity)}
              </Tag>
            )}
            {c.status === "handed_off" && (
              <Tag tone="warning">
                {c.handoff
                  ? label(HANDOFF_REASONS, c.handoff.reason)
                  : "Transfert"}
              </Tag>
            )}
            {c.status === "closed" && <Tag tone="muted">Clôturée</Tag>}
          </span>
          <span className="line-clamp-2 type-body-sm text-foreground/80">
            {c.last_message_preview
              ? `« ${c.last_message_preview} »`
              : "Aucun message."}
          </span>
        </span>
      </RowButton>
    </li>
  );
}

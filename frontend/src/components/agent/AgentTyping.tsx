"use client";

/**
 * « L'agent écrit… » dans un fil (règle 9) : bulle de l'agent avec les trois points, et son étape en direct (journal
 * de la conversation, relu toutes les 2 s). Montrée pendant que l'agent rédige sa réponse, puis remplacée par le
 * message ou le brouillon. Annoncée poliment ; jamais le texte du modèle (règle 38).
 */

import { TypingDots } from "@/components/ds/motion";
import { useAgentActivity } from "@/components/agent/useAgentActivity";
import { currentStep } from "@/lib/agentActivity";

export function AgentTyping({ conversationId }: { conversationId: string }) {
  const activity = useAgentActivity(conversationId);
  const step = activity.data ? currentStep(activity.data) : null;
  return (
    <div className="flex justify-end" role="status">
      <div className="flex max-w-[85%] items-center gap-3 rounded-lg bg-agent-soft px-4 py-3 text-agent-soft-foreground">
        <TypingDots />
        <span className="type-body-sm font-medium">L’agent écrit{step ? ` · ${step.label.toLowerCase()}` : "…"}</span>
      </div>
    </div>
  );
}

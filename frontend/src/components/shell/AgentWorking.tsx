"use client";

import { useEffect, useRef } from "react";
import { LinkButton } from "@/components/ds/controls";
import { useCurrentActivity } from "@/components/agent/useAgentActivity";
import { isWorking } from "@/lib/agentActivity";
import { notifyWorkQueueChanged } from "@/lib/workQueue";

/**
 * Barre du haut : « L’agent travaille sur N conversations », sur tous les écrans, avec un lien vers la page Agent
 * (« En cours maintenant »). Rien ne s'affiche quand l'agent ne traite rien.
 *
 * Quand une conversation sort de la liste, son traitement est fini : le compteur « à traiter » et les listes de la
 * file sont relus tout de suite (un brouillon vient peut-être d'arriver), sans attendre leur prochaine relecture.
 */
export function AgentWorking({ enabled = true }: { enabled?: boolean }) {
  const current = useCurrentActivity(enabled);
  const working = (current.data ?? []).filter(isWorking);
  const ids = working
    .map((a) => a.conversation_id)
    .sort()
    .join(",");

  const previous = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (current.data === null) return;
    const now = new Set(ids ? ids.split(",") : []);
    const before = previous.current;
    previous.current = now;
    if (before && [...before].some((id) => !now.has(id))) notifyWorkQueueChanged();
  }, [ids, current.data]);

  if (!enabled || working.length === 0) return null;
  const count = working.length;
  return (
    <LinkButton href="/agent" variant="tertiary" className="h-9 shrink-0 gap-2 px-3">
      <span className="relative inline-flex size-2 shrink-0" aria-hidden="true">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-agent opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-agent" />
      </span>
      {/* Nom accessible = texte visible (WCAG 2.5.3) ; sur mobile, la phrase complète reste lue sans être affichée. */}
      <span>
        L’agent<span className="max-sm:sr-only"> travaille sur</span> {count}
        <span className="max-sm:sr-only"> conversation{count > 1 ? "s" : ""}</span>
      </span>
    </LinkButton>
  );
}

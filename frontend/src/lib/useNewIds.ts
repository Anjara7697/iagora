"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Éléments apparus dans une liste depuis sa lecture précédente (règle 9 : surlignage bref du nouveau). Rien au premier
 * chargement ni quand la liste change de filtre ou de page (`scope`) : seul ce qui arrive sous les yeux est signalé.
 */
export function useNewIds(ids: string[] | null, scope: string): ReadonlySet<string> {
  const seen = useRef<{ scope: string; ids: Set<string> } | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const key = ids?.join("\u0001") ?? null;
  useEffect(() => {
    if (key === null) return;
    const now = new Set(key ? key.split("\u0001") : []);
    const before = seen.current;
    seen.current = { scope, ids: now };
    if (!before || before.scope !== scope) {
      setFresh(new Set());
      return;
    }
    const added = [...now].filter((id) => !before.ids.has(id));
    if (added.length) setFresh(new Set(added));
  }, [key, scope]);
  return fresh;
}

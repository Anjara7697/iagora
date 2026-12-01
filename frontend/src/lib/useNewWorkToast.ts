"use client";

import { toast } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

const things = (n: number) => (n > 1 ? `${n} nouveaux éléments` : "Un nouvel élément");

/**
 * Prévient le conseiller, quel que soit l'écran, quand la file « À traiter » grandit : brouillon de l'agent prêt,
 * transfert ou incident. Rien au premier chargement (ce qui attendait déjà est dans le compteur), rien quand le
 * nombre baisse (une décision vient d'être prise).
 */
export function useNewWorkToast(waiting: number | null) {
  const router = useRouter();
  const previous = useRef<number | null>(null);
  useEffect(() => {
    if (waiting === null) return;
    const before = previous.current;
    previous.current = waiting;
    if (before === null || waiting <= before) return;
    toast(`${things(waiting - before)} à traiter`, {
      description: "Un brouillon de l’agent, un transfert ou un incident attend votre décision.",
      actionProps: { children: "Ouvrir À traiter", onPress: () => router.push("/todo") },
      timeout: 8000,
    });
  }, [waiting, router]);
}

"use client";

/**
 * Fichier des cas de test (D-68) : tout ce qui s'écrit dans « Cas de test » (cas un par un, conversations, profils,
 * questions sur la base) s'exporte en un fichier JSON et s'importe d'un fichier, pour passer d'une campagne à une autre
 * ou garder une copie hors de la console. Un élément déjà présent à l'identique est sauté.
 */

import { toast } from "@heroui/react";
import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Btn, ErrorText } from "@/components/ds/controls";
import { api, failure } from "@/lib/api";

type Counts = Record<string, { added: number; skipped: number }>;
const KINDS: Record<string, string> = {
  cases: "cas un par un",
  conversations: "conversations",
  personas: "profils",
  kb: "questions sur la base",
};

export default function ConsoleFile({ onImported }: { onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"import" | "export" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const exportFile = async () => {
    setBusy("export");
    setError(null);
    try {
      const pack = await api<Record<string, unknown>>("/evaluations/console/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `cas-de-test-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(failure("Export impossible", err));
    } finally {
      setBusy(null);
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy("import");
    setError(null);
    try {
      let pack: unknown;
      try {
        pack = JSON.parse(await file.text());
      } catch {
        throw new Error("Le fichier n’est pas un JSON valide.");
      }
      const counts = await api<Counts>("/evaluations/console/import", { method: "POST", body: pack });
      const added = Object.entries(counts).filter(([, c]) => c.added > 0);
      const skipped = Object.values(counts).reduce((n, c) => n + c.skipped, 0);
      toast.success("Fichier importé", {
        description:
          (added.length ? added.map(([k, c]) => `${c.added} ${KINDS[k] ?? k}`).join(", ") : "Rien de nouveau") +
          (skipped ? ` ; ${skipped} déjà présent${skipped > 1 ? "s" : ""}` : ""),
      });
      onImported();
    } catch (err) {
      setError(failure("Import impossible", err));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          aria-label="Fichier de cas de test à importer"
          tabIndex={-1}
          className="sr-only"
          onChange={(e) => void importFile(e.target.files?.[0])}
        />
        <Btn variant="secondary" size="sm" pending={busy === "import"} onClick={() => input.current?.click()}>
          <Upload className="size-4" aria-hidden="true" />
          Importer un fichier
        </Btn>
        <Btn variant="tertiary" size="sm" pending={busy === "export"} onClick={() => void exportFile()}>
          <Download className="size-4" aria-hidden="true" />
          Exporter
        </Btn>
        <span className="type-body-sm text-muted">
          Un fichier JSON pour les quatre sortes : à garder hors Git, avec les documents de la campagne.
        </span>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

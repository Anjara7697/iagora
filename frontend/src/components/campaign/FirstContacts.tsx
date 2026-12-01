"use client";

/**
 * Premiers contacts d'une campagne (décision D-29) : combien de personnes l'agent peut aborder, pourquoi les
 * autres non, et l'action qui prépare leurs premiers messages. En mode assisté, chaque message devient un
 * brouillon « Premier contact » dans « À traiter » : rien ne part sans relecture. Affiché dans l'onglet Prospects
 * de la campagne et à la fin d'un import.
 */

import { ProgressBar, Skeleton, toast } from "@heroui/react";
import { CircleCheck, Send, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useCurrentUser } from "@/lib/session";
import { Box } from "@/components/ds/card";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { Btn, LinkButton, Notice, TextLink } from "@/components/ds/controls";
import { TypingDots } from "@/components/ds/motion";
import { usePolling } from "@/components/agent/useAgentActivity";
import { notifyWorkQueueChanged } from "@/lib/workQueue";
import { ErrorState } from "@/components/ds/layout";
import { api, failure, qs } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import type { AgentMode, Campaign, CampaignAgentModes, FirstContacts as Plan } from "@/lib/types";

const NOOP = () => {};
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;
const contacts = (n: number) => (n > 1 ? `${n} premiers contacts` : `${n} premier contact`);

export function FirstContacts({ campaign, showImport = true }: { campaign: Campaign; showImport?: boolean }) {
  const router = useRouter();
  const user = useCurrentUser();
  const plan = useApi<Plan>(`/campaigns/${campaign.id}/first-contacts`);
  const modes = useApi<CampaignAgentModes>(`/campaigns/${campaign.id}/agent-modes`);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Lot lancé depuis cet écran : sa taille, pour « 12 / 40 préparés » (règle 9). */
  const [batch, setBatch] = useState<number | null>(null);
  const canWrite = user?.role === "ADMIN" || user?.role === "ADVISOR";
  const importSource = campaign.sources.find((s) => s.type === "import") ?? campaign.sources[0];
  const p = plan.data;
  const n = p?.eligible ?? 0;
  // Mode appliqué aux premiers contacts de cette campagne (D-51), arrêt d'urgence compris.
  const firstContactMode = modes.data?.effective.first_contact as AgentMode | undefined;
  const auto = firstContactMode === "auto";
  const stopped = firstContactMode === "manual";

  async function prepare() {
    setBusy(true);
    try {
      const result = await api<Plan>(`/campaigns/${campaign.id}/first-contacts`, { method: "POST" });
      toast.success(`${contacts(result.queued)} en préparation`, {
        description: auto
          ? "Mode automatique : ils partiront sans relecture, dans la fenêtre d’envoi."
          : "L’agent les rédige en arrière-plan ; ils arrivent dans « À traiter » pour relecture.",
        actionProps: auto
          ? undefined
          : { children: "Ouvrir À traiter", onPress: () => router.push("/todo?kind=first_contact") },
      });
      setBatch(result.queued);
      plan.reload();
    } catch (e) {
      toast.danger(failure("Préparation des premiers contacts impossible", e));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  // Préparation en cours : relue toutes les 3 s jusqu'à la fin ; la file « À traiter » suit (règle 38).
  const preparing = p?.in_progress ?? 0;
  usePolling(preparing > 0 ? plan.reload : NOOP, preparing > 0 ? 3000 : 60_000);
  const wasPreparing = useRef(false);
  useEffect(() => {
    if (wasPreparing.current && preparing === 0) notifyWorkQueueChanged();
    wasPreparing.current = preparing > 0;
  }, [preparing]);
  const total = Math.max(batch ?? 0, preparing);
  const done = total - preparing;
  const finished = batch !== null && preparing === 0 && batch > 0;

  const excluded = p
    ? [
        p.without_consent &&
          `${plural(p.without_consent, "personne")} sans consentement (l’agent ne ${p.without_consent > 1 ? "leur" : "lui"} écrit pas)`,
        p.without_email && `${p.without_email} sans adresse email`,
        p.already_contacted && `${p.already_contacted} déjà en échange`,

        p.opted_out && `${p.opted_out} désinscrit${p.opted_out > 1 ? "s" : ""}`,
      ].filter(Boolean)
    : [];

  return (
    <Box as="section" aria-label="Premiers contacts" className="gap-3 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="type-body font-semibold text-foreground">Premiers contacts</h3>
          {!p && !plan.error ? (
            <Skeleton className="h-4 w-64 rounded-lg" />
          ) : (
            p && (
              <p className="type-body-sm text-muted" role="status">
                {n
                  ? `${plural(n, "personne")} de la campagne peu${n > 1 ? "vent" : "t"} recevoir un premier message de l’agent.`
                  : "Personne à aborder pour l’instant."}
              </p>
            )
          )}
          {excluded.length > 0 && <p className="type-caption text-muted">{excluded.join(" · ")}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {showImport && canWrite && (
            <LinkButton
              variant="outline"
              href={`/prospects/import${qs({ campaign: campaign.id, source: importSource?.id })}`}
            >
              <Upload className="size-4" aria-hidden="true" />
              Importer une liste
            </LinkButton>
          )}
          {canWrite && n > 0 && p?.campaign_active && !stopped && (
            <Btn variant="primary" pending={busy} onClick={() => setConfirming(true)}>
              <Send className="size-4" aria-hidden="true" />
              Préparer {n > 1 ? `les ${n} premiers contacts` : "le premier contact"}
            </Btn>
          )}
        </div>
      </div>
      {preparing > 0 && (
        <div className="flex flex-col gap-2 rounded-lg bg-agent-soft px-4 py-3 text-agent-soft-foreground" role="status">
          <span className="flex items-center gap-2 type-body-sm font-medium">
            <TypingDots />
            {batch !== null
              ? `L’agent rédige les premiers contacts · ${done} / ${total} préparé${done > 1 ? "s" : ""}`
              : `L’agent rédige ${contacts(preparing)}…`}
          </span>
          {batch !== null && (
            <ProgressBar aria-label="Premiers contacts préparés" value={total ? (done / total) * 100 : 0} size="sm">
              <ProgressBar.Track>
                <ProgressBar.Fill />
              </ProgressBar.Track>
            </ProgressBar>
          )}
        </div>
      )}
      {finished && (
        <p className="flash-new flex items-center gap-2 rounded-lg px-4 py-3 type-body-sm text-foreground" role="status">
          <CircleCheck className="pop-in size-4 text-success" aria-hidden="true" />
          {auto ? `${contacts(batch)} prêts : ils partent dans la fenêtre d’envoi.` : `${contacts(batch)} prêts dans « À traiter ».`}
          {!auto && (
            <TextLink href="/todo?kind=first_contact" className="type-body-sm">
              Les relire
            </TextLink>
          )}
        </p>
      )}
      {plan.error && (
        <ErrorState message={`Premiers contacts indisponibles : ${plan.error.message}`} onRetry={plan.reload} />
      )}
      {p && n > 0 && !p.campaign_active && (
        <Notice tone="warning">Activez la campagne pour préparer les premiers contacts.</Notice>
      )}
      {p && n > 0 && p.campaign_active && stopped && (
        <Notice tone="warning">
          {modes.data?.global_mode === "manual"
            ? "L’agent est arrêté (arrêt d’urgence) : aucun premier contact n’est préparé."
            : "Premiers contacts de l’agent arrêtés sur cette campagne : changez-le dans Réglages, Autonomie de l’agent."}
        </Notice>
      )}
      <ConfirmDialog
        isOpen={confirming}
        onOpenChange={setConfirming}
        status="accent"
        title={`Préparer ${contacts(n)} ?`}
        description={
          auto
            ? "Mode automatique : l’agent écrit à chacune et les messages partent sans relecture, étalés dans la fenêtre d’envoi."
            : "L’agent rédige un premier message pour chacune, à partir de la campagne et des informations du fichier. Chaque message arrive dans « À traiter » (Premiers contacts) : rien ne part avant votre validation."
        }
        cancelLabel="Annuler"
        confirmLabel="Préparer"
        confirmDisabled={busy}
        onConfirm={() => void prepare()}
      />
    </Box>
  );
}

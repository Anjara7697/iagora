"use client";

import CampaignAgentFiles from "@/components/campaign/CampaignAgentFiles";
import CampaignAgentModes from "@/components/campaign/CampaignAgentModes";
import CampaignAgentResources from "@/components/campaign/CampaignAgentResources";
import CampaignBrief from "@/components/campaign/CampaignBrief";
import type { Campaign } from "@/lib/types";

/**
 * Onglet « Agent » d'une campagne (D-63) : ce que l'agent utilise pour répondre aux prospects de cette campagne. Fiche,
 * autonomie, objet et liens validés, documents à joindre : un enregistrement par bloc (règle 36), modifiable par
 * l'administrateur. Le responsable et les programmes restent dans « Réglages ».
 */
export default function CampaignAgentSetup({
  campaign,
  canEdit,
  busy,
  onPatch,
}: {
  campaign: Campaign;
  canEdit: boolean;
  busy: boolean;
  onPatch: (body: Record<string, unknown>, success: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="type-body text-muted">
        {canEdit
          ? "Ce que l’agent sait et peut faire pour cette campagne : il ne cite rien d’autre que ces faits validés et la base de connaissances."
          : "Consultation seule : réservé aux administrateurs."}
      </p>
      <CampaignBrief
        key={`brief:${campaign.id}:${campaign.updated_at}`}
        campaign={campaign}
        canEdit={canEdit}
        busy={busy}
        onPatch={(body) => onPatch(body, "Fiche de la campagne enregistrée")}
      />
      <CampaignAgentModes campaignId={campaign.id} canEdit={canEdit} />
      <CampaignAgentResources
        key={`${campaign.id}:${campaign.updated_at}`}
        campaign={campaign}
        canEdit={canEdit}
        busy={busy}
        onPatch={(body) => onPatch(body, "Objet et liens enregistrés")}
      />
      <CampaignAgentFiles campaignId={campaign.id} canEdit={canEdit} />
    </div>
  );
}

"use client";

/**
 * « Prête pour l'agent » (D-63), en tête de la vue d'ensemble d'une campagne : ce qui reste à renseigner pour que l'agent
 * réponde avec le bon contexte. Chaque point manquant ouvre l'onglet où le compléter. Les documents à joindre restent
 * facultatifs : ils ne comptent pas dans le total.
 */

import { CircleCheck, CircleDashed } from "lucide-react";
import { Btn, Tag } from "@/components/ds/controls";
import { Panel } from "@/components/ds/layout";
import type { CampaignView } from "@/lib/campaignNav";
import type { Campaign, CampaignFile } from "@/lib/types";
import { useApi } from "@/lib/useApi";

type Item = {
  key: string;
  title: string;
  detail: string;
  done: boolean;
  tab: CampaignView["tab"];
  optional?: boolean;
};

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export function readinessItems(campaign: Campaign, files: number | null): Item[] {
  const brief: Partial<NonNullable<Campaign["brief"]>> = campaign.brief ?? {};
  const citable = [brief.offer, brief.key_dates, brief.conditions].filter((v) => !!v?.trim()).length;
  // Champs absents d'une réponse plus ancienne : comptés comme vides plutôt que de casser l'écran.
  const targets = campaign.targets ?? [];
  const sources = campaign.sources ?? [];
  const resources = campaign.resources ?? [];
  const advisorOk = !!campaign.responsible_advisor_id && campaign.responsible_advisor_active !== false;
  return [
    {
      key: "targets",
      title: "Programmes visés",
      detail: targets.length ? targets.map((t) => t.name).join(", ") : "Aucun programme choisi",
      done: targets.length > 0,
      tab: "settings",
    },
    {
      key: "advisor",
      title: "Responsable",
      detail: advisorOk
        ? (campaign.responsible_advisor_name ?? "Désigné")
        : campaign.responsible_advisor_id
          ? "Compte désactivé : à remplacer"
          : "Aucun responsable : les prospects n’ont pas de conseiller",
      done: advisorOk,
      tab: "settings",
    },
    {
      key: "sources",
      title: "Sources",
      detail: sources.length ? plural(sources.length, "source", "sources") : "Aucune source : la campagne ne reçoit personne",
      done: sources.length > 0,
      tab: "sources",
    },
    {
      key: "brief",
      title: "Fiche de la campagne",
      detail: citable ? `${citable} sur 3 rubriques (offre, dates, conditions)` : "Vide : l’agent ne connaît ni l’offre ni les dates",
      done: citable > 0,
      tab: "agent",
    },
    {
      key: "links",
      title: "Liens validés",
      detail: resources.length
        ? plural(resources.length, "lien", "liens")
        : "Aucun lien : l’agent ne peut proposer aucune page",
      done: resources.length > 0,
      tab: "agent",
    },
    // Lu à part : la ligne n'apparaît qu'une fois le nombre connu (pas de « … », règle 15).
    ...(files === null
      ? []
      : [
          {
            key: "files",
            title: "Documents à joindre",
            detail: files ? plural(files, "document", "documents") : "Aucun document (facultatif)",
            done: files > 0,
            tab: "agent" as const,
            optional: true,
          },
        ]),
  ];
}

export default function CampaignReadiness({
  campaign,
  onOpen,
}: {
  campaign: Campaign;
  onOpen: (tab: CampaignView["tab"]) => void;
}) {
  const files = useApi<CampaignFile[]>(`/campaigns/${campaign.id}/files`);
  const items = readinessItems(campaign, files.data ? files.data.length : files.error ? 0 : null);
  const required = items.filter((i) => !i.optional);
  const ready = required.filter((i) => i.done).length;
  const complete = ready === required.length;
  return (
    <Panel
      label="Prête pour l’agent"
      title="Prête pour l’agent"
      action={
        <Tag tone={complete ? "success" : "warning"}>
          {complete ? "Complète" : `${ready} sur ${required.length}`}
        </Tag>
      }
    >
      {complete ? (
        // Tout l'essentiel est là : une ligne suffit, les chiffres de la campagne restent visibles.
        <p className="flex items-start gap-2 type-body-sm text-muted">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          <span>
            Programmes, responsable, sources, fiche et liens sont renseignés.
            {files.data && ` ${files.data.length ? plural(files.data.length, "document", "documents") + " à joindre." : "Aucun document à joindre (facultatif)."}`}
          </span>
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-2">
          {items.map((item) => (
            <li key={item.key} className="flex items-center gap-3">
              {item.done ? (
                <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <CircleDashed className="size-4 shrink-0 text-muted" aria-hidden="true" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="type-body-sm font-medium text-foreground">
                  {item.title}
                  <span className="sr-only">{item.done ? " : renseigné" : item.optional ? " : facultatif" : " : à compléter"}</span>
                </span>
                <span className="line-clamp-2 type-caption text-muted">{item.detail}</span>
              </span>
              {!item.done && (
                <Btn size="sm" variant="secondary" onClick={() => onOpen(item.tab)} aria-label={`Compléter : ${item.title}`}>
                  Compléter
                </Btn>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

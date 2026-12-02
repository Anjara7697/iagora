"use client";

import { CampaignStatusTag } from "@/components/campaign/CampaignStatusTag";
import { Tabs, toast } from "@heroui/react";
import { CalendarDays, Megaphone, Pause, Pencil, Play, Users } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useRef, useState } from "react";
import { useCurrentUser } from "@/lib/session";
import CampaignAgentSetup from "@/components/campaign/CampaignAgentSetup";
import CampaignOverview from "@/components/campaign/CampaignOverview";
import CampaignReadiness from "@/components/campaign/CampaignReadiness";
import CampaignProspects from "@/components/campaign/CampaignProspects";
import { FirstContacts } from "@/components/campaign/FirstContacts";
import CampaignSettings from "@/components/campaign/CampaignSettings";
import CampaignSources from "@/components/campaign/CampaignSources";
import CampaignForm, { type CampaignValues } from "@/components/campaign/CampaignForm";
import { BackLink, Btn, ErrorText, LinkButton, TabListContainer } from "@/components/ds/controls";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { useDiscardGuard } from "@/components/ds/useDiscardGuard";
import { DetailLoadError, ErrorState, PageHeader, Screen } from "@/components/ds/layout";
import { reveal } from "@/components/ds/motion";
import { Drawer } from "@/components/ds/Drawer";
import { Loading } from "@/components/ds/ui";
import { api, ApiError } from "@/lib/api";
import { CAMPAIGN_TABS, campaignHref, readCampaignView, replaceUrl, type CampaignView } from "@/lib/campaignNav";
import { CAMPAIGN_STATUS_EFFECT, formatPeriod, label } from "@/lib/labels";
import type { Campaign, CampaignStats, Target } from "@/lib/types";
import { useApi } from "@/lib/useApi";

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");
const toIso = (value: string) => (value ? `${value}T00:00:00Z` : null);

export default function CampaignPage() {
  return (
    <Suspense>
      <CampaignDetail />
    </Suspense>
  );
}

/** Fiche d'une campagne ; l'onglet (et l'étape, la page des prospects) est dans l'URL : lien partageable, retour conservé. */
function CampaignDetail() {
  const { id } = useParams<{ id: string }>();
  const view = readCampaignView(useSearchParams());
  const navigate = (patch: Partial<CampaignView>) =>
    replaceUrl(campaignHref(id, { ...readCampaignView(new URLSearchParams(window.location.search)), ...patch }));
  const user = useCurrentUser();
  const canEdit = user?.role === "ADMIN";
  const campaign = useApi<Campaign>(`/campaigns/${id}`);
  const stats = useApi<CampaignStats>(`/campaigns/${id}/stats`);
  const targets = useApi<Target[]>(canEdit ? "/targets" : null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(false);
  const { guard, dialog } = useDiscardGuard(() => editing && dirty.current);
  const closeEditor = () =>
    guard(() => {
      setEditing(false);
      setError(null);
    });

  const c = campaign.data;
  const reload = () => {
    campaign.reload();
    stats.reload();
  };

  /** Enregistre et confirme par un Toast qui nomme ce qui a été enregistré (règle 11). */
  async function patch(body: Record<string, unknown>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/campaigns/${id}`, { method: "PATCH", body });
      setEditing(false);
      toast.success(success);
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Échec de l’enregistrement");
    } finally {
      setBusy(false);
    }
  }

  const save = (v: CampaignValues) =>
    patch({
      name: v.name.trim(),
      description: v.description.trim() || null,
      start_date: toIso(v.start_date),
      end_date: toIso(v.end_date),
      target_codes: v.target_codes,
    }, "Campagne enregistrée");

  return (
    <Screen scroll>
      <BackLink href={view.from ?? "/campaigns"}>Campagnes</BackLink>
      <Loading loading={campaign.loading} error={null} />
      {campaign.error && !c && (
        <DetailLoadError
          error={campaign.error}
          title="Campagne"
          what="Impossible de charger la campagne"
          notFound={{ title: "Campagne introuvable", subtitle: "Elle a peut-être été supprimée." }}
          onRetry={campaign.reload}
        />
      )}
      {c && (
        <>
          <PageHeader
            {...reveal(0)}
            title={c.name}
            subtitle={
              <span className="flex flex-col gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <CampaignStatusTag status={c.status} />
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="size-3.5" aria-hidden="true" />
                    {formatPeriod(c.start_date, c.end_date)}
                  </span>
                </span>
                <span className="type-body text-muted">{label(CAMPAIGN_STATUS_EFFECT, c.status)}</span>
                {c.description && <span>{c.description}</span>}
              </span>
            }
            actions={
              <>
                {canEdit &&
                  (c.status === "active" ? (
                    <ConfirmDialog
                      trigger={
                        <Btn variant="danger-soft" disabled={busy}>
                          <Pause className="size-4" aria-hidden="true" />
                          Mettre en pause
                        </Btn>
                      }
                      title="Mettre la campagne en pause ?"
                      description="Les nouveaux prospects ne seront plus rattachés à ses sources. Vous pourrez la réactiver à tout moment."
                      confirmLabel="Mettre en pause"
                      onConfirm={() => void patch({ status: "inactive" }, "Campagne mise en pause")}
                    />
                  ) : (
                    <ConfirmDialog
                      trigger={
                        <Btn variant="primary" disabled={busy}>
                          <Play className="size-4" aria-hidden="true" />
                          {c.status === "inactive" ? "Réactiver" : "Activer"}
                        </Btn>
                      }
                      status="accent"
                      title={c.status === "inactive" ? "Réactiver la campagne ?" : "Activer la campagne ?"}
                      description={
                        c.sources.length
                          ? "Les prospects qui arrivent par ses sources seront rattachés à la campagne et pris en charge par l’agent."
                          : "Elle n’a encore aucune source : aucun prospect n’arrivera tant que vous n’en ajoutez pas."
                      }
                      confirmLabel={c.status === "inactive" ? "Réactiver" : "Activer"}
                      onConfirm={() => void patch({ status: "active" }, c.status === "inactive" ? "Campagne réactivée" : "Campagne activée")}
                    />
                  ))}
                {canEdit && (
                  <Btn
                    variant="outline"
                   
                    disabled={!targets.data}
                    onClick={() => setEditing(true)}
                    aria-describedby={targets.error ? "campaign-targets-error" : undefined}
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                    Modifier la campagne
                  </Btn>
                )}
                {/* Page Prospects complète (filtres avancés, export) ; l'onglet Prospects reste le chemin principal. */}
                <LinkButton variant="secondary" href={`/prospects?campaign=${c.id}`}>
                  <Users className="size-4" aria-hidden="true" />
                  Ouvrir dans Prospects
                </LinkButton>
              </>
            }
          />
          {canEdit && targets.error && (
            <span id="campaign-targets-error">
              <ErrorState message={`Liste des programmes indisponible : ${targets.error.message}`} onRetry={targets.reload} />
            </span>
          )}
          {error && !editing && <ErrorText>{error}</ErrorText>}

          <Tabs variant="secondary" align="start" selectedKey={view.tab} onSelectionChange={(key) => navigate({ tab: key as CampaignView["tab"], stage: "", page: 1 })}>
            <TabListContainer>
              <Tabs.List aria-label="Sections de la campagne">
                {Object.entries(CAMPAIGN_TABS).map(([key, title]) => (
                  <Tabs.Tab key={key} id={key}>
                    {title}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </TabListContainer>
            <Tabs.Panel id="overview" className="flex flex-col gap-4 pt-4">
              <CampaignReadiness campaign={c} onOpen={(tab) => navigate({ tab, stage: "", page: 1 })} />
              {stats.error && <ErrorState message={`Statistiques indisponibles : ${stats.error.message}`} onRetry={stats.reload} />}
              {stats.data && <CampaignOverview stats={stats.data} />}
            </Tabs.Panel>
            <Tabs.Panel id="prospects" className="flex flex-col gap-4 pt-4">
              <FirstContacts campaign={c} />
              <CampaignProspects
                campaign={c}
                stage={view.stage}
                page={view.page}
                onChange={(next) => navigate({ tab: "prospects", ...next })}
                returnHref={campaignHref(id, view)}
              />
            </Tabs.Panel>
            <Tabs.Panel id="sources" className="pt-4">
              <CampaignSources campaign={c} stats={stats.data} canEdit={canEdit} onChanged={reload} />
            </Tabs.Panel>
            <Tabs.Panel id="agent" className="pt-4">
              <CampaignAgentSetup campaign={c} canEdit={canEdit} busy={busy} onPatch={(body, success) => void patch(body, success)} />
            </Tabs.Panel>
            <Tabs.Panel id="settings" className="pt-4">
              <CampaignSettings
                campaign={c}
                targets={targets.data}
                canEdit={canEdit}
                busy={busy}
                onPatch={(body) => void patch(body, "Programmes enregistrés")}
                onOwnerDone={campaign.reload}
              />
            </Tabs.Panel>
          </Tabs>

          <Drawer open={editing && !!targets.data} onClose={closeEditor} title="Modifier la campagne" eyebrow="Campagne" icon={<Megaphone aria-hidden="true" />}>
            {targets.data && (
              <CampaignForm
                initial={{
                  name: c.name,
                  description: c.description ?? "",
                  start_date: day(c.start_date),
                  end_date: day(c.end_date),
                  target_codes: c.targets.map((t) => t.code),
                  sources: [],
                }}
                targets={targets.data}
                withSources={false}
                framed={false}
                submitLabel="Enregistrer"
                busy={busy}
                error={error}
                onSubmit={save}
                onCancel={closeEditor}
                dirtyRef={dirty}
              />
            )}
          </Drawer>
          {dialog}
        </>
      )}
    </Screen>
  );
}

"use client";

import { CalendarDays, Clock, RefreshCw, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useState } from "react";
import { useCurrentUser } from "@/lib/session";
import { toast } from "@heroui/react";
import { AppointmentActions } from "@/components/appointments/AppointmentActions";
import { AppointmentStatus, MeetingLink, timeFormats } from "@/components/appointments/shared";
import { Box } from "@/components/ds/card";
import { Btn, Check, SelectBox, Segmented } from "@/components/ds/controls";
import { EmptyPanel, ErrorState, PageHeader, Screen, cx, initialsOf } from "@/components/ds/layout";
import { reveal } from "@/components/ds/motion";
import { TablePagination } from "@/components/ds/table";
import { DemoBadge, Loading, Skeleton } from "@/components/ds/ui";
import { qs } from "@/lib/api";
import { APPOINTMENT_STATUS, fullName } from "@/lib/labels";
import type { Appointment, Page } from "@/lib/types";
import { replaceUrl } from "@/lib/url";
import { useApi } from "@/lib/useApi";

const PAGE_SIZE = 25;

/**
 * Rendez-vous : lecture « agenda », regroupée par jour (écart à la règle 4 décidé pour cet écran). Période, filtres
 * et page sont dans l'URL, mise à jour sans entrée d'historique ; toute la ligne ouvre la fiche du prospect.
 */
function Appointments() {
  const user = useCurrentUser();
  const router = useRouter();
  const params = useSearchParams();
  const when = params.get("when") === "past" ? "past" : "upcoming";
  const requestedStatus = params.get("status") ?? "";
  const status = Object.hasOwn(APPOINTMENT_STATUS, requestedStatus) ? requestedStatus : "";
  const defaultAdvisor = user?.role === "ADVISOR" ? "me" : "all";
  const requestedAdvisor = params.get("advisor");
  const advisor =
    requestedAdvisor === "all" || requestedAdvisor === "me" || /^[1-9]\d*$/.test(requestedAdvisor ?? "")
      ? requestedAdvisor!
      : defaultAdvisor;
  const offsetValue = Number(params.get("offset"));
  const offset = Number.isSafeInteger(offsetValue) && offsetValue >= 0 ? offsetValue : 0;
  const hideDemo = params.get("demo") === "exclude";
  const filtered = !!status || hideDemo || advisor !== defaultAdvisor;
  const [timeZone, setTimeZone] = useState<string | null>(null);
  useEffect(() => setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const list = useApi<Page<Appointment>>(
    `/appointments${qs({
      when,
      status,
      advisor_id: advisor === "me" ? user?.id : advisor === "all" ? undefined : advisor,
      demo: hideDemo ? "exclude" : "all",
      limit: PAGE_SIZE,
      offset,
    })}`,
    { keepPrevious: true },
  );
  // « N sur M » quand un filtre est actif : M = tous les rendez-vous de la période.
  const allCount = useApi<Page<Appointment>>(filtered ? `/appointments${qs({ when, demo: "all", limit: 1 })}` : null);
  const advisors = useApi<Page<{ id: number; username: string }>>("/advisors?limit=200");

  function update(patch: Record<string, string>) {
    const next = new URLSearchParams(window.location.search);
    next.delete("offset");
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    replaceUrl(`/appointments${query ? `?${query}` : ""}`);
  }
  const { hour, day } = timeFormats(timeZone ?? "UTC");
  const data = list.data;
  const total = data?.total ?? 0;
  const count = data
    ? `${total} rendez-vous${filtered && allCount.data ? ` sur ${allCount.data.total}` : ""}`
    : "";

  return (
    <Screen scroll className="max-w-[1100px]">
      <div {...reveal(0)}>
        <PageHeader
          title="Rendez-vous"
          subtitle="Retrouvez les rendez-vous enregistrés et préparez vos échanges."
          actions={
            <Btn variant="outline" onClick={list.reload} disabled={list.loading}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Actualiser
            </Btn>
          }
        />
      </div>

      {/* Barre (règle 5) : période et filtres à gauche, compteur à droite. */}
      <div
        role="group"
        aria-label="Filtres des rendez-vous"
        className={cx("flex flex-wrap items-center gap-3", reveal(1).className)}
        style={reveal(1).style}
      >
        <Segmented
          label="Période des rendez-vous"
          value={when}
          options={[
            { value: "upcoming", text: "À venir" },
            { value: "past", text: "Passés" },
          ]}
          onChange={(value) => update({ when: value })}
        />
        <SelectBox
          aria-label="Conseiller"
          className="w-full sm:w-52"
          value={advisor}
          onChange={(event) => update({ advisor: event.target.value })}
        >
          <option value="all">Tous les conseillers</option>
          <option value="me">Mes rendez-vous</option>
          {/^\d+$/.test(advisor) && !advisors.data?.items.some((a) => String(a.id) === advisor) && (
            <option value={advisor}>Conseiller #{advisor}</option>
          )}
          {advisors.data?.items.map((a) => (
            <option key={a.id} value={a.id}>
              {a.username}
            </option>
          ))}
        </SelectBox>
        <SelectBox
          aria-label="Statut"
          className="w-full sm:w-44"
          value={status}
          onChange={(event) => update({ status: event.target.value })}
        >
          <option value="">Tous les statuts</option>
          {Object.entries(APPOINTMENT_STATUS).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </SelectBox>
        <Check checked={hideDemo} onChange={(checked) => update({ demo: checked ? "exclude" : "" })}>
          Masquer les prospects fictifs
        </Check>
        {filtered && (
          <Btn variant="ghost" size="sm" onClick={() => update({ advisor: "", status: "", demo: "" })}>
            <RotateCcw className="size-4" aria-hidden="true" />
            Réinitialiser
          </Btn>
        )}
        <span className="flex-1" />
        <span className="type-body-sm text-muted tabular-nums" role="status">
          {count}
        </span>
      </div>

      {advisors.error && (
        <ErrorState message={`Liste des conseillers indisponible : ${advisors.error.message}`} onRetry={advisors.reload} />
      )}
      {advisors.data && advisors.data.total > advisors.data.items.length && (
        <p className="type-body-sm text-muted">
          Les {advisors.data.items.length} premiers conseillers sont proposés dans le filtre.
        </p>
      )}
      <p className="flex items-start gap-2 type-body-sm text-muted">
        <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          {when === "upcoming"
            ? "Rendez-vous à venir et en cours, du plus proche au plus lointain."
            : "Rendez-vous passés, du plus récent au plus ancien. Indiquez pour chacun s’il a eu lieu."}
          {timeZone && <> Horaires : {timeZone}.</>}
        </span>
      </p>

      <Loading loading={(list.loading && !data) || !timeZone} error={list.error} onRetry={list.reload} shape="rows" />
      {!list.error && timeZone && data && (
        <>
          {data.items.length ? (
            <Box as="ul" className="gap-0 overflow-hidden p-0" aria-label="Rendez-vous enregistrés" aria-busy={list.loading}>
              {data.items.map((appointment, index, items) => {
                const dayLabel = day(appointment.start_at);
                const newDay = index === 0 || day(items[index - 1].start_at) !== dayLabel;
                const name = fullName(appointment.prospect);
                const dead = appointment.status === "cancelled" || appointment.status === "no_show";
                const row = reveal(index + 2);
                return (
                  <Fragment key={appointment.id}>
                    {newDay && (
                      <li className="flex items-center gap-2 border-t border-separator bg-surface-secondary px-5 py-2 type-caption font-medium text-muted first:border-t-0">
                        <CalendarDays className="size-3.5" aria-hidden="true" />
                        <span className="first-letter:uppercase">{dayLabel}</span>
                      </li>
                    )}
                    {/* Toute la ligne ouvre la fiche (clic) ; au clavier, le nom du prospect est le lien (Entrée). */}
                    <li
                      onClick={(event) => {
                        if (!(event.target as HTMLElement).closest("a, button")) router.push(`/prospects/${appointment.prospect.id}`);
                      }}
                      style={row.style}
                      className={cx(
                        "grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-t border-separator px-5 py-4 transition-colors hover:bg-surface-secondary md:grid-cols-[110px_minmax(0,1.4fr)_minmax(0,1fr)_minmax(120px,0.9fr)_auto]",
                        dead && "opacity-70",
                        row.className,
                      )}
                    >
                      <span className="flex flex-col type-body-sm tabular-nums">
                        <time dateTime={appointment.start_at} className="type-title-sm font-medium text-foreground">
                          {hour(appointment.start_at)}
                        </time>
                        <span className="text-muted">
                          {"– "}
                          <time dateTime={appointment.end_at}>{hour(appointment.end_at)}</time>
                        </span>
                      </span>
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-tertiary type-caption font-semibold text-foreground"
                          aria-hidden="true"
                        >
                          {initialsOf(name)}
                        </span>
                        <span className="flex min-w-0 flex-wrap items-center gap-2">
                          <Link
                            href={`/prospects/${appointment.prospect.id}`}
                            className="truncate type-body font-semibold text-foreground hover:text-accent hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
                          >
                            {name}
                          </Link>
                          <DemoBadge email={appointment.prospect.email} />
                        </span>
                      </div>
                      <span className="col-span-2 type-body-sm text-muted md:col-span-1">
                        Conseiller :{" "}
                        {appointment.advisor_name ??
                          (appointment.advisor_id ? `Conseiller #${appointment.advisor_id}` : "Non affecté")}
                      </span>
                      <span className="col-span-2 flex flex-col items-start gap-1 md:col-span-1">
                        <AppointmentStatus status={appointment.status} />
                        {appointment.status_reason && (
                          <span className="type-caption text-muted">
                            {appointment.status_reason}
                            {appointment.status_changed_by_name && <> · {appointment.status_changed_by_name}</>}
                          </span>
                        )}
                      </span>
                      <span className="col-span-2 flex flex-col items-start gap-2 md:col-span-1 md:items-end md:justify-self-end">
                        <MeetingLink appointment={appointment} name={name} />
                        <AppointmentActions
                          appointment={appointment}
                          name={name}
                          onDone={(title, description) => {
                            toast.success(title, { description });
                            list.reload();
                          }}
                        />
                      </span>
                    </li>
                  </Fragment>
                );
              })}
            </Box>
          ) : (
            <Box as="section" className="p-0">
              <EmptyPanel
                icon={CalendarDays}
                title={total > 0 ? "Aucun rendez-vous sur cette page" : "Aucun rendez-vous pour cette sélection"}
                description={
                  total > 0
                    ? "La liste a pu évoluer. Revenez à la première page."
                    : "Essayez une autre période ou un autre filtre. Les créneaux proposés dans les conversations ne sont pas des réservations."
                }
                action={
                  offset > 0 ? (
                    <Btn onClick={() => update({ offset: "" })}>Revenir à la première page</Btn>
                  ) : (
                    filtered && (
                      <Btn onClick={() => update({ advisor: "", status: "", demo: "" })}>Afficher tout</Btn>
                    )
                  )
                }
              />
            </Box>
          )}
          {data.items.length > 0 && total > PAGE_SIZE && (
            <TablePagination
              total={total}
              pageSize={PAGE_SIZE}
              page={Math.floor(data.offset / PAGE_SIZE) + 1}
              onChange={(page) => update({ offset: page > 1 ? String((page - 1) * PAGE_SIZE) : "" })}
            />
          )}
          <p className="type-caption leading-4.5 text-muted">
            Les statuts affichés sont ceux enregistrés dans l’application. Un rendez-vous annulé ou déplacé directement dans
            Google n’est repris ici qu’avant le rappel de la veille : pour annuler, passez plutôt par cette page.
          </p>
        </>
      )}
    </Screen>
  );
}

export default function AppointmentsPage() {
  return (
    <Suspense fallback={<Skeleton shape="rows" />}>
      <Appointments />
    </Suspense>
  );
}

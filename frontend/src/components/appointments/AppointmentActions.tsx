"use client";

/**
 * Suivi d'un rendez-vous par le conseiller du prospect ou un administrateur (D-60) :
 * - **Déplacer** un rendez-vous à venir sur un créneau réellement libre de l'agenda du conseiller (lus à l'ouverture
 *   de la fenêtre, revérifiés par le serveur) : le prospect reçoit la nouvelle heure, le lien de visio ne change pas ;
 * - **Annuler** un rendez-vous à venir (`ConfirmDialog` avec motif obligatoire) : l'événement est supprimé de
 *   l'agenda, la réunion Zoom aussi, et un court message part au prospect ;
 * - **Réalisé** ou **Absent** une fois le rendez-vous commencé ; « Absent » propose d'écrire au prospect pour fixer un
 *   autre rendez-vous (`ConfirmDialog`).
 * Un observateur ne voit aucune de ces actions. Le résultat est dit par un Toast (règle 11), avec ce qui reste à faire
 * à la main s'il y a lieu ; un échec reste affiché sous les boutons (règle 12).
 */

import { CalendarClock, CircleCheck, UserX, X } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { Btn, Check, ErrorText, Field, SelectBox, TextBox } from "@/components/ds/controls";
import { Skeleton } from "@/components/ds/ui";
import { api, ApiError } from "@/lib/api";
import { useCurrentUser } from "@/lib/session";
import type { AppointmentAction as AppointmentActionResult, AppointmentSlots } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { notifyWorkQueueChanged } from "@/lib/workQueue";

type Target = { id: number; status: string; start_at: string; end_at: string };
type Action = "cancel" | "move" | "done" | "no_show";

/** « jeudi 4 décembre, 10:00 – 10:30 » dans le fuseau du navigateur (celui affiché sur l'écran Rendez-vous). */
function slotLabel(start: string, end: string): string {
  const day = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(new Date(start));
  const hour = (value: string) =>
    new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
  return `${day}, ${hour(start)} – ${hour(end)}`;
}

/** Ce qui est possible maintenant : annuler (à venir), clôturer (commencé), ou rien (déjà suivi). */
export function appointmentStage(appointment: Target, now = Date.now()): "cancel" | "close" | null {
  if (appointment.status !== "scheduled") return null;
  if (new Date(appointment.start_at).getTime() <= now) return "close";
  return new Date(appointment.end_at).getTime() > now ? "cancel" : null;
}

/** Texte du Toast : effet, puis ce qui reste à faire à la main. */
export function resultDescription(result: AppointmentActionResult, name: string, notified: string): string {
  return [result.prospect_notified ? notified : name, ...result.notes].join(" ");
}

export function AppointmentActions({
  appointment,
  name,
  onDone,
  size = "sm",
  closeVariant = "secondary",
}: {
  appointment: Target;
  name: string;
  /** Après une action réussie : titre et description du Toast, que l'écran affiche puis relit. */
  onDone: (title: string, description: string) => void;
  size?: "sm" | "md";
  /** « Réalisé » en bouton principal dans la file À traiter, secondaire dans la liste. */
  closeVariant?: "primary" | "secondary";
}) {
  const user = useCurrentUser();
  const [dialog, setDialog] = useState<"cancel" | "move" | "no_show" | null>(null);
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const [picked, setPicked] = useState("");
  const [pending, setPending] = useState<Action | null>(null);
  // Créneaux lus à l'ouverture de la fenêtre « Déplacer » seulement (l'agenda n'est pas interrogé sinon).
  const slots = useApi<AppointmentSlots>(dialog === "move" ? `/appointments/${appointment.id}/slots` : null);
  const [error, setError] = useState<string | null>(null);
  const stage = appointmentStage(appointment);
  if (!user || user.role === "VIEWER" || !stage) return null;

  function open(which: "cancel" | "move" | "no_show") {
    setReason("");
    setNotify(true);
    setPicked("");
    setDialog(which);
  }
  const chosen = slots.data?.items.find((slot) => slot.start_at === picked);

  async function run(which: Action, failure: string, body: Record<string, unknown>) {
    setPending(which);
    setError(null);
    try {
      const path = which === "cancel" ? "cancel" : which === "move" ? "reschedule" : "close";
      const result = await api<AppointmentActionResult>(`/appointments/${appointment.id}/${path}`, {
        method: "POST",
        body,
      });
      notifyWorkQueueChanged();
      if (which === "cancel")
        onDone("Rendez-vous annulé", resultDescription(result, name, `${name} est prévenu par message.`));
      else if (which === "move")
        onDone(
          `Rendez-vous déplacé au ${slotLabel(result.appointment.start_at, result.appointment.end_at)}`,
          resultDescription(result, name, `${name} reçoit la nouvelle heure par message.`),
        );
      else if (which === "done") onDone("Rendez-vous réalisé", name);
      else onDone("Absence enregistrée", resultDescription(result, name, `Un message propose un autre rendez-vous à ${name}.`));
    } catch (err) {
      setError(`${failure} : ${err instanceof ApiError ? err.message : "échec"}`);
    } finally {
      setPending(null);
    }
  }

  return (
    // Les clics dans ces boutons et leurs fenêtres ne doivent pas ouvrir la fiche (ligne cliquable de l'agenda).
    <div className="flex flex-col items-start gap-2 md:items-end" onClick={(event) => event.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-2">
        {stage === "cancel" ? (
          <>
            <Btn
              size={size}
              variant="secondary"
              pending={pending === "move"}
              disabled={!!pending}
              onClick={() => open("move")}
              aria-label={`Déplacer le rendez-vous de ${name}`}
            >
              <CalendarClock className="size-4" aria-hidden="true" />
              Déplacer
            </Btn>
            <Btn
              size={size}
              variant="tertiary"
              pending={pending === "cancel"}
              disabled={!!pending}
              onClick={() => open("cancel")}
              aria-label={`Annuler le rendez-vous de ${name}`}
            >
              <X className="size-4" aria-hidden="true" />
              Annuler
            </Btn>
          </>
        ) : (
          <>
            <Btn
              size={size}
              variant={closeVariant}
              pending={pending === "done"}
              disabled={!!pending}
              onClick={() => void run("done", "Rendez-vous non clôturé", { outcome: "done" })}
              aria-label={`Rendez-vous réalisé avec ${name}`}
            >
              <CircleCheck className="size-4" aria-hidden="true" />
              Réalisé
            </Btn>
            <Btn
              size={size}
              variant="tertiary"
              pending={pending === "no_show"}
              disabled={!!pending}
              onClick={() => open("no_show")}
              aria-label={`${name} était absent`}
            >
              <UserX className="size-4" aria-hidden="true" />
              Absent
            </Btn>
          </>
        )}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      <ConfirmDialog
        isOpen={dialog === "cancel"}
        onOpenChange={(isOpen) => !isOpen && setDialog(null)}
        title="Annuler ce rendez-vous ?"
        description={`L’événement est retiré de l’agenda du conseiller, avec sa réunion Zoom, et ${name} reçoit un court message qui propose d’en fixer un autre. Le motif reste dans l’application.`}
        confirmLabel="Annuler le rendez-vous"
        cancelLabel="Garder le rendez-vous"
        status="danger"
        confirmDisabled={!reason.trim()}
        onConfirm={() => void run("cancel", "Rendez-vous non annulé", { reason: reason.trim() })}
      >
        <Field label="Motif" hint="Visible des conseillers seulement : il n’est pas envoyé au prospect.">
          <TextBox rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={dialog === "move"}
        onOpenChange={(isOpen) => !isOpen && setDialog(null)}
        title="Déplacer ce rendez-vous"
        description={`Seuls les créneaux libres de l’agenda du conseiller sont proposés. L’événement et la réunion Zoom sont déplacés, le lien ne change pas, et ${name} reçoit la nouvelle heure par message.`}
        confirmLabel="Déplacer le rendez-vous"
        cancelLabel="Retour"
        status="accent"
        confirmDisabled={!chosen}
        onConfirm={() =>
          chosen &&
          void run("move", "Rendez-vous non déplacé", {
            start_at: chosen.start_at,
            end_at: chosen.end_at,
            reason: reason.trim() || null,
          })
        }
      >
        <div className="flex flex-col gap-3">
          {slots.loading && <Skeleton shape="rows" />}
          {slots.error && <ErrorText>{`Créneaux indisponibles : ${slots.error.message}`}</ErrorText>}
          {slots.data &&
            (slots.data.items.length ? (
              <Field label="Nouveau créneau">
                <SelectBox aria-label="Nouveau créneau" value={picked} onChange={(event) => setPicked(event.target.value)}>
                  <option value="">Choisir un créneau</option>
                  {slots.data.items.map((slot) => (
                    <option key={slot.start_at} value={slot.start_at}>
                      {slotLabel(slot.start_at, slot.end_at)}
                    </option>
                  ))}
                </SelectBox>
              </Field>
            ) : (
              <p className="type-body-sm text-muted">Aucun créneau libre dans l’agenda du conseiller pour le moment.</p>
            ))}
          <Field label="Note (facultative)" hint="Visible des conseillers seulement.">
            <TextBox rows={2} maxLength={400} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={dialog === "no_show"}
        onOpenChange={(isOpen) => !isOpen && setDialog(null)}
        title={`${name} était absent ?`}
        description="Le rendez-vous passe à « Absent »."
        confirmLabel="Enregistrer l’absence"
        cancelLabel="Retour"
        status="warning"
        onConfirm={() =>
          void run("no_show", "Absence non enregistrée", {
            outcome: "no_show",
            reason: reason.trim() || null,
            notify_prospect: notify,
          })
        }
      >
        <div className="flex flex-col gap-3">
          <Check checked={notify} onChange={setNotify}>
            Écrire au prospect pour lui proposer un autre rendez-vous
          </Check>
          <Field label="Note (facultative)" hint="Visible des conseillers seulement.">
            <TextBox rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        </div>
      </ConfirmDialog>
    </div>
  );
}

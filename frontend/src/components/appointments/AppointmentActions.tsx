"use client";

/**
 * Suivi d'un rendez-vous par le conseiller du prospect ou un administrateur (D-60) :
 * - **Annuler** un rendez-vous à venir (`ConfirmDialog` avec motif obligatoire) : l'événement est supprimé de
 *   l'agenda, la réunion Zoom aussi, et un court message part au prospect ;
 * - **Réalisé** ou **Absent** une fois le rendez-vous commencé ; « Absent » propose d'écrire au prospect pour fixer un
 *   autre rendez-vous (`ConfirmDialog`).
 * Un observateur ne voit aucune de ces actions. Le résultat est dit par un Toast (règle 11), avec ce qui reste à faire
 * à la main s'il y a lieu ; un échec reste affiché sous les boutons (règle 12).
 */

import { CircleCheck, UserX, X } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ds/ConfirmDialog";
import { Btn, Check, ErrorText, Field, TextBox } from "@/components/ds/controls";
import { api, ApiError } from "@/lib/api";
import { useCurrentUser } from "@/lib/session";
import type { AppointmentAction as AppointmentActionResult } from "@/lib/types";
import { notifyWorkQueueChanged } from "@/lib/workQueue";

type Target = { id: number; status: string; start_at: string; end_at: string };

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
  const [dialog, setDialog] = useState<"cancel" | "no_show" | null>(null);
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const [pending, setPending] = useState<"cancel" | "done" | "no_show" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stage = appointmentStage(appointment);
  if (!user || user.role === "VIEWER" || !stage) return null;

  function open(which: "cancel" | "no_show") {
    setReason("");
    setNotify(true);
    setDialog(which);
  }

  async function run(which: "cancel" | "done" | "no_show", failure: string, body: Record<string, unknown>) {
    setPending(which);
    setError(null);
    try {
      const path = which === "cancel" ? "cancel" : "close";
      const result = await api<AppointmentActionResult>(`/appointments/${appointment.id}/${path}`, {
        method: "POST",
        body,
      });
      notifyWorkQueueChanged();
      if (which === "cancel")
        onDone("Rendez-vous annulé", resultDescription(result, name, `${name} est prévenu par message.`));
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
          <Btn
            size={size}
            variant="tertiary"
            pending={pending === "cancel"}
            onClick={() => open("cancel")}
            aria-label={`Annuler le rendez-vous de ${name}`}
          >
            <X className="size-4" aria-hidden="true" />
            Annuler
          </Btn>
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
        description={`L’événement est retiré de l’agenda du conseiller, avec sa réunion Zoom, et ${name} reçoit un court message qui propose d’en fixer un autre. Le motif reste dans IAGORA.`}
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

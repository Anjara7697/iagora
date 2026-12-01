"use client";

/**
 * Tâches de fond dans la bulle de l'agent (D-56) : boîte email (relève, envoi, dernier et prochain passage, échec),
 * messages validés en attente d'envoi, relances en cours. Phases, heures et nombres seulement (règle 38).
 */

import { CircleAlert, Mail, Repeat, Send } from "lucide-react";
import { TextLink } from "@/components/ds/controls";
import { TypingDots } from "@/components/ds/motion";
import { usePolling } from "@/components/agent/useAgentActivity";
import { relativeTime } from "@/lib/labels";
import type { BackgroundActivity } from "@/lib/types";
import { useApi } from "@/lib/useApi";

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Lit l'état des tâches de fond : toutes les 3 s pendant un envoi ou des relances, toutes les 15 s sinon. */
export function useBackground(enabled: boolean) {
  const background = useApi<BackgroundActivity>(enabled ? "/agent/background" : null, { keepPrevious: true });
  const data = enabled ? background.data : null;
  const busy = !!data && (data.outbox.sending > 0 || data.follow_ups.running > 0 || data.email.phase !== null);
  usePolling(background.reload, busy ? 3000 : 15000);
  return data;
}

/** Ce qui rend la bulle visible et son libellé fermé, quand l'agent lui-même ne travaille pas. */
export function backgroundLabel(data: BackgroundActivity | null | undefined): { text: string; warning: boolean } | null {
  if (!data) return null;
  if (data.outbox.sending > 0) return { text: `Envoi de ${plural(data.outbox.sending, "message", "messages")}…`, warning: false };
  if (data.follow_ups.running > 0)
    return { text: `Relance de ${plural(data.follow_ups.running, "prospect", "prospects")}…`, warning: false };
  if (data.email.enabled && data.email.failed) return { text: "Boîte email : échec du dernier passage", warning: true };
  return null;
}

export function BackgroundTasks({ data, now, isAdmin }: { data: BackgroundActivity; now: number; isAdmin: boolean }) {
  const { email, outbox, follow_ups: followUps } = data;
  const next = email.next_run_at ? Math.round((new Date(email.next_run_at).getTime() - now) / 1000) : null;
  return (
    <section aria-label="Tâches de fond" className="flex flex-col gap-1 border-t border-separator px-1 pt-2">
      <p className="type-caption font-medium text-muted">Tâches de fond</p>
      <ul className="flex flex-col gap-1.5">
        <li className="flex items-start gap-2 type-caption text-foreground">
          {email.failed && email.enabled ? (
            <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
          ) : (
            <Mail className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">
            {!email.enabled ? (
              "Boîte email : relève désactivée"
            ) : email.phase === "receiving" ? (
              <>
                Relève de la boîte en cours <TypingDots className="text-agent" />
              </>
            ) : email.phase === "sending" ? (
              <>
                Envoi des messages validés <TypingDots className="text-agent" />
              </>
            ) : (
              <>
                Boîte relevée {relativeTime(email.last_run_at, now)}
                {next !== null && next > 0 ? ` · prochaine relève dans ${next < 60 ? `${next} s` : `${Math.round(next / 60)} min`}` : ""}
              </>
            )}
            {email.enabled && email.failed && (
              <>
                {" · "}échec au dernier passage
                {isAdmin && (
                  <>
                    {" · "}
                    <TextLink href="/integrations?c=email" className="type-caption">
                      Voir le détail
                    </TextLink>
                  </>
                )}
              </>
            )}
          </span>
        </li>
        {(outbox.waiting > 0 || outbox.sending > 0) && (
          <li className="flex items-start gap-2 type-caption text-foreground">
            <Send className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              {outbox.sending > 0 && (
                <>
                  {plural(outbox.sending, "message en cours d’envoi", "messages en cours d’envoi")}{" "}
                  <TypingDots className="text-agent" />
                  {outbox.waiting > 0 ? " · " : ""}
                </>
              )}
              {outbox.waiting > 0 && `${plural(outbox.waiting, "message validé", "messages validés")} en attente d’envoi`}
            </span>
          </li>
        )}
        {followUps.running > 0 && (
          <li className="flex items-start gap-2 type-caption text-foreground">
            <Repeat className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              {plural(followUps.running, "relance en cours", "relances en cours")} <TypingDots className="text-agent" />
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}

import { expect, test, type Page } from "@playwright/test";
import { auditA11y } from "./a11y";
import { choose } from "./select";

test.use({ timezoneId: "Europe/Paris" });

const scheduled = {
  id: 1, prospect: { id: 11, first_name: "Alice", last_name: "Martin", email: "alice@demo.example.com" },
  advisor_id: 7, advisor_name: "Nadia", start_at: "2026-10-27T09:00:00Z", end_at: "2026-10-27T10:00:00Z",
  status: "scheduled", meeting_url: "https://zoom.example/meeting-demo",
};
const cancelled = {
  ...scheduled, id: 2, advisor_id: null, advisor_name: null, status: "cancelled", meeting_url: null,
  prospect: { ...scheduled.prospect, id: 12, first_name: "Sam", last_name: "Test", email: "sam@demo.example.com" },
};
async function mockApi(page: Page, role = "ADVISOR") {
  const queries: URLSearchParams[] = [];
  const writes: string[] = [];
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    if (request.method() !== "GET" && path !== "/auth/login") writes.push(path);
    let body: unknown = { detail: "Introuvable" };
    let code = 200;
    if (path === "/auth/login") body = { access_token: "test-session" };
    else if (path === "/auth/me") body = { id: 7, username: "Nadia", role, email: "nadia@demo.example.com" };
    else if (path === "/todo") body = { items: [], total: 0, limit: 1, offset: 0, counts: {} };
    else if (path === "/advisors") body = { items: [{ id: 7, username: "Nadia" }, { id: 8, username: "Louis" }], total: 2, limit: 200, offset: 0 };
    else if (path === "/appointments") {
      queries.push(url.searchParams);
      const status = url.searchParams.get("status");
      let items = [scheduled, cancelled];
      const advisor = url.searchParams.get("advisor_id");
      if (advisor) items = items.filter(a => String(a.advisor_id) === advisor);
      if (status) items = items.filter(a => a.status === status);
      if (url.searchParams.get("demo") === "exclude") items = [];
      const offset = Number(url.searchParams.get("offset") ?? 0);
      body = { items, total: items.length ? 26 : 0, limit: 25, offset };
    } else code = 404;
    await route.fulfill({ status: code, json: body });
  });
  return { queries, writes };
}
async function open(page: Page, path = "/appointments") {
  await page.goto("/login");
  await page.getByLabel("Email ou nom").fill("nadia");
  await page.getByLabel("Mot de passe").fill("x");
  await page.getByRole("button", { name: "Se connecter" }).click();
  // Attendre la fin de la connexion (jeton enregistré, redirection) avant de naviguer.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  await page.goto(path);
}

test("conseiller : rendez-vous personnels, liens et navigation active", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await expect(page.getByRole("heading", { name: "Rendez-vous", exact: true })).toBeVisible();
  await expect(page.getByLabel("Conseiller", { exact: true })).toHaveAttribute("data-value", "me");
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await expect(list.getByRole("link", { name: "Alice Martin", exact: true })).toHaveAttribute("href", "/prospects/11");
  await expect(list.getByRole("link", { name: /Ouvrir la visio/ })).toHaveAttribute("href", scheduled.meeting_url);
  await expect(list.getByRole("link", { name: /Ouvrir la visio/ })).toHaveAttribute("rel", "noopener noreferrer");
  await expect(list.getByText("Fictif", { exact: true })).toBeVisible();
  await expect(list.locator("time").first()).toContainText("10:00");
  await expect(page.getByText(/Horaires : Europe\/Paris/)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Rendez-vous", exact: true })).toHaveAttribute("aria-current", "page");
  expect(calls.queries.at(-1)?.get("advisor_id")).toBe("7");
  expect(calls.writes).toEqual([]);
  await auditA11y(page, "rendez-vous");
});

test("filtres combinés, pagination, actualisation et retour navigateur", async ({ page }) => {
  const calls = await mockApi(page, "ADMIN");
  await open(page);
  await page.getByRole("tab", { name: "Passés", exact: true }).click();
  await choose(page.getByLabel("Conseiller", { exact: true }), "7");
  await choose(page.getByLabel("Statut", { exact: true }), "scheduled");
  await expect(page.getByText("1-25 sur 26", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page.getByText("26-26 sur 26", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Passés", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("26-26 sur 26", { exact: true })).toBeVisible();
  // Dernière requête de la liste (une autre, `limit=1`, compte tous les rendez-vous de la période : « N sur M »).
  const listQuery = () => calls.queries.filter((q) => q.get("limit") === "25").at(-1);
  for (const [key, value] of Object.entries({ when: "past", status: "scheduled", advisor_id: "7", offset: "25" })) expect(listQuery()?.get(key)).toBe(value);
  await expect(page.getByRole("status").filter({ hasText: "26 rendez-vous sur 26" })).toBeVisible();
  await expect(page.getByText("Planifié", { exact: true }).last()).toBeVisible();
  await page.getByLabel("Masquer les prospects fictifs").press("Space");
  await expect(page.getByRole("heading", { name: "Aucun rendez-vous pour cette sélection" })).toBeVisible();
  expect(listQuery()?.get("offset")).toBe("0");
  // Filtres et page dans l'adresse, sans entrée d'historique : une actualisation les conserve.
  await expect(page).toHaveURL(/demo=exclude/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Aucun rendez-vous pour cette sélection" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /0 rendez-vous/ })).toBeVisible();
  expect(calls.writes).toEqual([]);
});

test("mobile et observateur : toutes les réservations, lien absent et dates avec fuseau", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page, "VIEWER");
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await expect(list.getByText("Annulé", { exact: true })).toBeVisible();
  await expect(list.getByText("Lien visio non disponible")).toBeVisible();
  await expect(list.getByText("Conseiller : Non affecté")).toBeVisible();
  await expect(page.getByText(/Horaires :/)).toBeVisible();
  expect(calls.queries.at(-1)?.has("advisor_id")).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls.writes).toEqual([]);
});

test("erreur récupérable, page devenue vide et URL visio non navigable", async ({ page }) => {
  await mockApi(page);
  let failed = true;
  await page.route("**/api/v1/appointments?**", route => route.fulfill(failed
    ? { status: 503, json: { detail: "Consultation indisponible" } }
    : { json: { items: [], total: 1, limit: 25, offset: 25 } }));
  await open(page, "/appointments?offset=25");
  await expect(page.getByRole("alert").filter({ hasText: "Consultation indisponible" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aucun rendez-vous pour cette sélection" })).toHaveCount(0);
  failed = false;
  await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Aucun rendez-vous sur cette page" })).toBeVisible();
  await page.route("**/api/v1/appointments?**", route => route.fulfill({ json: {
    items: [{ ...scheduled, meeting_url: "javascript:alert(1)" }], total: 1, limit: 25, offset: 0,
  } }));
  await page.getByRole("button", { name: "Revenir à la première page" }).click();
  await expect(page.getByText("Lien visio non disponible")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ouvrir la visio/ })).toHaveCount(0);
});

test("toute la ligne ouvre la fiche ; « Réinitialiser » n'apparaît qu'avec un filtre actif", async ({ page }) => {
  await mockApi(page, "ADMIN");
  await open(page);
  await expect(page.getByRole("button", { name: "Réinitialiser" })).toHaveCount(0);
  await choose(page.getByLabel("Statut", { exact: true }), "scheduled");
  await expect(page).toHaveURL(/status=scheduled/);
  await page.getByRole("button", { name: "Réinitialiser" }).click();
  await expect(page).toHaveURL(/\/appointments$/);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await list.getByText("Conseiller : Nadia").click();
  // L'URL ne change qu'une fois la fiche chargée ; le serveur de dev la compile au premier accès (lent sous charge).
  await expect(page).toHaveURL(/\/prospects\/11$/, { timeout: 30_000 });
});

/** Rendez-vous à venir (dans deux jours) et terminé (hier), pour les actions du conseiller (D-60). */
function upcomingAndPast() {
  const day = 24 * 60 * 60 * 1000;
  const at = (offset: number) => new Date(Math.floor((Date.now() + offset) / 60_000) * 60_000).toISOString();
  return {
    upcoming: { ...scheduled, id: 31, start_at: at(2 * day), end_at: at(2 * day + 30 * 60_000) },
    past: {
      ...scheduled,
      id: 32,
      start_at: at(-day),
      end_at: at(-day + 30 * 60_000),
      prospect: { ...scheduled.prospect, id: 13, first_name: "Léa", last_name: "Petit" },
    },
  };
}

async function mockActions(page: Page, reply: (path: string, body: Record<string, unknown>) => { status?: number; json: unknown }) {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const { upcoming, past } = upcomingAndPast();
  await page.route("**/api/v1/appointments?**", (route) =>
    route.fulfill({ json: { items: [upcoming, past], total: 2, limit: 25, offset: 0 } }),
  );
  await page.route(/\/api\/v1\/appointments\/\d+\/(cancel|close|reschedule)$/, async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posts.push({ path, body });
    const { status = 200, json } = reply(path, body);
    await route.fulfill({ status, json });
  });
  return { posts, upcoming, past };
}

const done = (appointment: object, status: string, extra: object = {}) => ({
  appointment: { ...appointment, status, status_reason: null, status_changed_by_name: "Nadia" },
  prospect_notified: true,
  notes: [],
  ...extra,
});

test("annuler un rendez-vous à venir : motif obligatoire, effet annoncé, prospect prévenu", async ({ page }) => {
  await mockApi(page);
  const calls = await mockActions(page, () => ({
    json: done({}, "cancelled", { notes: ["Réunion Zoom à supprimer à la main (Zoom injoignable)"] }),
  }));
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  // À venir : seulement « Annuler » ; terminé : « Réalisé » et « Absent ».
  await expect(list.getByRole("button", { name: "Annuler le rendez-vous de Alice Martin" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Rendez-vous réalisé avec Alice Martin" })).toHaveCount(0);
  await expect(list.getByRole("button", { name: "Rendez-vous réalisé avec Léa Petit" })).toBeVisible();

  await list.getByRole("button", { name: "Annuler le rendez-vous de Alice Martin" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Annuler ce rendez-vous ?" });
  await expect(dialog).toContainText("reçoit un court message");
  const confirm = dialog.getByRole("button", { name: "Annuler le rendez-vous" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Motif").fill("Conseiller indisponible");
  await auditA11y(page, "rendez-vous : annulation");
  await confirm.click();

  await expect(page.getByText("Rendez-vous annulé", { exact: true })).toBeVisible();
  await expect(page.getByText(/Réunion Zoom à supprimer à la main/)).toBeVisible();
  expect(calls.posts).toEqual([{ path: "/appointments/31/cancel", body: { reason: "Conseiller indisponible" } }]);
  // La ligne n'ouvre pas la fiche quand on agit dans la fenêtre.
  await expect(page).toHaveURL(/\/appointments$/);
});

test("clôturer un rendez-vous terminé : réalisé, ou absent avec message facultatif", async ({ page }) => {
  await mockApi(page);
  const calls = await mockActions(page, (_, body) => ({
    json: done({}, body.outcome === "done" ? "done" : "no_show", { prospect_notified: body.notify_prospect !== false }),
  }));
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await list.getByRole("button", { name: "Rendez-vous réalisé avec Léa Petit" }).click();
  await expect(page.getByText("Rendez-vous réalisé", { exact: true })).toBeVisible();

  await list.getByRole("button", { name: "Léa Petit était absent" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Léa Petit était absent ?" });
  const notify = dialog.getByRole("checkbox", { name: "Écrire au prospect pour lui proposer un autre rendez-vous" });
  await expect(notify).toBeChecked();
  await notify.press("Space");
  await dialog.getByLabel("Note (facultative)").fill("Pas de connexion");
  await auditA11y(page, "rendez-vous : absence");
  await dialog.getByRole("button", { name: "Enregistrer l’absence" }).click();

  await expect(page.getByText("Absence enregistrée", { exact: true })).toBeVisible();
  expect(calls.posts).toEqual([
    { path: "/appointments/32/close", body: { outcome: "done" } },
    { path: "/appointments/32/close", body: { outcome: "no_show", reason: "Pas de connexion", notify_prospect: false } },
  ]);
  await expect(page).toHaveURL(/\/appointments$/);
});

test("refus de l'agenda : l'échec est dit sous les boutons ; un observateur ne voit aucune action", async ({ page }) => {
  await mockApi(page);
  await mockActions(page, () => ({
    status: 502,
    json: { detail: "Annulation impossible dans l'agenda, rien n'a changé : Google Calendar : suppression refusée (403)" },
  }));
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await list.getByRole("button", { name: "Annuler le rendez-vous de Alice Martin" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Annuler ce rendez-vous ?" });
  await dialog.getByLabel("Motif").fill("Test");
  await dialog.getByRole("button", { name: "Annuler le rendez-vous" }).click();
  await expect(list.getByRole("alert").filter({ hasText: "Rendez-vous non annulé : Annulation impossible dans l'agenda" })).toBeVisible();
  await auditA11y(page, "rendez-vous : refus de l'agenda");
});

test("observateur : consultation seule, sans bouton d'action", async ({ page }) => {
  await mockApi(page, "VIEWER");
  await mockActions(page, () => ({ json: {} }));
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await expect(list.getByRole("link", { name: "Léa Petit", exact: true })).toBeVisible();
  await expect(list.getByRole("button")).toHaveCount(0);
});

test("déplacer un rendez-vous à venir : seuls les créneaux libres sont proposés, le prospect reçoit la nouvelle heure", async ({
  page,
}) => {
  await mockApi(page);
  const { upcoming } = upcomingAndPast();
  const day = 24 * 60 * 60 * 1000;
  const slot = (offset: number) => {
    const start = new Date(Math.floor((Date.now() + offset) / 3_600_000) * 3_600_000);
    return { start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60_000).toISOString() };
  };
  const free = [slot(3 * day), slot(3 * day + 3_600_000)];
  let slotReads = 0;
  await page.route(/\/api\/v1\/appointments\/31\/slots$/, (route) => {
    slotReads += 1;
    return route.fulfill({ json: { items: free, timezone: "Europe/Paris" } });
  });
  const calls = await mockActions(page, (_, body) => ({
    json: done({ ...upcoming, start_at: body.start_at, end_at: body.end_at }, "scheduled"),
  }));
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  // L'agenda n'est interrogé qu'à l'ouverture de la fenêtre.
  expect(slotReads).toBe(0);
  await list.getByRole("button", { name: "Déplacer le rendez-vous de Alice Martin" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Déplacer ce rendez-vous" });
  await expect(dialog).toContainText("le lien ne change pas");
  const confirm = dialog.getByRole("button", { name: "Déplacer le rendez-vous" });
  await expect(confirm).toBeDisabled();
  await choose(dialog.getByLabel("Nouveau créneau", { exact: true }), free[1].start_at);
  await dialog.getByLabel("Note (facultative)").fill("Demande du prospect");
  await auditA11y(page, "rendez-vous : déplacement");
  await confirm.click();

  await expect(page.getByText(/^Rendez-vous déplacé au /)).toBeVisible();
  expect(calls.posts).toEqual([
    { path: "/appointments/31/reschedule", body: { ...free[1], reason: "Demande du prospect" } },
  ]);
  expect(slotReads).toBe(1);
  await expect(page).toHaveURL(/\/appointments$/);
});

test("déplacer : agenda injoignable ou aucun créneau libre, c'est dit dans la fenêtre", async ({ page }) => {
  await mockApi(page);
  await mockActions(page, () => ({ json: {} }));
  let fail = true;
  await page.route(/\/api\/v1\/appointments\/31\/slots$/, (route) =>
    route.fulfill(
      fail
        ? { status: 502, json: { detail: "Créneaux indisponibles : Google Calendar injoignable (ConnectTimeout)" } }
        : { json: { items: [], timezone: "Europe/Paris" } },
    ),
  );
  await open(page);
  const list = page.getByRole("list", { name: "Rendez-vous enregistrés" });
  await list.getByRole("button", { name: "Déplacer le rendez-vous de Alice Martin" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Déplacer ce rendez-vous" });
  await expect(dialog.getByRole("alert").filter({ hasText: "Créneaux indisponibles" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Déplacer le rendez-vous" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Retour" }).click();
  fail = false;
  await list.getByRole("button", { name: "Déplacer le rendez-vous de Alice Martin" }).click();
  await expect(dialog.getByText("Aucun créneau libre dans l’agenda du conseiller pour le moment.")).toBeVisible();
  await auditA11y(page, "rendez-vous : aucun créneau");
});

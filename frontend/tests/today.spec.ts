import { expect, test, type Page } from "@playwright/test";
import { auditA11y } from "./a11y";

const summary = {
  agent_mode: "assisted",
  hot_prospects: [
    {
      id: 5,
      name: "Sophie Merlin",
      email: "sophie@acme-corp.com",
      stage: "qualified",
      level: "very_hot",
      total_score: 88,
      campaign_id: 3,
      campaign_name: "eBIHAR",
    },
  ],
  activity: {
    hours: 24,
    prospects_analysed: 24,
    drafts_generated: 3,
    sent_after_validation: 2,
    sent_without_validation: 0,
    escalations: 1,
    errors: 1,
  },
  follow_ups: [
    {
      id: 1,
      prospect_id: 7,
      prospect_name: "Marie Dupont",
      scheduled_at: "2026-10-27T09:00:00Z",
      reason: "Relance J+7",
    },
  ],
  follow_ups_total: 3,
  funnel_days: 30,
  funnel: { new: 20, in_conversation: 10, qualified: 4, converted: 1 },
  leads: 35,
};

async function mockApi(
  page: Page,
  opts: { fail?: boolean; incident?: boolean; role?: string } = {},
) {
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/v1", "");
    let body: unknown = { detail: "Introuvable" };
    let code = 200;
    if (path === "/auth/login") body = { access_token: "t" };
    else if (path === "/auth/me")
      body = {
        id: 1,
        username: "nadia.cisse",
        role: opts.role ?? "ADMIN",
        email: "n@example.com",
      };
    else if (path === "/dashboard/summary") {
      if (opts.fail) {
        code = 500;
        body = { detail: "Erreur interne du serveur", request_id: "a1b2c3d4e5f60718" };
      } else body = summary;
    } else if (path === "/follow-ups") {
      body = {
        items: [
          {
            id: 1,
            prospect_id: 7,
            prospect_name: "Marie Dupont",
            channel: "email",
            scheduled_at: "2026-10-27T09:00:00Z",
            expected_at: "2026-10-27T09:00:00Z",
            reason: "Relance J+7",
          },
        ],
        total: 3,
        limit: 5,
        offset: 0,
      };
    } else if (path === "/appointments") {
      body = {
        items: [
          {
            id: 9,
            prospect: { id: 5, first_name: "Sophie", last_name: "Merlin", email: "sophie@example.com" },
            advisor_id: 1,
            advisor_name: "nadia.cisse",
            start_at: "2030-11-20T13:00:00Z",
            end_at: "2030-11-20T14:00:00Z",
            status: "scheduled",
            meeting_url: "https://zoom.example/9",
          },
        ],
        total: 3,
        limit: 5,
        offset: 0,
      };
    } else if (path === "/todo") {
      const kind = url.searchParams.get("kind");
      body =
        kind === "incident"
          ? {
              items: opts.incident
                ? [
                    {
                      id: "incident:1",
                      kind: "incident",
                      title: "Webhook du formulaire en échec depuis 09:04",
                      detail: "Aucun lead reçu depuis 6 h.",
                    },
                  ]
                : [],
              total: opts.incident ? 1 : 0,
              limit: 1,
              offset: 0,
              counts: {},
            }
          : {
              items: [
                {
                  id: "validation:42",
                  kind: "validation",
                  priority: "high",
                  conversation_id: "c-42",
                  prospect: {
                    id: 42,
                    first_name: "Marie",
                    last_name: "Martin",
                    email: "marie@example.com",
                  },
                  channel: "email",
                  title: "Réponse à relire",
                  detail: "La réponse attend votre validation.",
                  created_at: "2026-10-29T09:00:00Z",
                  draft: null,
                  handoff: null,
                  recommendation: null,
                },
              ],
              total: 5,
              limit: 1,
              offset: 0,
              counts: { validation: 2, escalation: 1, kb_gap: 1, incident: 1 },
            };
    } else if (path === "/agent/mode") body = { mode: "assisted" };
    else code = 404;
    await route.fulfill({ status: code, json: body });
  });
}

async function open(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email ou nom").fill("nadia");
  await page.getByLabel("Mot de passe").fill("x");
  await page.getByRole("button", { name: "Se connecter" }).click();
  // Attendre la fin de la connexion (jeton enregistré, redirection) avant de naviguer.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  await page.goto("/");
}

test("accueil : une famille ouvre la file sur son filtre réel", async ({
  page,
}) => {
  await mockApi(page);
  await open(page);
  const request = page.waitForRequest(
    (r) =>
      new URL(r.url()).pathname.endsWith("/todo") &&
      new URL(r.url()).searchParams.get("kind") === "validation",
  );
  // L'outil de test a son entrée de menu (NAV-02), mais aucun raccourci dans le contenu de l'accueil.
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).locator('a[href="/simulator"]')).toHaveCount(1);
  await expect(page.getByRole("main").locator('a[href="/simulator"]')).toHaveCount(0);
  await page.getByRole("navigation", { name: "Répartition de la file" }).getByRole("link", { name: "2 validations" }).click();
  await request;
  await expect(page).toHaveURL(/\/todo\?kind=validation$/);
  await expect(
    page.getByRole("button", { name: "Brouillons à valider (2)", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Tout (5)", exact: true }).click();
  await expect(page).toHaveURL(/\/todo$/);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Tout (5)", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await auditA11y(page, "accueil");
});

test("accueil : salutation, répartition de la file, signaux forts, activité, relances et lien vers le tableau de bord", async ({
  page,
}) => {
  await mockApi(page);
  await open(page);
  await expect(
    page.getByRole("heading", { name: "Bonjour Nadia" }),
  ).toBeVisible();
  // Le nombre d'éléments à traiter n'est que dans la barre du haut (UX-08) : la page donne la répartition.
  await expect(page.getByRole("link", { name: "5 à traiter" })).toBeVisible();
  await expect(page.getByRole("main").getByText(/vous attend/)).toHaveCount(0);
  const next = page.getByRole("region", { name: "Prochaine action" });
  await expect(next.getByText("Relire une réponse")).toBeVisible();
  await expect(next.getByText(/Marie Martin/)).toBeVisible();
  await expect(
    next.getByRole("link", { name: "Traiter maintenant" }),
  ).toHaveAttribute("href", "/todo?id=validation%3A42");
  const split = page.getByRole("navigation", { name: "Répartition de la file" });
  await expect(split.getByRole("link")).toHaveText(["2 validations", "1 escalade", "1 question sans réponse", "1 incident"]);
  await expect(split.getByRole("link", { name: "1 escalade" })).toHaveAttribute("href", "/todo?kind=escalation");
  const hot = page.getByRole("region", { name: "Prospects à fort signal" });
  await expect(
    hot.getByRole("link", { name: /Sophie Merlin/ }),
  ).toHaveAttribute("href", "/prospects/5");
  await expect(hot.getByText("Très chaud")).toBeVisible();
  const activity = page.getByRole("region", { name: "Activité de l’agent" });
  await expect(activity.getByText("prospects analysés")).toBeVisible();
  await expect(
    activity.getByText("L’agent n’a envoyé aucun message sans validation."),
  ).toBeVisible();
  // Relances repliées : elles s'ouvrent au besoin.
  const follow = page.getByRole("region", { name: "Relances programmées" });
  await expect(follow.getByText("Marie Dupont")).toBeHidden();
  await follow.getByRole("button", { name: "Relances programmées (3)" }).click();
  await expect(follow.getByText("Marie Dupont")).toBeVisible();
  await expect(follow.getByRole("button", { name: "Afficher 2 relances de plus (2 restantes)" })).toBeVisible();
  await expect(follow.getByRole("button", { name: "Décaler la relance de Marie Dupont" })).toBeVisible();
  // L'entonnoir est dans le Tableau de bord (UX-09).
  await expect(page.getByRole("region", { name: "Entonnoir" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /voir le tableau de bord/ })).toHaveAttribute("href", "/dashboard");
});

test("accueil : incident en bandeau avec lien de diagnostic", async ({
  page,
}) => {
  await mockApi(page, { incident: true });
  await open(page);
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "Webhook du formulaire" });
  await expect(alert).toBeVisible();
  await expect(
    alert.getByRole("link", { name: "Diagnostiquer" }),
  ).toHaveAttribute("href", /\/todo\?id=incident/);
});

test("accueil : panne de l'API, message clair et nouvelle tentative", async ({
  page,
}) => {
  await mockApi(page, { fail: true });
  await open(page);
  await expect(
    page.getByRole("alert").filter({
      hasText: "Le serveur a rencontré une erreur",
    }),
  ).toBeVisible();
  // Référence à transmettre à l'administrateur (AUDIT-API-002).
  await expect(page.getByRole("alert").filter({ hasText: "référence a1b2c3d4e5f60718" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
});

test("accueil mobile : la priorité reste lisible sans débordement", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await open(page);
  const next = page.getByRole("region", { name: "Prochaine action" });
  await expect(next.getByText("Relire une réponse")).toBeVisible();
  await expect(
    next.getByRole("link", { name: "Traiter maintenant" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await auditA11y(page, "accueil mobile");
});

test("accueil : prochains rendez-vous, lien visio et accès à la liste complète", async ({ page }) => {
  await mockApi(page, { role: "ADVISOR" });
  const queries: URLSearchParams[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/appointments")) queries.push(new URL(r.url()).searchParams);
  });
  await open(page);
  const panel = page.getByRole("region", { name: "Prochains rendez-vous" });
  await expect(panel.getByRole("link", { name: "Sophie Merlin", exact: true })).toHaveAttribute("href", "/prospects/5");
  await expect(panel.getByRole("link", { name: /Ouvrir la visio/ })).toHaveAttribute("href", "https://zoom.example/9");
  await expect(panel.getByText("Planifié", { exact: true })).toBeVisible();
  await expect(panel.getByText("+ 2 autre(s) rendez-vous à venir.")).toBeVisible();
  await expect(panel.getByRole("link", { name: "Tous les rendez-vous" })).toHaveAttribute("href", "/appointments");
  expect(queries.at(-1)?.get("when")).toBe("upcoming");
  expect(queries.at(-1)?.get("advisor_id")).toBe("1");
  await auditA11y(page, "accueil, prochains rendez-vous");
});

test("accueil : la file n'est lue qu'une fois au chargement (barre du haut et page)", async ({ page }) => {
  await mockApi(page);
  const reads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/api/v1/todo") && url.search === "?limit=1") reads.push(url.search);
  });
  // Chargement isolé (session déjà ouverte côté API simulée) : seules ses requêtes sont comptées.
  await page.goto("/");
  await expect(page.getByRole("link", { name: "5 à traiter" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Relire une réponse" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(reads).toHaveLength(1);
});

test("accueil mobile : rendez-vous lisibles en entier, sans troncature", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, { role: "ADVISOR" });
  await open(page);
  const panel = page.getByRole("region", { name: "Prochains rendez-vous" });
  const name = panel.getByRole("link", { name: "Sophie Merlin", exact: true });
  const status = panel.getByText("Planifié", { exact: true });
  await expect(name).toBeVisible();
  await expect(status).toBeVisible();
  // Ni le nom ni le statut ne sont coupés (UX-05).
  for (const el of [name, status]) expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("accueil à 1440 × 900 : l'essentiel tient dans le premier écran", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page, { role: "ADVISOR" });
  await open(page);
  await expect(page.getByRole("region", { name: "Prochaine action" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("navigation", { name: "Répartition de la file" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("region", { name: "Prochains rendez-vous" }).getByRole("link", { name: "Sophie Merlin", exact: true })).toBeInViewport();
  await expect(page.getByRole("region", { name: "Prospects à fort signal" }).getByRole("link").first()).toBeInViewport();
  await expect(page.getByText("L’agent n’a envoyé aucun message sans validation.")).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("accueil : un prospect fictif porte la pastille « Fictif » dans les signaux forts et les rendez-vous (règle 40)", async ({ page }) => {
  await mockApi(page);
  const demo = "camille.demo@demo.example.com";
  await page.route("**/api/v1/dashboard/summary", (route) =>
    route.fulfill({ json: { ...summary, hot_prospects: [{ ...summary.hot_prospects[0], email: demo }] } }),
  );
  await page.route(/\/api\/v1\/appointments\?/, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 9,
            prospect: { id: 5, first_name: "Sophie", last_name: "Merlin", email: demo },
            advisor_id: 1,
            advisor_name: "nadia.cisse",
            start_at: "2030-11-20T13:00:00Z",
            end_at: "2030-11-20T14:00:00Z",
            status: "scheduled",
            meeting_url: "https://zoom.example/9",
          },
        ],
        total: 1,
        limit: 5,
        offset: 0,
      },
    }),
  );
  await open(page);
  await expect(page.getByRole("heading", { name: "Prochains rendez-vous" })).toBeVisible();
  await expect(page.getByText("Fictif", { exact: true })).toHaveCount(2);
  await auditA11y(page, "accueil : données fictives");
});

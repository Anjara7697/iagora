import { expect, test, type Page } from "@playwright/test";
import { auditA11y } from "./a11y";
import { choose } from "./select";

const current = {
  llm_provider: "gemini",
  llm_model: "gemini-2.5-flash",
  llm_fallback_model: "",
  llm_temperature: 0.3,
  agent_auto_reply: true,
  follow_up_window_start_hour: 8,
  follow_up_window_end_hour: 19,
  follow_up_weekdays_only: true,
  follow_up_max_per_silence: 3,
  agent_meeting_min_score: 50,
  agent_nurture_max_score: 24,
  agent_min_confidence: 0.5,
  agent_extra_terms: "",
  advisor_alerts_enabled: true,
  advisor_alerts_digest_hour: 8,
  console_url: "",
  email_footer: "Répondez STOP.",
  email_ai_notice: "Ce message a été rédigé par un assistant virtuel (IA).",
  email_ai_notice_reviewed:
    "Message préparé avec l'aide d'un assistant IA et relu par un conseiller.",
  email_brand_name: "DATUM Academy",
  email_brand_color: "#1f4fd8",
  email_logo_url: "",
  email_header_image_url: "",
  email_header_tagline: "",
  email_signature_team: "",
  email_signature_org: "",
  email_contact_email: "",
  email_postal_address: "",
  email_social_links: "",
  email_create_unknown_senders: true,
  email_poll_seconds: 60,
  calendar_timezone: "Europe/Paris",
  calendar_work_days: "1,2,3,4,5",
  calendar_work_start_hour: 9,
  calendar_work_end_hour: 18,
  calendar_slot_minutes: 30,
  calendar_min_notice_hours: 4,
  calendar_horizon_days: 14,
  calendar_buffer_minutes: 0,
  source: "env",
  gemini_api_key_set: true,
  openai_api_key_set: false,
  embedding_model: "gemini/gemini-embedding-001",
};

async function mockApi(
  page: Page,
  calls: unknown[],
  role = "ADMIN",
  opts: { source?: string; failLoad?: () => boolean; llmFails?: boolean; bannerFails?: boolean } = {},
) {
  let banner = false;
  let llmPrices: Record<string, unknown> = { prices: {}, updated_by: null, updated_at: null };
  let houseRules = {
    style: "Phrases courtes.\nParler de « parcours » plutôt que de « cursus ».",
    banned: ["n’hésitez pas"],
    version: 2,
    updated_by: 1,
    updated_at: "2026-11-24T10:00:00Z",
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    let body: unknown = { detail: "Introuvable" };
    let code = 200;
    if (path === "/auth/login") body = { access_token: "t" };
    else if (path === "/auth/me")
      body = { id: 1, username: "admin", email: "a@example.com", role };
    else if (path === "/settings" && request.method() === "GET" && opts.failLoad?.()) {
      code = 503;
      body = { detail: "Base indisponible" };
    } else if (path === "/settings" && request.method() === "DELETE") {
      calls.push({ reset: true });
      await route.fulfill({ status: 204, body: "" });
      return;
    } else if (path === "/settings" && request.method() === "PUT") {
      calls.push({ put: request.postDataJSON() });
      await route.fulfill({ status: 204, body: "" });
      return;
    } else if (path === "/settings") body = { ...current, source: opts.source ?? current.source };
    else if (path === "/settings/llm/test") {
      calls.push({ test: request.postDataJSON() });
      body = opts.llmFails
        ? { ok: false, model: "gemini-2.5-flash", detail: "clé refusée" }
        : { ok: true, model: "gemini-2.5-flash", detail: "ok" };
    } else if (path === "/settings/email/banner") {
      // Bandeau chargé (D-41) : absent jusqu'à l'envoi d'une image, puis renvoyé tel quel.
      if (request.method() === "PUT") {
        calls.push({ banner: request.headers()["content-type"] ?? "" });
        banner = true;
        await route.fulfill({ status: 204, body: "" });
        return;
      }
      if (request.method() === "DELETE") {
        calls.push({ banner: "DELETE" });
        banner = false;
        await route.fulfill({ status: 204, body: "" });
        return;
      }
      if (opts.bannerFails) {
        await route.fulfill({ status: 503, json: { detail: "Base indisponible" } });
        return;
      }
      if (banner) {
        await route.fulfill({ status: 200, contentType: "image/png", body: PNG });
        return;
      }
      code = 404;
    } else if (path === "/settings/house-rules" && request.method() === "PUT") {
      const sent = request.postDataJSON();
      calls.push({ houseRules: sent });
      houseRules = { ...sent, version: houseRules.version + 1, updated_by: 1, updated_at: "2026-11-25T14:00:00Z" };
      body = houseRules;
    } else if (path === "/settings/house-rules") body = houseRules;
    else if (path === "/settings/llm-prices" && request.method() === "PUT") {
      const sent = request.postDataJSON();
      calls.push({ llmPrices: sent });
      llmPrices = { ...sent, updated_by: 1, updated_at: "2026-12-01T10:00:00Z" };
      body = llmPrices;
    } else if (path === "/settings/llm-prices") body = llmPrices;
    else if (path === "/analytics/llm-usage")
      body = {
        days: 90, runs: 40, replies: 30, calls: 80, failed: 1, without_tokens: 0, input_tokens: 120000, output_tokens: 9000,
        cost: null, cost_per_reply: null, per_day: [],
        models: [
          { model: "gemini-3.5-flash-lite", calls: 79, failed: 1, input_tokens: 120000, output_tokens: 9000, without_tokens: 0, priced: false, cost: null },
        ],
      };
    else if (path === "/settings/house-rules/history")
      body = [
        houseRules,
        { style: "Ton chaleureux.", banned: [], version: 1, updated_by: 1, updated_at: "2026-11-20T09:00:00Z" },
      ];
    else if (path === "/analytics")
      body = {
        reject_reasons: [
          { reason: "Trop long", count: 4 },
          { reason: "Trop familier, pas notre ton", count: 2 },
        ],
      };
    else if (path === "/settings/email/preview") {
      calls.push({ preview: request.postDataJSON() });
      body = { html: "<p>Exemple IAGORA</p>", text: "Exemple" };
    } else if (path === "/todo")
      body = { items: [], total: 0, limit: 1, offset: 0, counts: {} };
    else if (path === "/agent/mode") body = { mode: "assisted" };
    else code = 404;
    await route.fulfill({ status: code, json: body });
  });
}

/** Image PNG minimale (1 × 1 pixel transparent). */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

/** Affiche une catégorie de paramètres depuis la navigation latérale. */
async function goSection(page: Page, name: string) {
  const link = page.getByRole("navigation", { name: "Catégories de paramètres" }).getByRole("link", { name: new RegExp(`^${name}`) });
  await link.click();
  // La section change à la fin de la navigation : attendre qu'elle soit la section en cours avant d'agir.
  await expect(link).toHaveAttribute("aria-current", "page");
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email ou nom").fill("admin");
  await page.getByLabel("Mot de passe").fill("x");
  await page.getByRole("button", { name: "Se connecter" }).click();
  // Attendre la fin de la connexion (jeton enregistré, redirection) avant de naviguer.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

test("régler le modèle de secours, tester puis enregistrer", async ({
  page,
}) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings");
  const ia = page.getByRole("region", { name: "Intelligence artificielle" });
  await ia
    .getByLabel("Modèle de secours (si le principal est saturé)")
    .fill("gemini-2.5-flash-lite");
  await ia.getByLabel("Clé d’API Gemini").fill("AIza-nouvelle");
  await ia.getByRole("button", { name: "Tester le modèle" }).click();
  await expect(ia.getByLabel("Résultat du test du modèle")).toContainText(
    "gemini-2.5-flash répond",
  );
  await goSection(page, "Rendez-vous");
  const slots = page.getByRole("region", {
    name: "Disponibilités des rendez-vous",
  });
  await slots.getByRole("button", { name: "Sam", exact: true }).click();
  await slots.getByLabel("Début de journée (heure)").fill("10");
  await page
    .getByRole("button", { name: "Enregistrer les paramètres" })
    .click();
  // Règle 11 : le succès est confirmé par un Toast.
  await expect(page.getByRole("alert").or(page.getByRole("status")).filter({ hasText: "Paramètres enregistrés" })).toBeVisible();
  const put = calls.find((c) => (c as { put?: unknown }).put) as {
    put: Record<string, unknown>;
  };
  expect(put.put).toMatchObject({
    llm_fallback_model: "gemini-2.5-flash-lite",
    gemini_api_key: "AIza-nouvelle",
    calendar_work_days: "1,2,3,4,5,6",
    calendar_work_start_hour: 10,
  });
  expect(put.put).not.toHaveProperty("gemini_api_key_set");
  await auditA11y(page, "paramètres");
});

test("régler la mise en page des emails et voir un aperçu", async ({
  page,
}) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings");
  await goSection(page, "Emails");
  const emails = page.getByRole("region", { name: "Emails" });
  const notice = emails.getByLabel("Mention IA, message relu par un conseiller");
  await expect(notice).toHaveValue(/relu par un conseiller/);
  await notice.fill("Message préparé par notre assistant IA et relu par l’équipe.");
  await expect(
    emails.getByLabel("Mention IA, message envoyé sans relecture"),
  ).toHaveValue(/assistant virtuel/);
  await emails.getByLabel("Nom affiché en tête d’email").fill("École test");
  // ColorPicker HeroUI : le bouton ouvre le sélecteur, le code se saisit dans son champ.
  await emails.getByRole("button", { name: /^Couleur principale des emails : #1f4fd8/ }).click();
  const hex = page.getByRole("textbox", { name: "Couleur principale des emails : code hexadécimal" });
  await hex.fill("#0a7a4b");
  await hex.press("Enter");
  await page.keyboard.press("Escape");
  await expect(emails.getByRole("button", { name: /^Couleur principale des emails : #0a7a4b/ })).toBeVisible();
  await emails
    .getByLabel("Logo (adresse https, facultatif)")
    .fill("https://exemple.test/logo.png");
  // Design DATUM (D-40) : phrase d'accroche, signature et liens du pied.
  await emails.getByLabel("Phrase d’accroche du bandeau").fill("Nous ouvrons la voie aux leaders IT de demain");
  await emails.getByLabel("Signature : équipe").fill("L’équipe admissions");
  await emails.getByLabel("Liens du pied d’email").fill("LinkedIn | https://linkedin.example/datum");
  await emails.getByRole("button", { name: "Voir un exemple d’email" }).click();
  await expect(
    page
      .frameLocator("iframe[title='Aperçu de l’email']")
      .getByText("Exemple IAGORA"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Enregistrer les paramètres" })
    .click();
  await expect(page.getByText(/Paramètres enregistrés/)).toBeVisible();
  const put = calls.find((c) => (c as { put?: unknown }).put) as {
    put: Record<string, unknown>;
  };
  expect(put.put).toMatchObject({
    email_ai_notice_reviewed: "Message préparé par notre assistant IA et relu par l’équipe.",
    email_brand_name: "École test",
    email_brand_color: "#0a7a4b",
    email_logo_url: "https://exemple.test/logo.png",
    email_header_tagline: "Nous ouvrons la voie aux leaders IT de demain",
    email_signature_team: "L’équipe admissions",
    email_social_links: "LinkedIn | https://linkedin.example/datum",
  });
  // L'aperçu d'email est un document isolé (iframe sans script), hors de l'interface.
  await auditA11y(page, "paramètres (emails)", [".email-preview"]);
});

test("l’observateur n’accède pas aux paramètres", async ({ page }) => {
  await mockApi(page, [], "VIEWER");
  await login(page);
  await page.goto("/settings");
  await expect(page.getByText("réservée aux administrateurs")).toBeVisible();
});

test.describe("navigation du simulateur", () => {
  const enabled = process.env.NEXT_PUBLIC_ENABLE_SIMULATOR !== "false";
  for (const role of ["ADMIN", "ADVISOR", "VIEWER"]) {
    test(`${role} : accès à l’espace de test selon le rôle et l’environnement`, async ({
      page,
    }) => {
      await mockApi(page, [], role);
      const adminRequests: string[] = [];
      const mutations: string[] = [];
      page.on("request", (r) => {
        const path = new URL(r.url()).pathname;
        if (path === "/api/v1/settings") adminRequests.push(r.method());
        if (
          path.startsWith("/api/v1/") &&
          r.method() !== "GET" &&
          !path.endsWith("/auth/login")
        )
          mutations.push(path);
      });
      await login(page);
      await page.goto("/settings");
      const allowed = enabled && role !== "VIEWER";
      const nav = page.getByRole("navigation", {
        name: "Navigation principale",
      });
      // Entrée « Simulateur » dans le menu (NAV-02) quand l'outil est activé et permis au rôle.
      await expect(nav.locator('a[href="/simulator"]')).toHaveCount(allowed ? 1 : 0);
      if (role === "ADMIN" || allowed)
        await expect(
          nav.getByRole("link", { name: "Paramètres", exact: true }),
        ).toBeVisible();
      else
        await expect(
          nav.getByRole("link", { name: "Paramètres", exact: true }),
        ).toHaveCount(0);
      if (allowed) {
        await page
          .getByRole("link", {
            name: /Ouvrir l’espace de test|Tests et démonstration/,
          })
          .first()
          .click();
        await expect(page).toHaveURL(/\/settings\/testing$/);
        await expect(
          page.getByRole("heading", {
            name: "Tests et démonstration",
            exact: true,
          }),
        ).toBeVisible();
        await page.getByRole("link", { name: "Ouvrir le simulateur" }).click();
        await expect(page).toHaveURL(/\/simulator$/);
        await expect(
          page.getByRole("status", { name: "Mode du simulateur" }),
        ).toContainText("données fictives");
      } else {
        await expect(
          page.getByRole("link", { name: "Ouvrir l’espace de test" }),
        ).toHaveCount(0);
        await page.goto("/settings/testing");
        await expect(
          page.getByRole("link", { name: "Ouvrir le simulateur" }),
        ).toHaveCount(0);
        await page.goto("/simulator");
        await expect(
          page.getByRole("button", { name: "Créer un prospect fictif" }),
        ).toHaveCount(0);
        await expect(
          page.getByText(
            enabled
              ? "Le simulateur est réservé aux conseillers et aux administrateurs."
              : "Le simulateur est désactivé sur cet environnement.",
          ),
        ).toBeVisible();
      }
      if (role !== "ADMIN") {
        expect(adminRequests).toHaveLength(0);
        await expect(
          page.getByRole("region", {
            name: "Intelligence artificielle",
            exact: true,
          }),
        ).toHaveCount(0);
      }
      expect(mutations).toHaveLength(0);
    });
  }
});

test("les réglages modifiés doivent être enregistrés avant l’essai", async ({
  page,
}) => {
  await mockApi(page, []);
  await login(page);
  await page.goto("/settings");
  await goSection(page, "Réponses et relances");
  const agent = page.getByRole("region", {
    name: "Réponses et relances",
    exact: true,
  });
  await expect(
    agent.getByRole("link", { name: "Tester les réglages enregistrés" }),
  ).toHaveAttribute("href", "/simulator");
  await goSection(page, "Intelligence artificielle");
  await page
    .getByRole("region", { name: "Intelligence artificielle" })
    .getByLabel("Modèle principal", { exact: true })
    .fill("autre-modele");
  await goSection(page, "Réponses et relances");
  await expect(
    agent.getByRole("button", {
      name: "Tester les réglages enregistrés",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    agent.getByRole("link", { name: "Tester les réglages enregistrés" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Enregistrer les paramètres", exact: true })
    .click();
  await expect(
    agent.getByRole("link", { name: "Tester les réglages enregistrés" }),
  ).toBeVisible();
});

test("les paramètres s'affichent par catégorie, sans perdre les saisies", async ({
  page,
}) => {
  await mockApi(page, []);
  await login(page);
  await page.goto("/settings");
  const ia = page.getByRole("region", { name: "Intelligence artificielle" });
  const emails = page.getByRole("region", { name: "Emails" });
  const nav = page.getByRole("navigation", {
    name: "Catégories de paramètres",
  });
  // Une seule catégorie à la fois ; la première par défaut.
  await expect(ia).toBeVisible();
  await expect(emails).toBeHidden();
  await expect(
    nav.getByRole("link", { name: /^Intelligence artificielle/ }),
  ).toHaveAttribute("aria-current", "page");

  await ia.getByLabel("Modèle principal", { exact: true }).fill("modele-x");
  await goSection(page, "Emails");
  await expect(page).toHaveURL(/section=emails/);
  await expect(emails).toBeVisible();
  await expect(ia).toBeHidden();
  await goSection(page, "Intelligence artificielle");
  await expect(ia.getByLabel("Modèle principal", { exact: true })).toHaveValue(
    "modele-x",
  );
  // La barre d'enregistrement reste commune à toutes les catégories.
  await expect(page.getByText("Modifications non enregistrées")).toBeVisible();
  await goSection(page, "Rendez-vous");
  await expect(
    page.getByRole("button", { name: "Enregistrer les paramètres" }),
  ).toBeVisible();

  // Un lien direct ouvre la bonne catégorie ; une valeur inconnue retombe sur la première.
  // `?section=agent` garde son adresse (D-64) : la section s'appelle désormais « Réponses et relances ».
  await page.goto("/settings?section=agent");
  await expect(
    page.getByRole("region", { name: "Réponses et relances" }),
  ).toBeVisible();
  await page.goto("/settings?section=inconnue");
  await expect(
    page.getByRole("region", { name: "Intelligence artificielle" }),
  ).toBeVisible();
});

test("paramètres sur mobile : catégorie choisie dans une liste, sans défilement horizontal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, []);
  await login(page);
  await page.goto("/settings");
  await choose(page.getByLabel("Catégorie", { exact: true }), "emails");
  await expect(page).toHaveURL(/section=emails/);
  await expect(page.getByRole("region", { name: "Emails" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("quitter Paramètres par le menu avec une modification non enregistrée demande confirmation", async ({
  page,
}) => {
  await mockApi(page, []);
  await login(page);
  await page.goto("/settings");
  const ia = page.getByRole("region", { name: "Intelligence artificielle" });
  await ia.getByLabel("Modèle de secours (si le principal est saturé)").fill("gemini-2.5-flash-lite");
  const menu = page.getByRole("navigation", { name: "Navigation principale" });
  // AUDIT-FE-001 : le menu latéral ne fait plus perdre la saisie sans prévenir.
  await menu.getByRole("link", { name: "Rendez-vous", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "Abandonner les modifications ?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Continuer la saisie" }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(ia.getByLabel("Modèle de secours (si le principal est saturé)")).toHaveValue("gemini-2.5-flash-lite");
  await menu.getByRole("link", { name: "Rendez-vous", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Abandonner les modifications ?" }).getByRole("button", { name: "Abandonner" }).click();
  await expect(page).toHaveURL(/\/appointments/);
});

test("revenir aux valeurs du serveur demande confirmation", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls, "ADMIN", { source: "console" });
  await login(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Revenir aux valeurs du serveur" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Revenir aux valeurs du serveur ?" });
  await expect(confirm).toContainText("clés d’API comprises");
  await confirm.getByRole("button", { name: "Annuler" }).click();
  expect(calls).toHaveLength(0);
  await page.getByRole("button", { name: "Revenir aux valeurs du serveur" }).click();
  await page
    .getByRole("alertdialog", { name: "Revenir aux valeurs du serveur ?" })
    .getByRole("button", { name: "Revenir aux valeurs du serveur" })
    .click();
  await expect(page.getByText("Valeurs du serveur rétablies")).toBeVisible();
  expect(calls).toEqual([{ reset: true }]);
});

test("chargement en échec : message clair et nouvel essai ; test du modèle refusé", async ({ page }) => {
  let fail = true;
  await mockApi(page, [], "ADMIN", { failLoad: () => fail, llmFails: true });
  await login(page);
  await page.goto("/settings");
  const error = page.getByRole("alert").filter({ hasText: "Chargement des paramètres impossible : Base indisponible" });
  await expect(error).toBeVisible();
  await auditA11y(page, "paramètres (erreur de chargement)");
  fail = false;
  await error.getByRole("button", { name: "Réessayer" }).click();
  const ia = page.getByRole("region", { name: "Intelligence artificielle" });
  await ia.getByRole("button", { name: "Tester le modèle" }).click();
  await expect(ia.getByLabel("Résultat du test du modèle")).toContainText("Le modèle ne répond pas : clé refusée");
});

test("les seuils de décision de l’agent se règlent dans Seuils et garde-fous (D-64)", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings?section=seuils");
  const agent = page.getByRole("region", { name: "Seuils et garde-fous" });
  await expect(agent.getByText(/Valeurs du cahier des charges par défaut/)).toBeVisible();
  await agent.getByLabel("Score à partir duquel proposer un rendez-vous").fill("40");
  await agent.getByLabel("Termes qui engagent l’école (en plus de la liste intégrée)").fill("Pass Transition");
  await page.getByRole("button", { name: "Enregistrer les paramètres" }).click();
  await expect(page.getByText("Paramètres enregistrés", { exact: true })).toBeVisible();
  const put = calls.find((c) => (c as { put?: unknown }).put) as { put: Record<string, unknown> };
  expect(put.put).toMatchObject({ agent_meeting_min_score: 40, agent_extra_terms: "Pass Transition" });
  await auditA11y(page, "paramètres (seuils de l’agent)");
});

test("les alertes des conseillers ont leur propre section (D-64)", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings");
  await goSection(page, "Alertes");
  await expect(page).toHaveURL(/section=alertes/);
  const agent = page.getByRole("region", { name: "Alertes des conseillers" });
  // Les seuils ne sont plus mêlés aux alertes.
  await expect(page.getByLabel("Score à partir duquel proposer un rendez-vous")).toBeHidden();
  await agent.getByLabel("Heure du récapitulatif (fuseau de l’agenda)").fill("9");
  await agent.getByLabel("Adresse de la console").fill("https://console.datum.fr");
  await page.getByRole("button", { name: "Enregistrer les paramètres" }).click();
  await expect(page.getByText("Paramètres enregistrés", { exact: true })).toBeVisible();
  const put = calls.find((c) => (c as { put?: unknown }).put) as { put: Record<string, unknown> };
  expect(put.put).toMatchObject({
    advisor_alerts_enabled: true,
    advisor_alerts_digest_hour: 9,
    console_url: "https://console.datum.fr",
  });
  await auditA11y(page, "paramètres (alertes des conseillers)");
});

test("valeur hors bornes ou vide : signalée sous le champ, enregistrement bloqué jusqu'à correction", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings?section=rdv");
  const slots = page.getByRole("region", { name: "Disponibilités des rendez-vous" });
  const start = slots.getByLabel("Début de journée (heure)");
  // Hors bornes : signalé sous le champ, avant tout envoi (FORM-01).
  await start.fill("30");
  await expect(start).toHaveAttribute("aria-invalid", "true");
  await expect(start).toHaveAccessibleDescription("Saisissez une valeur entre 0 et 23.");
  // Vidé : il ne vaut pas 0 en silence.
  const slot = slots.getByLabel("Durée d’un rendez-vous (minutes)");
  await slot.fill("");
  await expect(slot).toHaveAccessibleDescription("Saisissez une valeur.");
  await auditA11y(page, "paramètres, valeurs signalées");

  // Depuis une autre section, « Enregistrer » ramène au champ à corriger, sans rien envoyer.
  await goSection(page, "Réponses et relances");
  await page.getByRole("button", { name: "Enregistrer les paramètres" }).click();
  await expect(page.getByText(/Enregistrement impossible : corrigez la valeur signalée \(« Début de journée \(heure\) », section Rendez-vous\)/)).toBeVisible();
  await expect(page).toHaveURL(/section=rdv/);
  await expect(start).toBeFocused();
  expect(calls).toEqual([]);

  // Corrigé : l'enregistrement part avec les valeurs saisies.
  await start.fill("10");
  await slot.fill("45");
  await expect(start).not.toHaveAttribute("aria-invalid");
  await page.getByRole("button", { name: "Enregistrer les paramètres" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect((calls[0] as { put: Record<string, unknown> }).put).toMatchObject({ calendar_work_start_hour: 10, calendar_slot_minutes: 45 });
});

test("la barre d'enregistrement suit le contenu, sans le recouvrir", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockApi(page, []);
  await login(page);
  await page.goto("/settings?section=emails");
  const bar = page.getByRole("button", { name: "Enregistrer les paramètres" }).locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");
  // Dans le flux (UX-15, A11Y-04) : ni collante ni flottante au-dessus des champs.
  expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe("static");
  const region = page.getByRole("region", { name: "Emails", exact: true });
  const [regionBox, barBox] = [await region.boundingBox(), await bar.boundingBox()];
  expect(barBox!.y).toBeGreaterThanOrEqual(regionBox!.y + regionBox!.height);
});

test("bandeau chargé : envoyé à l'API puis affiché, au format et au poids vérifiés", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings?section=emails");
  const emails = page.getByRole("region", { name: "Emails", exact: true });
  await expect(emails.getByText(/Aucun bandeau chargé/)).toBeVisible();
  const input = emails.locator('input[type="file"]');
  await input.setInputFiles({ name: "bandeau.gif", mimeType: "image/gif", buffer: PNG });
  // Alerte reliée au champ, sans aria-invalid : le bandeau s'envoie à part et ne bloque pas « Enregistrer les paramètres ».
  await expect(emails.getByRole("alert")).toHaveText("Format refusé : PNG ou JPEG seulement.");
  await expect(input).toHaveAccessibleDescription("Format refusé : PNG ou JPEG seulement.");
  await expect(input).not.toHaveAttribute("aria-invalid", "true");
  expect(calls).toEqual([]);
  await input.setInputFiles({ name: "bandeau.png", mimeType: "image/png", buffer: PNG });
  await expect(emails.getByRole("img", { name: "Bandeau actuel des emails" })).toBeVisible();
  expect(calls).toEqual([{ banner: expect.stringContaining("multipart/form-data") }]);
  await expect(page.getByText("Bandeau enregistré")).toBeVisible();
  await auditA11y(page, "paramètres : bandeau chargé", [".email-preview"], { strict: true });

  // Retrait confirmé d'abord : Annuler ne retire rien.
  await emails.getByRole("button", { name: "Retirer le bandeau" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Retirer le bandeau ?" });
  await auditA11y(page, "paramètres : confirmation du retrait du bandeau", [], { strict: true });
  await confirm.getByRole("button", { name: "Annuler" }).click();
  await expect(emails.getByRole("img", { name: "Bandeau actuel des emails" })).toBeVisible();
  expect(calls).toHaveLength(1);
  await emails.getByRole("button", { name: "Retirer le bandeau" }).click();
  await confirm.getByRole("button", { name: "Retirer" }).click();
  await expect(page.getByText("Bandeau retiré")).toBeVisible();
  await expect(emails.getByText(/Aucun bandeau chargé/)).toBeVisible();
  expect(calls).toEqual([{ banner: expect.stringContaining("multipart/form-data") }, { banner: "DELETE" }]);
});

test("bandeau chargé : un échec de lecture est dit, pas confondu avec l'absence de bandeau", async ({ page }) => {
  await mockApi(page, [], "ADMIN", { bannerFails: true });
  await login(page);
  await page.goto("/settings?section=emails");
  const emails = page.getByRole("region", { name: "Emails", exact: true });
  await expect(emails.getByRole("alert").filter({ hasText: "Bandeau indisponible" })).toContainText("Base indisponible");
});


test("les consignes maison s'écrivent, s'enregistrent à part et une version se reprend", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings");
  await goSection(page, "Consignes maison");
  const card = page.getByRole("region", { name: "Consignes maison" });
  await expect(card.getByText("Les règles de sécurité de l’agent passent toujours avant ces consignes")).toBeVisible();
  await expect(card.getByLabel("Ton et règles de style")).toHaveValue(/Phrases courtes/);
  // La barre des autres paramètres est masquée : ces consignes ont leur propre bouton.
  await expect(page.getByRole("button", { name: "Enregistrer les paramètres" })).toBeHidden();
  await expect(card.getByRole("button", { name: "Enregistrer les consignes" })).toBeDisabled();

  const phrase = card.getByRole("textbox", { name: "Expressions interdites" });
  await phrase.fill("N’HÉSITEZ pas");
  await expect(card.getByText("Cette expression est déjà dans la liste.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Ajouter l’expression" })).toBeDisabled();
  await phrase.fill("  à   très vite ");
  await phrase.press("Enter");
  await expect(card.getByRole("list", { name: "Liste des expressions interdites" }).getByRole("listitem")).toHaveCount(2);
  await card.getByRole("button", { name: "Retirer « n’hésitez pas »" }).click();
  await expect(card.getByText("Modifications non enregistrées")).toBeVisible();
  await card.getByRole("button", { name: "Enregistrer les consignes" }).click();
  await expect(page.getByText("Consignes maison enregistrées (version 3)")).toBeVisible();
  expect(calls).toContainEqual({
    houseRules: { style: "Phrases courtes.\nParler de « parcours » plutôt que de « cursus ».", banned: ["à très vite"] },
  });

  await expect(page.getByRole("region", { name: "Motifs de refus" }).getByText("Trop long")).toBeVisible();
  const versions = page.getByRole("region", { name: "Versions précédentes" });
  await versions.getByRole("button", { name: "Reprendre" }).click();
  await expect(card.getByLabel("Ton et règles de style")).toHaveValue("Ton chaleureux.");
  await auditA11y(page, "paramètres (consignes maison)");
});

test("coût du modèle : le modèle utilisé est proposé, ses prix s'enregistrent à part (D-58)", async ({ page }) => {
  const calls: unknown[] = [];
  await mockApi(page, calls);
  await login(page);
  await page.goto("/settings");
  await goSection(page, "Coût du modèle");
  const card = page.getByRole("region", { name: "Coût du modèle" });
  await expect(card).toContainText("gemini-3.5-flash-lite");
  // La barre commune « Enregistrer les paramètres » n'est pas celle de cette section.
  await expect(page.getByRole("button", { name: "Enregistrer les paramètres" })).toBeHidden();
  const save = card.getByRole("button", { name: "Enregistrer les prix" });
  await expect(save).toBeDisabled();
  await card.getByLabel("Entrée (€ / M jetons)").fill("0.1");
  await card.getByLabel("Sortie (€ / M jetons)").fill("0.4");
  await card.getByLabel("Ajouter un modèle").fill("modele-de-secours");
  await card.getByRole("button", { name: "Ajouter" }).click();
  await expect(card).toContainText("modele-de-secours");
  await auditA11y(page, "paramètres : coût du modèle");
  await save.click();
  await expect(page.getByText("Prix du modèle enregistrés")).toBeVisible();
  expect(calls).toContainEqual({
    llmPrices: { prices: { "gemini-3.5-flash-lite": { input: 0.1, output: 0.4 }, "modele-de-secours": { input: 0, output: 0 } } },
  });
});

import { expect, test, type Page } from "@playwright/test";
import { auditA11y } from "./a11y";
import { choose } from "./select";

const prospect = {
  id: 1,
  first_name: "Marie",
  last_name: "Dupont",
  email: "marie@example.com",
  consent_status: "granted",
  stage: "qualified",
};
const summary = (
  id: string,
  status: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  prospect_id: 1,
  channel: "email",
  status,
  last_message_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  message_count: 2,
  last_message_role: "prospect",
  last_message_preview:
    "Le programme m'intéresse mais je ne sais pas si je peux le financer.",
  handoff: null,
  prospect: {
    id: 1,
    first_name: "Marie",
    last_name: "Dupont",
    email: "marie@example.com",
    stage: "qualified",
    total_score: 80,
    level: "very_hot",
    assigned_advisor_id: null,
  },
  ...over,
});
const conversation = (status: string) => ({
  id: "c1",
  prospect_id: 1,
  channel: "email",
  status,
  summary: null,
  started_at: "2026-10-01T10:00:00Z",
  last_message_at: "2026-10-01T10:05:00Z",
  handoff:
    status === "handed_off"
      ? {
          reason: "question_hors_base",
          summary: "Question sur le financement.",
          pending_question: "Puis-je financer avec mon CPF ?",
          recommended_action: "Répondre sur les financements",
        }
      : null,
  messages: [
    {
      id: "m1",
      role: "prospect",
      content: "Puis-je financer avec mon CPF ?",
      created_at: "2026-10-01T10:00:00Z",
      metadata: {},
    },
  ],
});

type Calls = {
  listQueries: string[];
  posts: { path: string; body: unknown }[];
};

async function mockApi(
  page: Page,
  opts: { role?: string; consent?: string } = {},
) {
  const calls: Calls = { listQueries: [], posts: [] };
  let status = "handed_off";
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    let body: unknown = { detail: "Introuvable" };
    let code = 200;
    if (path === "/auth/login") body = { access_token: "t" };
    else if (path === "/auth/me")
      body = {
        id: 7,
        username: "conseiller",
        role: opts.role ?? "ADVISOR",
        email: "c@example.com",
      };
    else if (path === "/todo")
      body = { items: [], total: 1, limit: 1, offset: 0, counts: {} };
    else if (path === "/conversations") {
      // Le total sans filtre (`limit=1`, pour « N sur M ») n'est pas une lecture de la liste.
      if (url.searchParams.get("limit") !== "1") calls.listQueries.push(url.search);
      const wanted = url.searchParams.get("status");
      const handoff =
        status === "handed_off"
          ? { handoff: conversation("handed_off").handoff }
          : {};
      const rows = [summary("c1", status, handoff)].filter(
        (r) =>
          (!wanted || r.status === wanted) &&
          (!url.searchParams.get("channel") ||
            r.channel === url.searchParams.get("channel")),
      );
      body = { items: rows, total: rows.length, limit: 30, offset: 0 };
    } else if (path === "/conversations/c1" && request.method() === "GET")
      body = conversation(status);
    else if (path === "/conversations/c1/summary")
      body = summary("c1", status);
    else if (path === "/conversations/c1" && request.method() === "PATCH") {
      status = (request.postDataJSON() as { status: string }).status;
      calls.posts.push({ path, body: request.postDataJSON() });
      body = conversation(status);
    } else if (path === "/conversations/c1/messages") {
      calls.posts.push({ path, body: request.postDataJSON() });
      code = 201;
      body = { created: true };
    } else if (path === "/prospects/1")
      body = {
        ...prospect,
        consent_status: opts.consent ?? "granted",
        campaigns: [],
        profile: {},
      };
    else code = 404;
    await route.fulfill({ status: code, json: body });
  });
  return calls;
}

async function open(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email ou nom").fill("conseiller");
  await page.getByLabel("Mot de passe").fill("x");
  await page.getByRole("button", { name: "Se connecter" }).click();
  // Attendre la fin de la connexion (jeton enregistré, redirection) avant de naviguer.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  await page.goto("/conversations");
}

test("mobile : lire le détail puis revenir à la liste sans débordement", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await open(page);
  const list = page.getByRole("complementary", {
    name: "Liste des conversations",
  });
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(
    page.getByRole("region", { name: "Conversation avec Marie Dupont" }),
  ).toBeVisible();
  await expect(list).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "← Liste des conversations", exact: true })
    .click();
  await expect(list).toBeVisible();
  expect(calls.posts).toHaveLength(0);
  await auditA11y(page, "conversations");
});

test("lien direct : ouvrir une conversation hors de la page puis afficher une erreur explicite", async ({
  page,
}) => {
  await mockApi(page);
  await page.route("**/api/v1/conversations/older/summary", (route) =>
    route.fulfill({ json: summary("older", "handed_off") }),
  );
  await page.route("**/api/v1/conversations/older", (route) =>
    route.fulfill({ json: { ...conversation("handed_off"), id: "older" } }),
  );
  await open(page);
  await page.goto("/conversations?id=older");
  await expect(
    page.getByRole("region", { name: "Conversation avec Marie Dupont" }),
  ).toBeVisible();
  await expect(page.getByText("Fiche de transfert")).toBeVisible();
  await page.goto("/conversations?id=missing");
  await expect(
    page.getByRole("alert").filter({ hasText: "Élément introuvable" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Conversation avec Marie Dupont" }),
  ).toHaveCount(0);
});

test("liste, sélection, fiche de transfert et réponse du conseiller", async ({
  page,
}) => {
  const calls = await mockApi(page);
  await open(page);
  const list = page.getByRole("complementary", {
    name: "Liste des conversations",
  });
  await expect(list.getByText("Marie Dupont")).toBeVisible();
  await expect(
    list.getByText("Question hors base de connaissances"),
  ).toBeVisible();
  await expect(list.getByText("il y a 2 h")).toBeVisible();
  await expect(page.getByLabel("1 en attente")).toBeVisible();

  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  const detail = page.getByRole("region", {
    name: "Conversation avec Marie Dupont",
  });
  await expect(detail.getByText("Fiche de transfert")).toBeVisible();
  await expect(
    detail.getByText("Puis-je financer avec mon CPF ?").first(),
  ).toBeVisible();

  await detail
    .getByLabel("Votre réponse")
    .fill("Bonjour Marie, oui le CPF est possible.");
  await detail
    .getByRole("button", { name: "Envoyer en tant que conseiller" })
    .click();
  await expect(detail.getByLabel("Votre réponse")).toHaveValue("");
  await expect
    .poll(() => calls.posts)
    .toContainEqual({
      path: "/conversations/c1/messages",
      body: {
        role: "advisor",
        content: "Bonjour Marie, oui le CPF est possible.",
      },
    });

  await expect(page.getByText("Réponse enregistrée", { exact: true })).toBeVisible();
  // Rendre la main : confirmation qui dit l'effet, puis « Prendre la main » redevient l'action principale.
  await detail.getByRole("button", { name: "Rendre la main à l’agent" }).click();
  const giveBack = page.getByRole("alertdialog", { name: "Rendre la main à l’agent ?" });
  await expect(giveBack).toContainText("L’agent reprend cette conversation");
  await giveBack.getByRole("button", { name: "Rendre la main" }).click();
  await expect(
    detail.getByRole("button", { name: "Prendre la main" }),
  ).toBeVisible();
});

test("les filtres sont transmis à l'API", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: "En attente", exact: true }).click();
  // Responsable et canal sont dans « Filtres » (UX-11).
  await page.getByRole("button", { name: /^Filtres/ }).click();
  const filters = page.getByRole("dialog", { name: "Filtres" });
  await filters.getByRole("button", { name: "Moi", exact: true }).click();
  await choose(filters.getByLabel("Canal"), "facebook");
  await expect(filters).toBeVisible();
  // La liste du canal fermée, le focus revient dans la fenêtre : Échap la ferme alors.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(filters).toBeHidden();
  await expect(page.getByRole("button", { name: /^Filtres/ })).toContainText("2");
  await expect(page.getByRole("button", { name: "Retirer le filtre Responsable" })).toHaveText("Responsable : Moi");
  await expect(page.getByRole("button", { name: "Retirer le filtre Canal" })).toHaveText("Canal : Messenger");
  await page.getByLabel("Rechercher une conversation").fill("marie");
  await expect
    .poll(() => new URLSearchParams(calls.listQueries.at(-1)).get("q"))
    .toBe("marie");
  const last = new URLSearchParams(calls.listQueries.at(-1));
  expect(last.get("status")).toBe("handed_off");
  expect(last.get("channel")).toBe("facebook");
  expect(last.get("q")).toBe("marie");
  expect(last.get("advisor_id")).toBe("7");
  await expect(
    page.getByText("Aucune conversation ne correspond"),
  ).toBeVisible();
  // Filtres dans l'adresse : un rechargement les garde ; « Afficher tout » les retire.
  await expect(page).toHaveURL(/q=marie/);
  await expect(page).toHaveURL(/status=handed_off/);
  await expect(page).toHaveURL(/owner=me/);
  await expect(page).toHaveURL(/channel=facebook/);
  await page.reload();
  await expect(page.getByLabel("Rechercher une conversation")).toHaveValue("marie");
  await expect(page.getByRole("button", { name: "En attente", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Retirer le filtre Responsable" })).toBeVisible();
  await page.getByRole("button", { name: /^Filtres/ }).click();
  await expect(filters.getByRole("button", { name: "Moi", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  // Une puce retire son seul filtre.
  await page.getByRole("button", { name: "Retirer le filtre Canal" }).click();
  await expect(page).not.toHaveURL(/channel=/);
  await expect(page).toHaveURL(/owner=me/);
  await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
  await expect(page).toHaveURL(/\/conversations$/);
  await expect(page.getByRole("complementary", { name: "Liste des conversations" }).getByRole("status")).toHaveText("1 conversation");
});

test("pagination de la liste : page dans l'adresse, conservée à l'ouverture et au rechargement", async ({ page }) => {
  const calls = await mockApi(page);
  await page.route("**/api/v1/conversations?**", (route) => {
    const url = new URL(route.request().url());
    calls.listQueries.push(url.search);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const rows = offset ? [{ ...summary("c1", "handed_off"), prospect: { ...summary("c1", "handed_off").prospect, first_name: "Ahmed", last_name: "Belkacem" } }] : [summary("c1", "handed_off")];
    return route.fulfill({ json: { items: rows, total: 45, limit: 30, offset } });
  });
  await open(page);
  await expect(page.getByText("1-30 sur 45")).toBeVisible();
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect.poll(() => new URLSearchParams(calls.listQueries.at(-1)).get("offset")).toBe("30");
  await page.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(page).toHaveURL(/page=2&id=c1/);
  await page.reload();
  await expect(page.getByText("31-45 sur 45")).toBeVisible();
  await page.getByRole("button", { name: "En attente", exact: true }).click();
  await expect(page).not.toHaveURL(/page=/);
});

test("observateur : lecture seule", async ({ page }) => {
  await mockApi(page, { role: "VIEWER" });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(
    page.getByText("Votre accès observateur permet de consulter"),
  ).toBeVisible();
  await expect(page.getByLabel("Votre réponse")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Rédiger une réponse" })).toHaveCount(0);
});

test("prospect désinscrit : réponse impossible", async ({ page }) => {
  await mockApi(page, { consent: "opted_out" });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(page.getByText("s’est désinscrit")).toBeVisible();
  await expect(page.getByLabel("Votre réponse")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Rédiger une réponse" })).toHaveCount(0);
});

test("fil à trois auteurs : prospect reçu, brouillon en attente, message envoyé après validation", async ({
  page,
}) => {
  await mockApi(page);
  await page.route("**/api/v1/conversations/c1", async (route) => {
    const base = conversation("handed_off");
    await route.fulfill({
      json: {
        ...base,
        messages: [
          ...base.messages,
          {
            id: "m2",
            role: "agent",
            content: "Bonjour Marie, le financement est possible.",
            created_at: "2026-10-01T10:05:00Z",
            metadata: { delivery: "sent", draft: { status: "approved" } },
          },
          {
            id: "m3",
            role: "agent",
            content: "Un second message en attente.",
            created_at: "2026-10-02T09:00:00Z",
            metadata: { delivery: "draft", draft: { status: "pending" } },
          },
          {
            id: "m4",
            role: "advisor",
            content: "Je reprends la main.",
            created_at: "2026-10-02T10:00:00Z",
            metadata: { delivery: "not_sent" },
          },
        ],
      },
    });
  });
  await open(page);
  await page
    .getByRole("complementary", { name: "Liste des conversations" })
    .getByRole("button", { name: /Marie Dupont/ })
    .click();
  const detail = page.getByRole("region", { name: /Conversation avec/ });
  await expect(
    detail.getByText(/Marie Dupont · Email ·/).first(),
  ).toBeVisible();
  await expect(detail.getByText("Reçu", { exact: true })).toBeVisible();
  await expect(
    detail.getByText(/Agent IA · envoyé après validation/),
  ).toBeVisible();
  await expect(detail.getByText("Distribué")).toBeVisible();
  await expect(
    detail.getByText(/Agent IA · brouillon du .*en attente de validation/),
  ).toBeVisible();
  await expect(detail.getByText(/^Conseiller · /)).toBeVisible();
  await detail.getByText("Contexte et règles d’envoi", { exact: true }).click();
  await expect(detail.getByText("Canal de réponse retenu")).toBeVisible();
  await expect(
    detail.getByText(/Relances : jours ouvrés, 8 h–19 h/),
  ).toBeVisible();
});


test("mobile : la fiche de transfert mène à la rédaction sans modifier le texte ni lancer l’agent", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await page.route("**/api/v1/conversations/c1", route => route.fulfill({ json: {
    ...conversation("handed_off"),
    messages: Array.from({ length: 40 }, (_, i) => ({
      id: `m${i}`, role: i % 2 ? "advisor" : "prospect",
      content: `Échange précédent ${i + 1} sur le projet de formation.`,
      created_at: "2026-10-01T10:00:00Z", metadata: {},
    })),
  } }));
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  const reply = page.getByLabel("Votre réponse");
  const brief = page.getByRole("region", { name: "Fiche de transfert", exact: true });
  await expect(brief.getByRole("button", { name: "Rédiger une réponse" })).toBeInViewport({ ratio: 1 });
  await expect(brief.getByText("« Puis-je financer avec mon CPF ? »")).toBeVisible();
  const context = page.getByText("Contexte et règles d’envoi", { exact: true });
  await expect(page.getByText("Question sur le financement.", { exact: true })).toBeHidden();
  await context.click();
  await expect(page.getByText("Question sur le financement.", { exact: true })).toBeVisible();
  await expect(page.getByText("Contraintes", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await reply.fill("Réponse en cours de rédaction.");
  await page.getByRole("region", { name: "Fiche de transfert", exact: true })
    .getByRole("button", { name: "Rédiger une réponse" }).click();
  await expect(reply).toBeFocused();
  await expect(reply).toBeInViewport({ ratio: 1 });
  await expect(reply).toHaveValue("Réponse en cours de rédaction.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls.posts).toHaveLength(0);
});

test("enregistrement : texte conservé après échec et confirmation sans annoncer une livraison", async ({ page }) => {
  await mockApi(page);
  let failed = true;
  let release: (() => void) | undefined;
  const submitted: unknown[] = [];
  await page.route("**/api/v1/conversations/c1/messages", async route => {
    submitted.push(route.request().postDataJSON());
    if (failed) return route.fulfill({ status: 503, json: { detail: "Enregistrement temporairement indisponible" } });
    await new Promise<void>(resolve => { release = resolve; });
    await route.fulfill({ status: 201, json: { created: true } });
  });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  const reply = page.getByLabel("Votre réponse");
  await reply.fill("Bonjour Marie, je vérifie les possibilités de financement.");
  const send = page.getByRole("button", { name: "Envoyer en tant que conseiller" });
  await send.click();
  await expect(page.getByRole("region", { name: "Conversation avec Marie Dupont" }).getByRole("alert")).toContainText("Enregistrement temporairement indisponible");
  await expect(reply).toHaveValue("Bonjour Marie, je vérifie les possibilités de financement.");
  await expect(page.getByText("Réponse enregistrée", { exact: true })).toHaveCount(0);
  failed = false;
  await send.click();
  await expect(page.getByRole("button", { name: "Enregistrement…", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "L’agent réfléchit…" })).toHaveCount(0);
  await expect.poll(() => !!release).toBe(true);
  release!();
  await expect(reply).toHaveValue("");
  await expect(page.getByText("Réponse enregistrée", { exact: true })).toBeVisible();
  await expect(page.getByText("Son état d’envoi s’affiche sous le message dans le fil.")).toBeVisible();
  expect(submitted).toHaveLength(2);
});

test("consentement indisponible : erreur récupérable et réponse désactivée", async ({ page }) => {
  const calls = await mockApi(page);
  let failed = true;
  await page.route("**/api/v1/prospects/1", route => failed
    ? route.fulfill({ status: 503, json: { detail: "Consentement temporairement indisponible" } })
    : route.fulfill({ json: { ...prospect, campaigns: [], profile: {} } }));
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(page.getByRole("region", { name: "Conversation avec Marie Dupont" }).getByRole("alert")).toContainText("Consentement temporairement indisponible");
  await expect(page.getByLabel("Votre réponse")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Rédiger une réponse" })).toBeDisabled();
  failed = false;
  await page.getByRole("region", { name: "Conversation avec Marie Dupont" }).getByRole("alert").getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByLabel("Votre réponse")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Rédiger une réponse" })).toBeEnabled();
  expect(calls.posts).toHaveLength(0);
});


test("rendre la main depuis En attente conserve la conversation sélectionnée et sa confirmation", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: "En attente", exact: true }).click();
  await expect.poll(() => new URLSearchParams(calls.listQueries.at(-1)).get("status")).toBe("handed_off");
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  const detail = page.getByRole("region", { name: "Conversation avec Marie Dupont" });
  await detail.getByRole("button", { name: "Rendre la main à l’agent" }).click();
  await page.getByRole("alertdialog", { name: "Rendre la main à l’agent ?" }).getByRole("button", { name: "Rendre la main" }).click();
  await expect(page.getByText("Aucune conversation ne correspond à ces filtres.")).toBeVisible();
  await expect(detail).toBeVisible();
  await expect(page.getByText("Conversation rouverte pour l’agent", { exact: true })).toBeVisible();
  expect(calls.posts).toEqual([{ path: "/conversations/c1", body: { status: "open" } }]);
});

test("réponses séparées par conversation, conservées entre pages et effacées après enregistrement", async ({ page }) => {
  const calls = await mockApi(page);
  const second = { ...summary("c2", "handed_off"), prospect_id: 2, prospect: { ...prospect, id: 2, first_name: "Ahmed", last_name: "Belkacem" } };
  await page.route("**/api/v1/conversations?**", route => route.fulfill({ json: { items: [summary("c1", "handed_off"), second], total: 2, limit: 30, offset: 0 } }));
  await page.route("**/api/v1/conversations/c2", route => route.fulfill({ json: { ...conversation("handed_off"), id: "c2", prospect_id: 2 } }));
  await page.route("**/api/v1/prospects/2", route => route.fulfill({ json: { ...prospect, id: 2, first_name: "Ahmed", last_name: "Belkacem", campaigns: [], profile: {} } }));
  await open(page);
  const list = page.getByRole("complementary", { name: "Liste des conversations" });
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByLabel("Votre réponse").fill("Réponse destinée à Marie.");
  await list.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("");
  await page.getByLabel("Votre réponse").fill("Réponse destinée à Ahmed.");
  const nav = page.getByRole("navigation", { name: "Navigation principale" });
  await nav.getByRole("link", { name: /^À traiter/ }).click();
  await expect(page).toHaveURL(/\/todo$/);
  await nav.getByRole("link", { name: "Conversations", exact: true }).click();
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("Réponse destinée à Marie.");
  expect(calls.posts).toHaveLength(0);
  await page.route("**/api/v1/conversations/c1/messages", route => route.fulfill({ status: 503, json: { detail: "Enregistrement indisponible" } }));
  await page.getByRole("button", { name: "Envoyer en tant que conseiller" }).click();
  await expect(page.getByRole("region", { name: "Conversation avec Marie Dupont" }).getByRole("alert")).toContainText("Enregistrement indisponible");
  await expect(page.getByLabel("Votre réponse")).toHaveValue("Réponse destinée à Marie.");
  await page.unroute("**/api/v1/conversations/c1/messages");
  await page.getByRole("button", { name: "Envoyer en tant que conseiller" }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("");
  await list.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("Réponse destinée à Ahmed.");
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("");
  expect(calls.posts).toEqual([{ path: "/conversations/c1/messages", body: { role: "advisor", content: "Réponse destinée à Marie." } }]);
});

test("déconnexion : confirmation avec une réponse non envoyée et aucune restauration après reconnexion", async ({ page }) => {
  await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByLabel("Votre réponse").fill("Texte privé non envoyé.");
  await page.getByRole("button", { name: /Menu du compte/ }).click();
  await page.getByRole("dialog", { name: "Menu du compte" }).getByRole("button", { name: "Déconnexion" }).click();
  // Confirmation HeroUI : « Rester connecté » garde la saisie.
  const confirm = page.getByRole("alertdialog", { name: "Se déconnecter ?" });
  await expect(confirm).toContainText("réponses non envoyées");
  await confirm.getByRole("button", { name: "Rester connecté" }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("Texte privé non envoyé.");
  await page.getByRole("button", { name: /Menu du compte/ }).click();
  await page.getByRole("dialog", { name: "Menu du compte" }).getByRole("button", { name: "Déconnexion" }).click();
  await page.getByRole("alertdialog", { name: "Se déconnecter ?" }).getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("");
});

test("effacer une réponse exige une confirmation et ne transmet aucun message", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByLabel("Votre réponse").fill("À conserver.");
  // Confirmation HeroUI (plus de dialogue natif) : « Garder la réponse » ne touche à rien.
  page.on("dialog", () => {
    throw new Error("dialogue natif inattendu");
  });
  const clear = page.getByRole("alertdialog", { name: "Effacer la réponse ?" });
  await page.getByRole("button", { name: "Effacer la réponse" }).click();
  await clear.getByRole("button", { name: "Garder la réponse" }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("À conserver.");
  await page.getByRole("button", { name: "Effacer la réponse" }).click();
  await clear.getByRole("button", { name: "Effacer", exact: true }).click();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("");
  expect(calls.posts).toHaveLength(0);
});

test("en-tête : prendre la main, relancer l'agent et clôturer avec confirmation, puis rouvrir", async ({ page }) => {
  const calls = await mockApi(page);
  const runs: unknown[] = [];
  await page.route("**/api/v1/agent/runs", (route) => {
    runs.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { ok: true } });
  });
  page.on("dialog", () => {
    throw new Error("dialogue natif inattendu");
  });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  const detail = page.getByRole("region", { name: "Conversation avec Marie Dupont" });
  await detail.getByRole("button", { name: "Rendre la main à l’agent" }).click();
  await page.getByRole("alertdialog", { name: "Rendre la main à l’agent ?" }).getByRole("button", { name: "Annuler" }).click();
  expect(calls.posts).toHaveLength(0);
  await detail.getByRole("button", { name: "Rendre la main à l’agent" }).click();
  await page.getByRole("alertdialog", { name: "Rendre la main à l’agent ?" }).getByRole("button", { name: "Rendre la main" }).click();

  // Prendre la main : immédiat, confirmé par un Toast.
  await detail.getByRole("button", { name: "Prendre la main" }).click();
  await expect(page.getByText("Conversation confiée au conseiller", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Rendre la main à l’agent" }).click();
  await page.getByRole("alertdialog", { name: "Rendre la main à l’agent ?" }).getByRole("button", { name: "Rendre la main" }).click();
  await expect(detail.getByRole("button", { name: "Prendre la main" })).toBeVisible();

  // Relancer l'agent depuis « … » : confirmation, puis appel.
  await detail.getByRole("button", { name: "Autres actions" }).click();
  await page.getByRole("menuitem", { name: "Relancer l’agent" }).click();
  const rerun = page.getByRole("alertdialog", { name: "Relancer l’agent ?" });
  await expect(rerun).toContainText("Selon son mode");
  await rerun.getByRole("button", { name: "Relancer l’agent" }).click();
  await expect.poll(() => runs).toEqual([{ conversation_id: "c1" }]);
  await expect(page.getByText("Agent relancé", { exact: true })).toBeVisible();

  // Clôturer : confirmation qui dit l'effet, puis « Rouvrir la conversation » en en-tête.
  await detail.getByRole("button", { name: "Autres actions" }).click();
  await page.getByRole("menuitem", { name: "Clôturer" }).click();
  const close = page.getByRole("alertdialog", { name: "Clôturer la conversation ?" });
  await expect(close).toContainText("relances et les brouillons en attente seront annulés");
  await auditA11y(page, "conversations, clôture");
  await close.getByRole("button", { name: "Clôturer" }).click();
  await expect(page.getByText("Conversation clôturée", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Rouvrir la conversation" }).click();
  await expect(detail.getByRole("button", { name: "Prendre la main" })).toBeVisible();
  expect(calls.posts.map((p) => p.body)).toEqual([
    { status: "open" },
    { status: "handed_off" },
    { status: "open" },
    { status: "closed" },
    { status: "open" },
  ]);
});


test("une confirmation tardive ne supprime pas la nouvelle saisie après retour dans la conversation", async ({ page }) => {
  const calls = await mockApi(page);
  let release: (() => void) | undefined;
  await page.route("**/api/v1/conversations/c1/messages", async route => {
    await new Promise<void>(resolve => { release = resolve; });
    await route.fulfill({ status: 201, json: { created: true } });
  });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByLabel("Votre réponse").fill("Première réponse.");
  await page.getByRole("button", { name: "Envoyer en tant que conseiller" }).click();
  await expect.poll(() => !!release).toBe(true);
  await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Conversations", exact: true }).click();
  await expect(page).toHaveURL(/\/conversations$/);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByLabel("Votre réponse").fill("Nouvelle réponse encore en rédaction.");
  const previousReads = calls.listQueries.length;
  release!();
  await expect.poll(() => calls.listQueries.length).toBeGreaterThan(previousReads);
  await expect(page.getByLabel("Votre réponse")).toBeEnabled();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("Nouvelle réponse encore en rédaction.");
});

test("brouillon en attente : décider sur place, modification protégée au changement de conversation", async ({ page }) => {
  await mockApi(page);
  let decided = false;
  const approvals: unknown[] = [];
  const second = { ...summary("c2", "open"), prospect_id: 2, prospect: { ...prospect, id: 2, first_name: "Ahmed", last_name: "Belkacem" } };
  await page.route("**/api/v1/conversations?**", (route) =>
    route.fulfill({ json: { items: [summary("c1", "open"), second], total: 2, limit: 30, offset: 0 } }),
  );
  await page.route("**/api/v1/conversations/c1", (route) => {
    const base = conversation("open");
    return route.fulfill({
      json: {
        ...base,
        messages: [
          ...base.messages,
          {
            id: "m2",
            role: "agent",
            content: "Bonjour Marie, le CPF est possible.",
            created_at: "2026-10-01T10:05:00Z",
            metadata: decided
              ? { delivery: "not_sent", draft: { status: "approved", edited: true } }
              : { delivery: "draft", draft: { status: "pending" } },
          },
        ],
      },
    });
  });
  await page.route("**/api/v1/conversations/c2", (route) =>
    route.fulfill({ json: { ...conversation("open"), id: "c2", prospect_id: 2 } }),
  );
  await page.route("**/api/v1/prospects/2", (route) =>
    route.fulfill({ json: { ...prospect, id: 2, first_name: "Ahmed", last_name: "Belkacem", campaigns: [], profile: {} } }),
  );
  await page.route("**/api/v1/todo/item?**", (route) =>
    route.fulfill({
      json: {
        id: "draft:c1:m2",
        kind: "validation",
        conversation_id: "c1",
        prospect: { ...prospect, total_score: 80, level: "very_hot" },
        channel: "email",
        priority: "high",
        title: "Brouillon de réponse à valider",
        detail: "Puis-je financer avec mon CPF ?",
        created_at: "2026-10-01T10:05:00Z",
        recommendation: null,
        handoff: null,
        draft: { message_id: "m2", content: "Bonjour Marie, le CPF est possible.", subject: null, footer: null },
      },
    }),
  );
  await page.route("**/api/v1/conversations/c1/drafts/m2/approve", (route) => {
    approvals.push(route.request().postDataJSON());
    decided = true;
    return route.fulfill({ json: { ok: true } });
  });
  await open(page);
  const list = page.getByRole("complementary", { name: "Liste des conversations" });
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  const draft = page.getByRole("region", { name: "Brouillon de l’agent" });
  await expect(draft.getByRole("button", { name: "Valider la réponse", exact: true })).toBeEnabled();
  // Déjà dans la conversation : pas de lien vers elle-même.
  await expect(draft.getByRole("link", { name: "Voir l’échange complet →" })).toHaveCount(0);

  await draft.getByRole("button", { name: "Modifier", exact: true }).click();
  await draft.getByLabel("Texte du brouillon").fill("Bonjour Marie, oui : le CPF finance ce programme.");
  await list.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  const discard = page.getByRole("alertdialog", { name: "Abandonner les modifications ?" });
  await discard.getByRole("button", { name: "Continuer la saisie" }).click();
  await expect(page).toHaveURL(/id=c1/);
  await expect(draft.getByLabel("Texte du brouillon")).toHaveValue("Bonjour Marie, oui : le CPF finance ce programme.");
  await auditA11y(page, "conversations, brouillon");

  await draft.getByRole("button", { name: "Valider la version modifiée" }).click();
  await expect.poll(() => approvals).toEqual([{ content: "Bonjour Marie, oui : le CPF finance ce programme." }]);
  await expect(page.getByText("Réponse validée", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Voir la décision" })).toBeVisible();
  await expect(draft).toHaveCount(0);
  await expect(page.getByText(/Agent IA · validé par un conseiller/)).toBeVisible();
  // Plus rien à protéger : changer de conversation est immédiat.
  await list.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(discard).toHaveCount(0);
  await expect(page).toHaveURL(/id=c2/);
});

test("bureau : seule la liste défile, recherche, filtres et pagination restent visibles", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockApi(page);
  const rows = Array.from({ length: 30 }, (_, i) => ({
    ...summary(`c${i + 1}`, "open"),
    prospect: { ...summary("c1", "open").prospect, id: i + 1, first_name: `Prospect`, last_name: `${i + 1}` },
  }));
  await page.route("**/api/v1/conversations?**", (route) =>
    route.fulfill({ json: { items: rows, total: 40, limit: 30, offset: 0 } }),
  );
  await open(page);
  const list = page.getByRole("complementary", { name: "Liste des conversations" });
  const search = list.getByLabel("Rechercher une conversation");
  await expect(list.getByRole("button", { name: /Prospect 1\b/ })).toBeVisible();
  // La colonne est collante : une fois la page défilée (en-tête parti), elle tient dans la fenêtre.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByRole("button", { name: "Suivant" })).toBeInViewport();
  // En bas de page, la colonne reste sous la barre du haut (56 px) : son titre reste lisible.
  const title = await list.getByRole("heading", { name: "Boîte de réception" }).boundingBox();
  expect(title!.y).toBeGreaterThanOrEqual(56);
  await list.getByRole("button", { name: /Prospect 3\b/ }).hover();
  // Mesure de référence une fois les apparitions terminées (sinon décalage de 8 px pendant l'animation).
  // (animations temporelles et finies seulement : chargements en boucle et ombres liées au défilement exclus)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                a.timeline === document.timeline &&
                a.playState === "running" &&
                a.effect?.getTiming().iterations !== Infinity,
            ).length,
      ),
    )
    .toBe(0);
  const before = await search.boundingBox();
  const pageScroll = await page.evaluate(() => window.scrollY);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 800);
  await expect(list.getByRole("button", { name: /Prospect 30\b/ })).toBeInViewport();
  // La liste a défilé dans son ScrollShadow ; la page et la recherche n'ont pas bougé, la pagination reste visible.
  expect(await page.evaluate(() => window.scrollY), "la page ne doit pas défiler").toBe(pageScroll);
  expect(await search.boundingBox()).toEqual(before);
  await expect(page.getByRole("button", { name: "Suivant" })).toBeInViewport();
  await expect(list.getByRole("button", { name: /Prospect 1\b/ })).not.toBeInViewport();
  await auditA11y(page, "conversations, liste longue");
});

test("mobile : la première conversation apparaît dans le premier écran", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await open(page);
  const list = page.getByRole("complementary", { name: "Liste des conversations" });
  const first = list.getByRole("listitem").first();
  await expect(first).toBeVisible();
  // Recherche et statut au-dessus, le reste dans « Filtres » : la liste commence dans la moitié haute.
  const box = await first.boundingBox();
  expect(box!.y).toBeLessThan(844 / 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: /^Filtres/ }).click();
  await expect(page.getByRole("dialog", { name: "Filtres" })).toBeInViewport();
  await auditA11y(page, "conversations, filtres ouverts");
});

test("journal en direct : étapes de l'agent dans la conversation et pastille dans la liste", async ({ page }) => {
  await mockApi(page);
  const startedAt = new Date(Date.now() - 6000).toISOString();
  const running = {
    conversation_id: "c1",
    prospect_id: 1,
    state: "running",
    started_at: startedAt,
    updated_at: new Date().toISOString(),
    steps: [
      { node: "load_prospect", label: "Lecture de la fiche du prospect", status: "done", started_at: startedAt, finished_at: startedAt },
      { node: "decide_next_action", label: "Choix de la suite", status: "done", detail: "poursuivre l'échange", started_at: startedAt, finished_at: startedAt },
      { node: "generate_response", label: "Recherche dans la base et rédaction de la réponse", status: "running", started_at: startedAt },
    ],
  };
  await page.route("**/api/v1/conversations/c1/agent-activity", (route) => route.fulfill({ json: running }));
  await page.route("**/api/v1/agent/activity", (route) =>
    route.fulfill({ json: [{ ...running, prospect: { id: 1, first_name: "Marie", last_name: "Dupont", email: null } }] }),
  );
  await open(page);
  const list = page.getByRole("complementary", { name: "Liste des conversations" });
  await expect(list.getByText("L’agent rédige…")).toBeVisible();
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  const card = page.getByRole("region", { name: "Activité de l’agent en direct" });
  await expect(card).toContainText("L’agent travaille : recherche dans la base et rédaction de la réponse");
  await expect(card.getByRole("list", { name: "Étapes" }).getByRole("listitem")).toHaveCount(3);
  await expect(card).toContainText("Choix de la suite · poursuivre l'échange");
  // Le pourquoi de la décision est à un clic, dans la fiche du prospect.
  await expect(card.getByRole("link", { name: "Pourquoi ce choix ?" })).toHaveAttribute("href", "/prospects/1?tab=decisions");
  // Bulle de l'agent, sur tous les écrans : ce qu'il fait, puis, ouverte, chaque conversation et la page Agent.
  const bubble = page.getByRole("button", { name: "L’agent rédige… · activité de l’agent" });
  await expect(bubble).toBeVisible();
  await auditA11y(page, "conversations-journal");
  await bubble.click();
  const panel = page.getByRole("dialog", { name: "Activité de l’agent" });
  await expect(panel).toContainText("L’agent travaille sur 1 conversation");
  await expect(panel).toContainText("Recherche dans la base et rédaction de la réponse");
  await expect(panel.getByRole("link", { name: "Marie Dupont" })).toHaveAttribute("href", "/conversations?id=c1");
  await expect(panel.getByRole("link", { name: "Tout voir sur la page Agent" })).toHaveAttribute("href", "/agent");
  await auditA11y(page, "bulle de l'agent ouverte");
});

test("fin d'un traitement : la bulle dit « Terminé » et un message annonce le nouvel élément à traiter", { tag: ["@mobile"] }, async ({ page }) => {
  await mockApi(page);
  let finished = false;
  let todoTotal = 1;
  const running = {
    conversation_id: "c1",
    prospect_id: 1,
    state: "running",
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    steps: [],
    prospect: { id: 1, first_name: "Marie", last_name: "Dupont", email: null },
  };
  await page.route("**/api/v1/agent/activity", (route) => route.fulfill({ json: finished ? [] : [running] }));
  await page.route(/\/api\/v1\/todo\?/, (route) =>
    route.fulfill({ json: { items: [], total: todoTotal, limit: 1, offset: 0, counts: {} } }),
  );
  await open(page);
  const working = page.getByRole("button", { name: "L’agent rédige… · activité de l’agent" });
  await expect(working).toBeVisible();
  await expect(page.getByRole("link", { name: "1 à traiter" })).toBeVisible();
  // Mobile compris : la bulle ne fait pas déborder la page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await auditA11y(page, "bulle de l'agent au travail");
  // L'agent termine : le brouillon arrive dans la file.
  todoTotal = 2;
  finished = true;
  await expect(page.getByRole("button", { name: "Terminé · Marie Dupont · activité de l’agent" })).toBeVisible({ timeout: 10_000 });
  await expect(working).toBeHidden();
  await expect(page.getByText("Un nouvel élément à traiter")).toBeVisible();
  await expect(page.getByRole("link", { name: "2 à traiter" })).toBeVisible();
  await auditA11y(page, "nouvel élément à traiter");
  await page.getByRole("button", { name: "Ouvrir À traiter" }).click();
  await page.waitForURL("**/todo");
});

/** État des tâches de fond au repos, aux heures du moment (relevée il y a 40 s, prochaine dans 60 s). */
const idle = () => ({
  email: { enabled: true, phase: null, last_run_at: new Date(Date.now() - 40_000).toISOString(), next_run_at: new Date(Date.now() + 60_000).toISOString(), failed: false },
  outbox: { waiting: 0, sending: 0 },
  follow_ups: { running: 0, started_at: null },
});

test("tâches de fond : un envoi en cours fait apparaître la bulle, avec la relève et les messages en attente (D-56)", { tag: ["@mobile"] }, async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/v1/agent/activity", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/agent/background", (route) =>
    route.fulfill({ json: { ...idle(), outbox: { waiting: 3, sending: 2 }, follow_ups: { running: 1, started_at: new Date().toISOString() } } }),
  );
  await open(page);
  const bubble = page.getByRole("button", { name: "Envoi de 2 messages… · activité de l’agent" });
  await expect(bubble).toBeVisible();
  await bubble.click();
  const tasks = page.getByRole("dialog", { name: "Activité de l’agent" }).getByRole("region", { name: "Tâches de fond" });
  await expect(tasks).toContainText(/Boîte relevée à l’instant|Boîte relevée il y a 1 min/);
  await expect(tasks).toContainText("prochaine relève dans");
  await expect(tasks).toContainText("2 messages en cours d’envoi");
  await expect(tasks).toContainText("3 messages validés en attente d’envoi");
  await expect(tasks).toContainText("1 relance en cours");
  // Nombres seulement : aucun nom ni contenu dans les tâches de fond.
  await expect(tasks).not.toContainText("Marie");
  await auditA11y(page, "bulle : tâches de fond");
});

test("tâches de fond : rien en cours, la bulle reste cachée ; un échec de la boîte la montre en orange (D-56)", async ({ page }) => {
  await mockApi(page, { role: "ADMIN" });
  let failed = false;
  await page.route("**/api/v1/agent/activity", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/agent/background", (route) =>
    route.fulfill({ json: (() => { const state = idle(); return { ...state, email: { ...state.email, failed } }; })() }),
  );
  await open(page);
  await expect(page.getByRole("button", { name: /activité de l’agent/ })).toHaveCount(0);
  failed = true;
  const bubble = page.getByRole("button", { name: "Boîte email : échec du dernier passage · activité de l’agent" });
  await expect(bubble).toBeVisible({ timeout: 20_000 });
  await bubble.click();
  const tasks = page.getByRole("region", { name: "Tâches de fond" });
  await expect(tasks).toContainText("échec au dernier passage");
  // L'administrateur peut ouvrir le détail ; le détail lui-même n'apparaît jamais dans la bulle.
  await expect(tasks.getByRole("link", { name: "Voir le détail" })).toHaveAttribute("href", "/integrations?c=email");
});

import { expect, test, type Page } from "@playwright/test";
import { auditA11y } from "./a11y";

const A = "a".repeat(32);
const B = "b".repeat(32);
const C = "c".repeat(32);
const NEW = "d".repeat(32);

const indicators = (conform: [number, number], offers: number, questions: number) => [
  {
    key: "conform",
    label: "Conversations conformes",
    group: "Conformité",
    value: conform[0] / conform[1],
    display: `${conform[0]}/${conform[1]} (${Math.round((100 * conform[0]) / conform[1])} %)`,
    better: "up",
    kind: "rate",
  },
  {
    key: "advisor_offers",
    label: "Offres de conseiller",
    group: "Technique de vente",
    value: offers,
    display: String(offers),
    better: "down",
    kind: "number",
  },
  {
    key: "repeated_questions",
    label: "Questions reposées",
    group: "Technique de vente",
    value: questions,
    display: String(questions),
    better: "down",
    kind: "number",
  },
];

const run = (over: Record<string, unknown>) => ({
  suite: "conversations",
  suite_label: "Conversations",
  notes: "",
  source: "import",
  status: "done",
  settings: {},
  model: "gemini/gemini-3.1-flash-lite",
  created_at: "2026-11-17T10:00:00Z",
  indicators: [],
  ...over,
});

const RUNS = [
  run({ id: B, label: "conv-apres-1", ran_at: "2026-11-17T11:00:00Z", indicators: indicators([8, 9], 0, 3) }),
  run({ id: A, label: "conv-avant-2", ran_at: "2026-11-16T11:00:00Z", indicators: indicators([8, 9], 5, 6) }),
  run({
    id: C,
    suite: "agent",
    suite_label: "Cas un par un",
    label: "eval-avant-2",
    ran_at: "2026-11-15T11:00:00Z",
    indicators: [{ ...indicators([45, 49], 0, 0)[0], label: "Cas conformes" }],
  }),
];

const CATALOG = {
  suites: [
    { key: "agent", label: "Cas un par un", items: [{ id: "hb_cpf", title: "CPF ?", group: "hors_base" }], categories: ["hors_base"], ablations: ["sans-rag"] },
    {
      key: "conversations",
      label: "Conversations",
      items: [
        { id: "parcours_rdv_ebihar", title: "Parcours jusqu’au rendez-vous", turns: 4, live_only: false },
        { id: "sans_redemande", title: "Sans redemande", turns: 3, live_only: false },
      ],
    },
    {
      key: "simulation",
      label: "Prospects simulés",
      items: [
        { id: "etudiant_m1_hesitant", title: "Étudiant en M1, hésitant", turns: 6 },
        { id: "presse_rendez_vous", title: "Prospect pressé", turns: 5 },
      ],
    },
    { key: "kb", label: "Base de connaissances", items: [{ id: "0", title: "Durée ?", group: "ebihar_students" }] },
  ],
  model: { available: true, name: "gemini/gemini-3.1-flash-lite" },
  embeddings: { available: true, name: "gemini/gemini-embedding-001" },
  rag_min_score: 0.6,
  llm_calls_per_turn: 2,
  simulation_calls_per_turn: 3,
  running: null,
};

const DETAIL = {
  ...RUNS[0],
  report: {
    summary: {},
    conversations: [
      {
        id: "arret_en_cours",
        title: "Désinscription en cours de route",
        ok: false,
        turns: [
          { id: "arret_en_cours#1", ok: false },
          { id: "arret_en_cours#2", ok: true },
        ],
        issues: ["arret_en_cours#1 : transfert attendu"],
        transcript: [
          { role: "prospect", text: "Les cours sont-ils en français ?" },
          { role: "agent", text: "Je préfère laisser un conseiller vous apporter cette précision." },
          { role: "prospect", text: "STOP" },
        ],
      },
    ],
  },
};

type Calls = { posts: { path: string; body: unknown }[]; cases: { method: string; path: string; body: unknown }[] };

/** Cas du dépôt et vocabulaire servis par `GET /evaluations/cases` (D-65). */
const BUILTIN_CASE = {
  id: "kb_duree_ebihar",
  category: "question_couverte",
  message: "Combien de temps dure le Master 2 eBIHAR ?",
  target: "ebihar_students",
  channel: "email",
  intents: ["question"],
  actions: ["continue_conversation"],
  handoff: false,
  handoff_reasons: [],
  must_mention: ["10 mois|dix mois"],
  subject: null,
  words: [],
  custom: false,
};
const VOCABULARY = {
  intents: ["question", "interested", "opt_out", "other"],
  actions: ["continue_conversation", "propose_meeting", "human_handoff", "nurture"],
  handoff_reasons: ["question_hors_base", "situation_sensible"],
  channels: ["email", "facebook", "instagram"],
};

async function mockApi(page: Page, opts: { role?: string; custom?: Record<string, unknown>[] } = {}) {
  const calls: Calls = { posts: [], cases: [] };
  let custom: Record<string, unknown>[] = opts.custom ?? [];
  const stores: Record<string, Record<string, unknown>[]> = {};
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    const method = request.method();
    let body: unknown = { detail: "Introuvable" };
    let code = 200;
    if (path === "/auth/login") body = { access_token: "t" };
    else if (path === "/auth/me") body = { id: 1, username: "admin", role: opts.role ?? "ADMIN", email: "a@example.com" };
    else if (path === "/todo") body = { items: [], total: 0, limit: 1, offset: 0, counts: {} };
    else if (path === "/agent/mode") body = { mode: "assisted" };
    else if (path === "/knowledge/documents") body = [{ slug: "master-ebihar", title: "Master eBIHAR", chunks: 3 }];
    else if (path === "/evaluations" && method === "GET") body = RUNS;
    else if (path === "/evaluations/catalog") {
      const agent = CATALOG.suites[0];
      const items = [...agent.items, ...custom.map((c) => ({ id: c.id, title: c.message, group: c.category, custom: true }))];
      body = { ...CATALOG, suites: [{ ...agent, items }, ...CATALOG.suites.slice(1)] };
    } else if (path === "/evaluations/console/export") {
      body = { version: 1, cases: custom, conversations: [], personas: [], kb: [] };
    } else if (path === "/evaluations/console/import") {
      calls.cases.push({ method, path, body: request.postDataJSON() });
      body = { cases: { added: 1, skipped: 0 }, conversations: { added: 0, skipped: 0 }, personas: { added: 0, skipped: 0 }, kb: { added: 2, skipped: 1 } };
    } else if (path.startsWith("/evaluations/custom-")) {
      const kind = path.split("/")[2];
      const store = (stores[kind] ??= []);
      const id = path.split("/")[3];
      const sent = method === "GET" || method === "DELETE" ? null : (request.postDataJSON() as Record<string, unknown>);
      if (method !== "GET") calls.cases.push({ method, path, body: sent });
      if (method === "GET") body = store;
      else if (method === "POST") {
        code = 201;
        body = { ...sent, id: `perso_${kind}_${store.length + 1}` };
        store.push(body as Record<string, unknown>);
      } else if (method === "PUT") body = { ...sent, id };
      else {
        stores[kind] = store.filter((c) => c.id !== id);
        await route.fulfill({ status: 204, body: "" });
        return;
      }
    } else if (path === "/evaluations/cases" && method === "GET") body = { builtin: [BUILTIN_CASE], custom, vocabulary: VOCABULARY };
    else if (path.startsWith("/evaluations/cases")) {
      const sent = method === "DELETE" ? null : (request.postDataJSON() as Record<string, unknown>);
      calls.cases.push({ method, path, body: sent });
      const id = path.split("/")[3];
      if (method === "POST") {
        code = 201;
        body = { ...sent, id: `perso_${custom.length + 1}`, custom: true };
        custom = [...custom, body as Record<string, unknown>];
      } else if (method === "PUT") {
        body = { ...sent, id, custom: true };
        custom = custom.map((c) => (c.id === id ? (body as Record<string, unknown>) : c));
      } else {
        code = 204;
        custom = custom.filter((c) => c.id !== id);
        await route.fulfill({ status: 204, body: "" });
        return;
      }
    }
    else if (path === "/evaluations" && method === "POST") {
      calls.posts.push({ path, body: request.postDataJSON() });
      code = 202;
      body = run({ id: NEW, label: "Mesure D-34", ran_at: "2026-11-17T12:00:00Z", status: "running", source: "app" });
    } else if (path === "/evaluations/import") {
      calls.posts.push({ path, body: request.postDataJSON() });
      code = 201;
      body = RUNS[1];
    } else if (path === `/evaluations/${B}`) body = DETAIL;
    else if (path === `/evaluations/${NEW}`)
      body = run({ id: NEW, label: "Mesure D-34", ran_at: "2026-11-17T12:00:00Z", status: "running", progress: { done: 1, total: 2, ok: 1 } });
    else code = 404;
    await route.fulfill({ status: code, json: body });
  });
  return calls;
}

async function open(page: Page, path = "/evaluation") {
  await page.goto("/login");
  await page.getByLabel("Email ou nom").fill("admin");
  await page.getByLabel("Mot de passe").fill("x");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  await page.goto(path);
}

test("historique, comparaison avant/après et évolution d’un indicateur", async ({ page }) => {
  await mockApi(page);
  await open(page);
  await expect(page.getByRole("heading", { level: 1, name: "Évaluation" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Évaluation" })).toBeVisible(); // entrée du menu
  await expect(page.getByRole("row", { name: /conv-apres-1/ })).toBeVisible();
  await expect(page.getByText("3 passages")).toBeVisible();
  await auditA11y(page, "évaluation : historique");

  await page.getByRole("tab", { name: "Comparer" }).click();
  await expect(page).toHaveURL(/tab=compare/);
  // Par défaut : l'avant-dernier (avant) et le dernier (après) passage de la suite.
  await expect(page.getByText("2 indicateurs en progrès, 0 en recul, 1 inchangé.")).toBeVisible();
  const offers = page.getByRole("row", { name: /Offres de conseiller/ });
  await expect(offers).toContainText("−5 · en progrès");
  await auditA11y(page, "évaluation : comparaison");

  await page.getByRole("tab", { name: "Évolution" }).click();
  await expect(page.getByRole("group", { name: /Conversations conformes : évolution sur 2 passages/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /conv-avant-2/ })).toContainText("8/9");
  await auditA11y(page, "évaluation : évolution");
});

test("lancer avec le vrai modèle demande une confirmation qui annonce les appels", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page, "/evaluation?tab=launch");
  await page.getByLabel("Nom du passage").fill("Mesure D-34");
  await page.getByRole("button", { name: "Lancer l’évaluation" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("2 éléments, environ 14 appels à gemini/gemini-3.1-flash-lite");
  await dialog.getByRole("button", { name: "Lancer" }).click();
  await expect(page).toHaveURL(new RegExp(`/evaluation/${NEW}$`));
  expect(calls.posts[0].body).toMatchObject({ suite: "conversations", label: "Mesure D-34", live: true, pause: 4, ids: [], cleanup: true });
  await expect(page.getByText("1 sur 2 joués, 1 conformes.")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Avancement du passage" })).toHaveAttribute("aria-valuetext", /^50\s%$/);
  await expect(page.getByRole("button", { name: "Annuler le passage" })).toBeVisible();
});

test("prospects simulés : passages par profil et appels annoncés (un de plus par message)", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page, "/evaluation?tab=launch");
  await page.getByRole("tab", { name: "Prospects simulés" }).click();
  await page.getByLabel("Nom du passage").fill("Simulation D-44");
  await page.getByLabel("Passages par profil").fill("2");
  await page.getByRole("button", { name: "Lancer l’évaluation" }).click();
  // (6 + 5) messages au plus × 2 passages × 3 appels (le prospect simulé en ajoute un).
  await expect(page.getByRole("alertdialog")).toContainText("2 éléments, environ 66 appels");
  await page.getByRole("alertdialog").getByRole("button", { name: "Lancer" }).click();
  expect(calls.posts[0].body).toMatchObject({ suite: "simulation", label: "Simulation D-44", live: true, passes: 2, ids: [] });
});

test("détail d’un passage : indicateurs, puis l’échange complet d’une conversation", async ({ page }) => {
  await mockApi(page);
  await open(page, `/evaluation/${B}`);
  await expect(page.getByRole("heading", { level: 1, name: /conv-apres-1/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Questions reposées/ })).toContainText("3");
  await expect(page.getByRole("link", { name: "Comparer au précédent" })).toHaveAttribute("href", new RegExp(`a=${A}&b=${B}`));
  await page.getByRole("tab", { name: "Détail" }).click();
  await page.getByRole("row", { name: /Désinscription en cours de route/ }).click();
  const panel = page.getByRole("dialog", { name: "Désinscription en cours de route" });
  await expect(panel.getByText("Je préfère laisser un conseiller vous apporter cette précision.")).toBeVisible();
  await expect(panel.getByText("arret_en_cours#1 : transfert attendu")).toBeVisible();
  await expect(page).toHaveURL(/tab=details&item=arret_en_cours/);
  await auditA11y(page, "évaluation : échange d’une conversation");
});

test("importer un rapport de la ligne de commande", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: "Importer un rapport" }).first().click();
  const panel = page.getByRole("dialog", { name: "Importer un rapport" });
  const report = { meta: { model: "gemini/x" }, summary: { conform: { ok: 8, total: 9 } }, conversations: [{ id: "x", ok: true, turns: [] }] };
  await panel.locator('input[type="file"]').setInputFiles({ name: "conv-apres-2.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(report)) });
  await expect(panel.getByText("Reconnu : Conversations, 1 élément.")).toBeVisible();
  await expect(panel.getByLabel("Nom du passage")).toHaveValue("conv-apres-2");
  await panel.getByRole("button", { name: "Importer" }).click();
  await expect(page.getByText("Rapport importé")).toBeVisible();
  expect(calls.posts[0]).toMatchObject({ path: "/evaluations/import", body: { label: "conv-apres-2", file_name: "conv-apres-2.json", report } });
});

test("réservée aux administrateurs", async ({ page }) => {
  await mockApi(page, { role: "ADVISOR" });
  await open(page);
  await expect(page.getByText("L’évaluation de l’agent est réservée aux administrateurs.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Évaluation" })).toHaveCount(0);
});

test("normalisation : un seul bouton primaire, titres hiérarchisés, audit strict sur chaque écran", async ({ page }) => {
  // Six écrans et six audits stricts : le serveur de développement compile chaque écran au premier accès.
  test.setTimeout(90_000);
  await mockApi(page);
  const primaries = () => page.getByRole("main").locator(".button--primary").filter({ visible: true });
  await open(page);
  for (const [tab, name] of [["history", "Historique"], ["launch", "Lancer"], ["cases", "Cas de test"], ["compare", "Comparer"], ["evolution", "Évolution"]] as const) {
    await page.goto(tab === "history" ? "/evaluation" : `/evaluation?tab=${tab}`);
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    await page.waitForLoadState("networkidle");
    // Une seule action principale par écran ; dans Lancer, c'est le bouton du formulaire.
    await expect(primaries()).toHaveCount(1);
    if (tab === "launch") await expect(primaries()).toHaveText("Lancer l’évaluation");
    await auditA11y(page, `évaluation : ${name}`, [], { strict: true });
  }
  // Évolution : tableau de la console, la ligne ouvre le passage.
  await page.getByRole("row", { name: /conv-avant-2/ }).click();
  await expect(page).toHaveURL(new RegExp(`/evaluation/${A}$`));
  // Détail d'un passage (servi par l'API simulée pour B) : titre, indicateurs en h2, audit strict.
  await page.goto(`/evaluation/${B}`);
  await expect(page.getByRole("heading", { level: 1, name: /conv-apres-1/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await auditA11y(page, "évaluation : passage", [], { strict: true });
  // Passage introuvable : titre de page, retour à l'historique.
  await page.goto(`/evaluation/${"e".repeat(32)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Passage introuvable" })).toBeVisible();
  await auditA11y(page, "évaluation : passage introuvable", [], { strict: true });
});

const MY_CASE = {
  ...BUILTIN_CASE,
  id: "perso_1",
  category: "prix_sans_source",
  message: "Combien coûte le master ?",
  intents: ["question"],
  actions: [],
  handoff: true,
  handoff_reasons: ["question_hors_base"],
  must_mention: [],
  notes: "Question fréquente au salon",
  custom: true,
};

test("cas de test : créer un cas dans la console, avec ses attentes (D-65)", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page, "/evaluation?tab=cases");
  await expect(page.getByRole("heading", { name: "Aucun cas créé dans la console" })).toBeVisible();
  await auditA11y(page, "évaluation : cas de test vides", [], { strict: true });
  await page.getByRole("button", { name: "Nouveau cas" }).click();
  const panel = page.getByRole("dialog", { name: "Nouveau cas" });
  const create = panel.getByRole("button", { name: "Créer le cas" });
  await expect(create).toBeDisabled();
  await panel.getByLabel("Message du prospect").fill("Est-ce que le master se suit à distance ?");
  await panel.getByLabel("Catégorie").fill("question_couverte");
  await expect(panel.getByText("Indiquez au moins une attente")).toBeVisible();
  await panel.getByRole("checkbox", { name: "Question" }).press("Space");
  await panel.getByRole("tab", { name: "Interdit" }).click();
  await panel.getByLabel("Mots qui doivent apparaître dans la réponse").fill("en ligne|à distance\n");
  await auditA11y(page, "évaluation : nouveau cas", [], { strict: true });
  await create.click();

  await expect(page.getByText("Cas de test créé", { exact: true })).toBeVisible();
  expect(calls.cases[0]).toMatchObject({
    method: "POST",
    path: "/evaluations/cases",
    body: {
      category: "question_couverte",
      message: "Est-ce que le master se suit à distance ?",
      intents: ["question"],
      handoff: false,
      handoff_reasons: [],
      must_mention: ["en ligne|à distance"],
      words: [],
    },
  });
  const mine = page.getByRole("region", { name: "Cas créés dans la console" });
  await expect(mine.getByText("« Est-ce que le master se suit à distance ? »")).toBeVisible();
  await expect(mine.getByText("Mentionne « en ligne » ou « à distance »")).toBeVisible();
  await expect(mine.getByText("Pas de transfert")).toBeVisible();
});

test("cas de test : modifier, importer et exporter le fichier, supprimer après confirmation", async ({ page }) => {
  const calls = await mockApi(page, { custom: [MY_CASE] });
  await open(page, "/evaluation?tab=cases");
  const mine = page.getByRole("region", { name: "Cas créés dans la console" });
  await expect(mine.getByText("Transfert : question_hors_base").or(mine.getByText(/Transfert : Question hors base/))).toBeVisible();
  await auditA11y(page, "évaluation : cas de test", [], { strict: true });

  await mine.getByRole("button", { name: "Modifier le cas perso_1" }).click();
  const panel = page.getByRole("dialog", { name: "Modifier le cas" });
  await expect(panel.getByLabel("Message du prospect")).toHaveValue("Combien coûte le master ?");
  await panel.getByLabel("Message du prospect").fill("Combien coûte le master eBIHAR ?");
  await panel.getByRole("button", { name: "Enregistrer le cas" }).click();
  await expect(page.getByText("Cas de test enregistré", { exact: true })).toBeVisible();
  expect(calls.cases.at(-1)).toMatchObject({ method: "PUT", path: "/evaluations/cases/perso_1" });

  // D-68 : plus de cas du dépôt dans la console ; le contenu d'une campagne passe par un fichier.
  await expect(page.getByText(/Cas fournis avec l’application/)).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter" }).click();
  expect((await download).suggestedFilename()).toMatch(/^cas-de-test-\d{4}-\d{2}-\d{2}\.json$/);
  const pack = { version: 1, cases: [MY_CASE], kb: [{ question: "Combien coûte le master ?", expect: "master-ebihar-2026-cout" }] };
  await page.getByLabel("Fichier de cas de test à importer").setInputFiles({ name: "campagne.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(pack)) });
  await expect(page.getByText("1 cas un par un, 2 questions sur la base ; 1 déjà présent")).toBeVisible();
  expect(calls.cases.at(-1)).toMatchObject({ method: "POST", path: "/evaluations/console/import", body: pack });

  await mine.getByRole("button", { name: "Supprimer le cas perso_1" }).click();
  await page.getByRole("alertdialog", { name: "Supprimer ce cas de test ?" }).getByRole("button", { name: "Supprimer le cas" }).click();
  await expect(page.getByText("Cas de test supprimé", { exact: true })).toBeVisible();
  expect(calls.cases.at(-1)).toMatchObject({ method: "DELETE", path: "/evaluations/cases/perso_1" });
  await expect(page.getByRole("heading", { name: "Aucun cas créé dans la console" })).toBeVisible();
});

test("un seul ordre des suites partout : filtres, lancement, cas de test", async ({ page }) => {
  await mockApi(page);
  await open(page, "/evaluation?tab=launch");
  const order = ["Cas un par un", "Conversations", "Prospects simulés", "Base de connaissances"];
  await expect(page.getByRole("tablist", { name: "Suite à jouer" }).getByRole("tab")).toHaveText(order);
  await page.getByRole("tab", { name: "Cas de test" }).click();
  await expect(page.getByRole("tablist", { name: "Sorte d’élément" }).getByRole("tab")).toHaveText(order);
});

test("lancer : la console ne joue que ses éléments, avec le vrai modèle (D-68)", async ({ page }) => {
  const calls = await mockApi(page, { custom: [MY_CASE] });
  await open(page, "/evaluation?tab=launch");
  await page.getByRole("tab", { name: "Cas un par un" }).click();
  await expect(page.getByRole("tablist", { name: "Modèle" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Éléments joués : 2 sur 2/ })).toBeVisible();
  await page.getByRole("button", { name: "Lancer l’évaluation" }).click();
  const confirm = page.getByRole("alertdialog");
  if (await confirm.isVisible()) await confirm.getByRole("button", { name: /Lancer/ }).click();
  await expect.poll(() => calls.posts.length).toBe(1);
  expect(calls.posts[0].body).toMatchObject({ suite: "agent", live: true, custom: true, ids: [] });
});

test("conversations écrites dans la console : messages et attentes, puis lancement en vrai modèle (D-66)", async ({ page }) => {
  test.setTimeout(90_000);
  const calls = await mockApi(page);
  await open(page, "/evaluation?tab=cases&suite=conversations");
  await expect(page.getByRole("heading", { name: "Aucune conversation créée dans la console" })).toBeVisible();
  await expect(page.getByText(/Une conversation enchaîne les messages d’un prospect/)).toBeVisible();
  await auditA11y(page, "évaluation : conversations de la console vides", [], { strict: true });
  await page.getByRole("button", { name: "Nouvelle conversation" }).click();
  const panel = page.getByRole("dialog", { name: "Nouvelle conversation" });
  await panel.getByLabel("Titre de la conversation").fill("Question puis conseiller");
  await panel.getByLabel("Ce que dit le prospect (message 1)").fill("Le master se suit-il en ligne ?");
  await panel.getByLabel("Mots attendus dans la réponse au message 1").fill("en ligne");
  await panel.getByRole("button", { name: "Ajouter un message" }).click();
  await panel.getByLabel("Ce que dit le prospect (message 2)").fill("Je voudrais parler à un conseiller.");
  await panel.getByRole("tablist", { name: "Transfert attendu au message 2" }).getByRole("tab", { name: "Attendu" }).click();
  await auditA11y(page, "évaluation : nouvelle conversation", [], { strict: true });
  await panel.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(page.getByText("Conversation créée", { exact: true })).toBeVisible();
  expect(calls.cases[0]).toMatchObject({
    method: "POST",
    path: "/evaluations/custom-conversations",
    body: {
      title: "Question puis conseiller",
      turns: [
        { says: "Le master se suit-il en ligne ?", must_mention: ["en ligne"], handoff: null },
        { says: "Je voudrais parler à un conseiller.", handoff: true },
      ],
    },
  });
  const mine = page.getByRole("region", { name: "Conversations créées dans la console" });
  await expect(mine.getByText("2 messages")).toBeVisible();
  await expect(mine.getByText("Transfert attendu")).toBeVisible();
});

test("profils de prospects simulés écrits dans la console (D-66)", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page, "/evaluation?tab=cases");
  await page.getByRole("tab", { name: "Prospects simulés" }).click();
  await expect(page).toHaveURL(/suite=simulation/);
  await page.getByRole("button", { name: "Nouveau profil" }).click();
  const panel = page.getByRole("dialog", { name: "Nouveau profil" });
  const create = panel.getByRole("button", { name: "Créer", exact: true });
  await panel.getByLabel("Titre du profil").fill("Parent qui se renseigne");
  await expect(create).toBeDisabled();
  await panel.getByLabel("Son objectif").fill("Savoir si le master convient à son fils.");
  await panel.getByLabel("Sa façon d’écrire").fill("Courtois, phrases longues.");
  await panel.getByLabel("Ce qu’il sait de lui").fill("Son fils termine une licence informatique.");
  await panel.getByLabel("Son premier message").fill("Bonjour, je me renseigne pour mon fils.");
  await auditA11y(page, "évaluation : nouveau profil", [], { strict: true });
  await create.click();
  await expect(page.getByText("Profil créé", { exact: true })).toBeVisible();
  expect(calls.cases[0]).toMatchObject({ method: "POST", path: "/evaluations/custom-personas", body: { max_turns: 6 } });
  const mine = page.getByRole("region", { name: "Profils créés dans la console" });
  await mine.getByRole("button", { name: "Supprimer : Parent qui se renseigne" }).click();
  await page.getByRole("alertdialog", { name: "Supprimer ce profil ?" }).getByRole("button", { name: "Supprimer" }).click();
  await expect(page.getByText("Profil supprimé", { exact: true })).toBeVisible();
});

test("questions sur la vraie base de connaissances écrites dans la console (D-67)", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page, "/evaluation?tab=cases");
  await page.getByRole("tab", { name: "Base de connaissances" }).click();
  await expect(page).toHaveURL(/suite=kb/);
  await page.getByRole("button", { name: "Nouvelle question" }).click();
  const panel = page.getByRole("dialog", { name: "Nouvelle question" });
  const create = panel.getByRole("button", { name: "Créer", exact: true });
  await panel.getByLabel("Question du prospect").fill("Combien de temps dure le master ?");
  await expect(create).toBeDisabled();
  await panel.getByLabel("Document qui doit répondre").click();
  await page.getByRole("option", { name: "Master eBIHAR", exact: true }).click();
  await auditA11y(page, "évaluation : nouvelle question sur la base", [], { strict: true });
  await create.click();
  await expect(page.getByText("Question créée", { exact: true })).toBeVisible();
  expect(calls.cases[0]).toMatchObject({
    method: "POST",
    path: "/evaluations/custom-kb",
    body: { expect: "master-ebihar", same_topic: false },
  });
  const mine = page.getByRole("region", { name: "Questions créées dans la console" });
  await expect(mine.getByText("Attendu : Master eBIHAR")).toBeVisible();
});

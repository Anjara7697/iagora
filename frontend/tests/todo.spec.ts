import { expect, test, type Page } from "@playwright/test";
import { auditA11y } from "./a11y";
import { choose } from "./select";

const prospect = {
  id: 1,
  first_name: "Marie",
  last_name: "Dupont",
  email: "marie@example.com",
  stage: "qualified",
  total_score: 80,
  level: "very_hot",
  assigned_advisor_id: null,
};
const draftItem = {
  id: "draft:c1:m1",
  kind: "validation",
  priority: "high",
  conversation_id: "c1",
  prospect,
  channel: "email",
  title: "Brouillon de réponse à valider",
  detail: "Je ne sais pas si je peux financer.",
  created_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  draft: {
    message_id: "m1",
    content: "Bonjour Marie, le financement est possible.",
    sources: ["Financement & OPCO v3"],
    confidence: 0.91,
    created_at: "2026-10-01T10:00:00Z",
  },
  handoff: null,
  recommendation: {
    action: "Valider ou modifier la réponse de l'agent",
    reason: "Objection financement détectée",
    risk: "low",
    confidence: 0.91,
    sources: ["Financement & OPCO v3"],
  },
};
const gapItem = {
  id: "handoff:c2",
  kind: "kb_gap",
  priority: "medium",
  conversation_id: "c2",
  prospect: {
    ...prospect,
    id: 2,
    first_name: "Ahmed",
    last_name: "Belkacem",
    level: "warm",
  },
  channel: "email",
  title: "Lacune de la base de connaissances",
  detail: "Le certificat est-il reconnu par l'État ?",
  created_at: new Date(Date.now() - 4 * 3600_000).toISOString(),
  draft: null,
  handoff: {
    reason: "question_hors_base",
    summary: "Question sans extrait validé.",
    pending_question: "Le certificat est-il reconnu par l'État ?",
    recommended_action: "Répondre à la question",
    identity: {},
  },
  recommendation: {
    action: "Répondre à la question",
    reason: "Question sans extrait validé.",
    risk: "medium",
    confidence: null,
    sources: [],
  },
};

test("candidature directe : le conseiller voit la demande et ses indices", async ({ page }) => {
  await mockApi(page);
  let stage = "new";
  let resolved = false;
  const application = {
    ...gapItem,
    id: "handoff:application",
    kind: "application",
    title: "Candidature à vérifier",
    detail: "J'ai envoyé mon dossier de candidature.",
    prospect: { ...prospect, id: 42, first_name: "Sam", last_name: "Test", email: "sam@demo.example.com" },
    handoff: {
      reason: "candidature_a_verifier",
      summary: "Document : dossier.pdf. Campagne suggérée : eBIHAR. Vérifier le document original.",
      pending_question: "J'ai envoyé mon dossier de candidature.",
      recommended_action: "Vérifier le dossier et confirmer la candidature",
    },
    recommendation: {
      action: "Vérifier le dossier et confirmer la candidature",
      reason: "Document : dossier.pdf. Campagne suggérée : eBIHAR.",
      risk: "medium", confidence: null, sources: [],
    },
  };
  await page.route("**/api/v1/todo?**", route => route.fulfill({ json: {
    items: resolved ? [] : [application], total: resolved ? 0 : 1,
    limit: 50, offset: 0, counts: { application: resolved ? 0 : 1 },
  } }));
  await page.route("**/api/v1/prospects/42", route => route.fulfill({ json: {
    id: 42, campaigns: [{ id: 17, campaign_name: "eBIHAR", source_name: "Email", conversion_stage: stage }],
  } }));
  await page.route("**/api/v1/conversations/c2/resolve-application", async route => {
    expect(route.request().postDataJSON()).toEqual({ membership_id: 17 });
    resolved = true;
    await route.fulfill({ json: { status: "open", handoff: null } });
  });
  await open(page);
  await expect(page.getByRole("button", { name: "Candidatures (1)" })).toBeVisible();
  await page.getByRole("complementary", { name: "Éléments à traiter" })
    .getByRole("button", { name: /Sam Test/ }).click();
  await expect(page.getByText("Campagne suggérée : eBIHAR.").first()).toBeVisible();
  await expect(page.getByText("Vérifier le document original.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Ouvrir la fiche/ })).toHaveAttribute("href", /\/prospects\/42/);
  // Le parcours n'est pas encore à « Candidature déposée » : on le change d'ici.
  let stagePatch: unknown = null;
  await page.route("**/api/v1/campaign-prospects/17", async (route) => {
    stagePatch = route.request().postDataJSON();
    stage = "applied";
    await route.fulfill({ json: { id: 17, conversion_stage: "applied" } });
  });
  const finish = page.getByRole("button", {
    name: "Passer à « Candidature déposée » et terminer",
  });
  await expect(page.getByLabel("Parcours concerné")).toHaveAttribute("data-value", "17");
  await expect(finish).toBeDisabled();
  await page.getByLabel("J’ai contrôlé le dossier original dans la boîte email").press("Space");
  await finish.click();
  await expect(page.getByText("Candidature vérifiée", { exact: true })).toBeVisible();
  await expect(page.getByText("parcours passé à « Candidature déposée »")).toBeVisible();
  expect(stagePatch).toMatchObject({ conversion_stage: "applied" });
  expect(resolved).toBe(true);
  await auditA11y(page, "À traiter");
});

test("email d'admission : le conseiller confirme le bon parcours avec la preuve", async ({
  page,
}) => {
  await mockApi(page);
  const enrollment = {
    ...gapItem,
    id: "handoff:enrollment",
    kind: "enrollment",
    conversation_id: "c3",
    title: "Inscription à confirmer",
    detail: "Admission confirmée",
    prospect: {
      ...prospect,
      id: 52,
      first_name: "Lina",
      email: "lina@demo.example.com",
    },
    handoff: {
      reason: "inscription_a_verifier",
      summary: "Confirmation reçue du service admissions. Vérifier l'email original.",
      pending_question: "Admission confirmée",
      recommended_action: "Vérifier la preuve et confirmer l'inscription",
      evidence_reference: "email de admissions@school.example.com reçu le 28/10/2026",
    },
    recommendation: {
      action: "Vérifier la preuve et confirmer l'inscription",
      reason: "Une confirmation positive a été repérée.",
      risk: "medium",
      confidence: null,
      sources: [],
    },
  };
  await page.route("**/api/v1/todo?**", (route) =>
    route.fulfill({
      json: {
        items: [enrollment],
        total: 1,
        limit: 50,
        offset: 0,
        counts: { enrollment: 1 },
      },
    }),
  );
  await page.route("**/api/v1/prospects/52", (route) =>
    route.fulfill({
      json: {
        id: 52,
        campaigns: [
          {
            id: 27,
            campaign_name: "eBIHAR",
            source_name: "Dossier email",
            conversion_stage: "applied",
          },
        ],
      },
    }),
  );
  let submitted: Record<string, unknown> | null = null;
  await page.route(
    "**/api/v1/conversations/c3/confirm-enrollment-email",
    async (route) => {
      submitted = route.request().postDataJSON();
      await route.fulfill({ json: { status: "open", handoff: null } });
    },
  );

  await open(page);
  await expect(page.getByRole("button", { name: "Inscriptions (1)" })).toBeVisible();
  await page
    .getByRole("complementary", { name: "Éléments à traiter" })
    .getByRole("button", { name: /Lina Dupont/ })
    .click();
  await choose(page.getByLabel("Parcours confirmé par la preuve"), "27");
  await page.getByLabel("Note facultative").fill("Identité vérifiée");
  await page
    .getByRole("button", { name: "Confirmer l’inscription", exact: true })
    .click();
  await expect(page.getByText("Inscription confirmée", { exact: true })).toBeVisible();
  expect(submitted).toEqual({
    membership_id: 27,
    evidence_reference: "email de admissions@school.example.com reçu le 28/10/2026",
    note: "Identité vérifiée",
  });
});

test("pagination et lien direct vers une tâche hors de la page courante", async ({
  page,
}) => {
  await mockApi(page);
  await page.route("**/api/v1/todo?**", (route) => {
    const offset = Number(
      new URL(route.request().url()).searchParams.get("offset"),
    );
    return route.fulfill({
      json: {
        items: offset ? [gapItem] : [draftItem],
        total: 51,
        limit: 50,
        offset,
        counts: { validation: 50, kb_gap: 1 },
      },
    });
  });
  await page.route("**/api/v1/todo/item?**", (route) =>
    route.fulfill({
      json: { ...gapItem, id: "handoff:old", conversation_id: "old" },
    }),
  );
  await open(page);
  await expect(page.getByText("1-50 sur 51")).toBeVisible();
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(
    page.getByRole("button", { name: /Ahmed Belkacem/ }),
  ).toBeVisible();
  // La page est dans l'URL : ouvrir un élément puis revenir garde la page 2.
  await expect(page).toHaveURL(/page=2/);
  await page.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(page).toHaveURL(/page=2&id=handoff%3Ac2/);
  await page.reload();
  await expect(page.getByText("51-51 sur 51")).toBeVisible();
  await page.getByRole("button", { name: "Page 1" }).click();
  await expect(page).not.toHaveURL(/page=/);
  await expect(page.getByRole("button", { name: /Marie Dupont/ })).toBeVisible();
  await page.goto("/todo?id=handoff%3Aold");
  await expect(
    page.getByText("Question sans extrait validé.").first(),
  ).toBeVisible();
});

type Calls = { posts: { path: string; method: string; body: unknown }[] };

async function mockApi(
  page: Page,
  opts: { role?: string; mode?: string; truncated?: boolean } = {},
) {
  const calls: Calls = { posts: [] };
  // Liste mutable (validation, refus, régénération) : types libres, comme une réponse de l'API.
  type Item = Omit<typeof draftItem, "draft" | "handoff"> & { draft: (typeof draftItem)["draft"] & { instruction?: string | null } | null; handoff: unknown };
  let items: Item[] = [draftItem, gapItem] as Item[];
  let suggestion: Record<string, unknown> | null = null;
  const decisions: unknown[] = [];
  let mode = opts.mode ?? "assisted";
  await page.context().route("**/api/v1/**", async (route) => {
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
    else if (path === "/todo") {
      const kind = url.searchParams.get("kind");
      const rows = items.filter((i) => !kind || i.kind === kind);
      const counts: Record<string, number> = {};
      for (const i of items) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
      body = { items: rows, total: rows.length, limit: 100, offset: 0, counts, truncated: !!opts.truncated };
    } else if (path === "/todo/treated")
      body = { items: decisions, total: decisions.length, hours: 24, truncated: !!opts.truncated };
    else if (path === "/agent/mode" && request.method() === "GET")
      body = { mode };
    else if (path === "/agent/mode") {
      mode = (request.postDataJSON() as { mode: string }).mode;
      calls.posts.push({ path, method: "PUT", body: request.postDataJSON() });
      body = { mode };
    } else if (path.startsWith("/conversations/c1/drafts/")) {
      const action = path.split("/").pop();
      const current = items.find((i) => i.conversation_id === "c1" && i.draft) ?? draftItem;
      calls.posts.push({
        path,
        method: request.method(),
        body: request.postDataJSON(),
      });
      if (action === "approve" || action === "reject") {
        items = items.filter((i) => i.id !== current.id);
        const payload = request.postDataJSON() as { content?: string; reason?: string };
        decisions.push({
          id: current.id, conversation_id: "c1", prospect, channel: "email",
          decision: action === "approve" ? "approved" : "rejected",
          decided_at: new Date().toISOString(), decided_by: 7,
          edited: !!payload.content, content: payload.content ?? draftItem.draft.content,
          reason: payload.reason ?? null,
          execution: action === "approve" ? "approved" : "rejected",
          execution_detail: null,
        });
      }
      code = action === "regenerate" ? 201 : 200;
      body = { ok: true };
      if (action === "regenerate") {
        // Comme le serveur : l'ancienne version est remplacée par un nouveau brouillon (nouvel identifiant).
        const payload = (request.postDataJSON() ?? {}) as { instruction?: string };
        const regenerated: Item = {
          ...current,
          id: "draft:c1:m2",
          draft: { ...draftItem.draft, message_id: "m2", content: "Bonjour Marie, voici une version plus courte.", instruction: payload.instruction ?? null },
        };
        items = items.map((i) => (i.id === current.id ? regenerated : i));
        body = { reply: "Bonjour Marie, voici une version plus courte.", handoff_reason: null };
      }
    } else if (path === "/knowledge/suggestions/prefill")
      body = {
        question: "Le certificat est-il reconnu par l'État ?",
        answer: "Oui, le titre est inscrit au RNCP (niveau 7).",
        target_code: "ebihar_students",
        existing: suggestion,
      };
    else if (path === "/knowledge/suggestions" && request.method() === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      calls.posts.push({ path, method: "POST", body: payload });
      suggestion = {
        id: "s1", status: "pending", question: payload.question, answer: payload.answer,
        target_code: payload.target_code, prospect_question: null, conversation_id: "c2",
        prospect_id: 2, proposed_by: "conseiller", created_at: new Date().toISOString(),
        decided_by: null, decided_at: null, reason: null, document_slug: null,
      };
      code = 201;
      body = suggestion;
    } else code = 404;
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
  await page.goto("/todo");
}

test("mobile : traitement lisible et retour explicite à la file", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await open(page);
  const list = page.getByRole("complementary", { name: "Éléments à traiter" });
  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(
    page.getByRole("region", { name: "Brouillon de l’agent" }),
  ).toBeVisible();
  await expect(list).toBeHidden();
  // The response is readable immediately, before scrolling through diagnostics.
  await expect(page.getByText("Bonjour Marie, le financement est possible.")).toBeInViewport();
  const approve = page.getByRole("button", { name: "Valider la réponse", exact: true });
  await approve.scrollIntoViewIfNeeded();
  await expect(approve).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "← Liste des éléments", exact: true })
    .click();
  await expect(list).toBeVisible();
  expect(calls.posts).toHaveLength(0);
});

test("file triée, filtres par type, recommandation et brouillon", async ({
  page,
}) => {
  await mockApi(page);
  await open(page);
  const list = page.getByRole("complementary", { name: "Éléments à traiter" });
  await expect(list.getByText("Marie Dupont")).toBeVisible();
  await expect(list.getByText("Ahmed Belkacem")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tout (2)" })).toBeVisible();
  await expect(list.getByText(/Liste incomplète/)).toHaveCount(0);
  await expect(page.getByLabel("2 en attente")).toBeVisible();

  await page.getByRole("button", { name: "Réponses à compléter (1)" }).click();
  await expect(list.getByText("Marie Dupont")).toHaveCount(0);
  await page.getByRole("button", { name: /^Tout/ }).click();

  await list.getByRole("button", { name: /Marie Dupont/ }).click();
  const detail = page.getByRole("region", { name: "À traiter : Marie Dupont" });
  await expect(detail.getByText("Prochaine action recommandée")).toBeVisible();
  const evidence = detail.getByRole("region", { name: "Éléments pour décider" });
  const draft = detail.getByRole("region", { name: "Brouillon de l’agent" });
  // La décision passe avant les éléments qui l'éclairent (UX-01) : le brouillon précède la recommandation.
  const evidenceNode = await evidence.elementHandle();
  expect(
    await draft.evaluate(
      (el, node) => Boolean(node && el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING),
      evidenceNode,
    ),
  ).toBe(true);
  await expect(draft.getByRole("button", { name: "Valider la réponse", exact: true })).toBeEnabled();
  await expect(detail.getByText("Risque : faible", { exact: true })).toBeVisible();
  await expect(detail.getByLabel("Confiance 91 %")).toBeHidden();
  const sources = detail.getByText("Sources, confiance et contexte", { exact: true });
  await sources.click();
  await expect(detail.getByText("Financement & OPCO v3").first()).toBeVisible();
  await expect(detail.getByLabel("Confiance 91 %")).toBeVisible();
  await expect(
    detail.getByText("Bonjour Marie, le financement est possible."),
  ).toBeVisible();
});

test("liste tronquée par l'API : le conseiller sait que des demandes manquent", async ({ page }) => {
  await mockApi(page, { truncated: true });
  await open(page);
  const list = page.getByRole("complementary", { name: "Éléments à traiter" });
  await expect(list.getByText("Marie Dupont")).toBeVisible();
  await expect(list.getByText(/Liste incomplète : seules les conversations les plus récentes sont lues/)).toBeVisible();
  await page.getByRole("tab", { name: /Traités 24 h/ }).click();
  await expect(list.getByText(/Liste incomplète : seules les conversations les plus récentes sont affichées/)).toBeVisible();
});

test("mobile : risque élevé et absence de sources visibles sans déplier les détails", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await page.route("**/api/v1/todo?**", route => route.fulfill({ json: {
    items: [{ ...draftItem, recommendation: {
      ...draftItem.recommendation, risk: "high", sources: [], confidence: null,
    } }], total: 1, limit: 50, offset: 0, counts: { validation: 1 },
  } }));
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  const detail = page.getByRole("region", { name: "À traiter : Marie Dupont" });
  await expect(detail.getByText("Risque : élevé", { exact: true })).toBeVisible();
  await expect(detail.getByText("Aucune source de la base de connaissances.")).toBeVisible();
  await expect(detail.getByText("Non évaluée", { exact: true })).toBeHidden();
  await detail.getByText("Sources, confiance et contexte", { exact: true }).click();
  await expect(detail.getByText("Non évaluée", { exact: true })).toBeVisible();
  expect(calls.posts).toHaveLength(0);
});

test("approuver une version modifiée envoie le texte au serveur", async ({
  page,
}) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByRole("button", { name: "Modifier", exact: true }).click();
  await page
    .getByLabel("Texte du brouillon")
    .fill("Bonjour Marie, version relue.");
  await page
    .getByRole("button", { name: "Valider la version modifiée" })
    .click();
  await expect(page.getByText("Nouveau")).toHaveCount(0);
  await expect
    .poll(() => calls.posts)
    .toContainEqual({
      path: "/conversations/c1/drafts/m1/approve",
      method: "POST",
      body: { content: "Bonjour Marie, version relue." },
    });
  await expect(page.getByRole("button", { name: /Marie Dupont/ })).toHaveCount(
    0,
  );
  await expect(page.getByText("Réponse validée", { exact: true })).toBeVisible();
  // L'élément suivant s'ouvre pour enchaîner, son titre reçoit le focus.
  await expect(page.getByRole("heading", { name: "Ahmed Belkacem" })).toBeFocused();
  await expect(page).toHaveURL(/id=handoff%3Ac2/);
  await expect(page.getByRole("navigation", { name: "Navigation principale" }).getByLabel("1 en attente")).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "1 à traiter" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Brouillon de l’agent" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Voir la décision" }).click();
  await expect(page).toHaveURL(/tab=treated&id=draft%3Ac1%3Am1/);
  await expect(page.getByRole("group", { name: "Type", exact: true })).toBeHidden();
  const delivery = page.getByRole("region", { name: "État d’envoi" });
  await expect(delivery).toContainText("aucun envoi n’est encore confirmé");
  await expect(page.getByRole("region", { name: "Message traité" })).toContainText("Bonjour Marie, version relue.");
  expect(calls.posts).toHaveLength(1);
  await page.getByRole("tab", { name: "À traiter · 1" }).click();
  await page.getByRole("button", { name: "Examiner la première demande →" }).click();
  await expect(
    page.getByRole("region", { name: "À traiter : Ahmed Belkacem" }),
  ).toBeVisible();
});

test("refuser exige un motif ; régénérer appelle l'agent", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  // Régénérer ouvre la consigne facultative : sans consigne, le corps reste vide.
  await page.getByRole("button", { name: "Régénérer" }).click();
  const regenerate = page.getByRole("alertdialog", { name: "Régénérer la réponse ?" });
  await expect(regenerate.getByLabel("Consigne pour l’agent (facultative)")).toBeFocused();
  await regenerate.getByRole("button", { name: "Régénérer" }).click();
  await expect
    .poll(() => calls.posts.find((p) => p.path.endsWith("/regenerate"))?.body)
    .toEqual({});
  // La nouvelle version s'ouvre aussitôt, marquée, au lieu de l'élément suivant.
  await expect(page.getByText("Nouvelle version prête", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Voir la décision" })).toHaveCount(0);
  await expect(page).toHaveURL(/id=draft%3Ac1%3Am2/);
  const draft = page.getByRole("region", { name: "Brouillon de l’agent" });
  await expect(draft.getByText("Nouvelle version", { exact: true })).toBeVisible();
  await expect(draft).toContainText("Bonjour Marie, voici une version plus courte.");

  await page.getByRole("button", { name: "Refuser le brouillon" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Refuser le brouillon ?" });
  const confirm = dialog.getByRole("button", { name: "Refuser le brouillon" });
  await expect(dialog.getByLabel("Motif du refus")).toBeFocused();
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls.posts.some((p) => p.path.endsWith("/reject"))).toBe(false);
  await page.getByRole("button", { name: "Refuser le brouillon" }).click();
  await dialog.getByLabel("Motif du refus").fill("Ton trop familier");
  await confirm.click();
  await expect
    .poll(() => calls.posts)
    .toContainEqual({
      path: "/conversations/c1/drafts/m2/reject",
      method: "POST",
      body: { reason: "Ton trop familier" },
    });
  await expect(page.getByText("Brouillon refusé", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Voir la décision" }).click();
  const delivery = page.getByRole("region", { name: "État d’envoi" });
  await expect(delivery).toContainText("aucun envoi n’a été demandé");
  await expect(delivery).toContainText("Motif du refus : Ton trop familier");
  await expect(delivery.getByRole("button", { name: "Réessayer l’envoi" })).toHaveCount(0);
});

test("régénérer avec une consigne : raccourcis, limite et envoi", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByRole("button", { name: "Régénérer" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Régénérer la réponse ?" });
  const field = dialog.getByLabel("Consigne pour l’agent (facultative)");
  const shortcuts = dialog.getByRole("group", { name: "Consignes rapides" });
  await shortcuts.getByRole("button", { name: "Plus court" }).click();
  await shortcuts.getByRole("button", { name: "Parle du financement" }).click();
  await expect(field).toHaveValue("Plus court. Parle du financement.");
  await expect(shortcuts.getByRole("button", { name: "Plus court" })).toHaveAttribute("aria-pressed", "true");
  // Un second clic retire le raccourci.
  await shortcuts.getByRole("button", { name: "Plus court" }).click();
  await expect(field).toHaveValue("Parle du financement.");
  await field.fill("x".repeat(400));
  await expect(field).toHaveValue("x".repeat(300));
  await expect(dialog).toContainText("300 / 300 caractères");
  await field.fill("Parle du financement, en deux phrases");
  await dialog.getByRole("button", { name: "Régénérer" }).click();
  await expect
    .poll(() => calls.posts.find((p) => p.path.endsWith("/regenerate"))?.body)
    .toEqual({ instruction: "Parle du financement, en deux phrases" });
  await expect(page.getByText("Nouvelle version prête", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Brouillon de l’agent" })).toContainText(
    "Version rédigée avec la consigne : « Parle du financement, en deux phrases »",
  );
});

test("brouillon modifié : aucune perte sans confirmation", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByRole("button", { name: "Modifier", exact: true }).click();
  await page.getByLabel("Texte du brouillon").fill("Bonjour Marie, version relue.");
  const discard = page.getByRole("alertdialog", { name: "Abandonner les modifications ?" });

  // Changer d'élément : confirmation, « Continuer la saisie » garde le texte.
  await page.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Continuer la saisie" }).click();
  await expect(page).not.toHaveURL(/handoff/);
  await expect(page.getByLabel("Texte du brouillon")).toHaveValue("Bonjour Marie, version relue.");

  // Changer de filtre ou d'onglet : même garde.
  await page.getByRole("button", { name: "Réponses à compléter (1)" }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Continuer la saisie" }).click();
  await page.getByRole("tab", { name: /Traités/ }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Continuer la saisie" }).click();
  await expect(page.getByLabel("Texte du brouillon")).toHaveValue("Bonjour Marie, version relue.");

  // Régénérer une version modifiée : confirmation dédiée.
  await page.getByRole("button", { name: "Régénérer" }).click();
  const regenerate = page.getByRole("alertdialog", { name: "Régénérer la réponse ?" });
  await regenerate.getByRole("button", { name: "Garder ma version" }).click();
  expect(calls.posts).toHaveLength(0);

  // Annuler la modification : confirmation, puis retour au texte de l'agent.
  await page.getByRole("button", { name: "Annuler la modification" }).click();
  await discard.getByRole("button", { name: "Abandonner" }).click();
  await expect(page.getByLabel("Texte du brouillon")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Brouillon de l’agent" })).toContainText(draftItem.draft.content);

  // Sans modification, changer d'élément ne demande rien.
  await page.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  await expect(discard).toHaveCount(0);
  await expect(page).toHaveURL(/id=handoff%3Ac2/);
  expect(calls.posts).toHaveLength(0);
});

test("observateur : consultation seule", async ({ page }) => {
  await mockApi(page, { role: "VIEWER" });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await expect(
    page.getByText(
      "Votre accès observateur permet de consulter les brouillons.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Valider la réponse", exact: true }),
  ).toHaveCount(0);
  // L'observateur voit l'état de l'agent, sans pouvoir l'arrêter.
  await page.getByRole("button", { name: /Menu du compte/ }).click();
  await expect(page.getByRole("dialog", { name: "Menu du compte" })).toContainText("Validation requise");
  await expect(page.getByRole("button", { name: /Arrêt d.urgence/ })).toHaveCount(0);
});

test("arrêt d'urgence et reprise du mode assisté", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  // État de l'agent dans le menu du compte (point sur l'avatar) ; l'arrêt d'urgence passe par une confirmation HeroUI.
  const status = page.getByRole("button", { name: /agent : validation requise/ });
  await expect(status).toBeVisible();
  await status.click();
  await page.getByRole("dialog", { name: "Menu du compte" }).getByRole("button", { name: "Arrêt d’urgence" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Arrêt d’urgence ?" });
  await expect(confirm).toContainText("y compris les messages déjà validés");
  await confirm.getByRole("button", { name: "Arrêter l’agent" }).click();
  await expect(page.getByText("Agent arrêté")).toBeVisible();
  await expect(page.getByRole("button", { name: /agent : arrêté/ })).toBeVisible();
  await expect
    .poll(() => calls.posts)
    .toContainEqual({
      path: "/agent/mode",
      method: "PUT",
      body: { mode: "manual" },
    });
  // Reprise : Annuler ne change rien, Reprendre revient au mode assisté.
  await page.getByRole("button", { name: /agent : arrêté/ }).click();
  await page.getByRole("dialog", { name: "Menu du compte" }).getByRole("button", { name: "Reprendre en mode assisté" }).click();
  const resume = page.getByRole("alertdialog", { name: "Reprendre en mode assisté ?" });
  await expect(resume).toContainText("messages déjà validés");
  await resume.getByRole("button", { name: "Annuler" }).click();
  expect(calls.posts).toHaveLength(1);
  await page.getByRole("button", { name: /agent : arrêté/ }).click();
  await page.getByRole("dialog", { name: "Menu du compte" }).getByRole("button", { name: "Reprendre en mode assisté" }).click();
  await page.getByRole("alertdialog", { name: "Reprendre en mode assisté ?" }).getByRole("button", { name: "Reprendre" }).click();
  await expect(page.getByRole("button", { name: /agent : validation requise/ })).toBeVisible();
});

test("l'arrêt d'urgence est également disponible en mode automatique", async ({
  page,
}) => {
  const calls = await mockApi(page, { role: "ADMIN", mode: "auto" });
  await open(page);
  await page.getByRole("button", { name: /agent : automatique/ }).click();
  await expect(page.getByRole("dialog", { name: "Menu du compte" })).toContainText("Automatique");
  await page.getByRole("dialog", { name: "Menu du compte" }).getByRole("button", { name: "Arrêt d’urgence" }).click();
  await page.getByRole("alertdialog", { name: "Arrêt d’urgence ?" }).getByRole("button", { name: "Arrêter l’agent" }).click();
  await expect(page.getByRole("button", { name: /agent : arrêté/ })).toBeVisible();
  await expect
    .poll(() => calls.posts)
    .toContainEqual({
      path: "/agent/mode",
      method: "PUT",
      body: { mode: "manual" },
    });
});

test("brouillon : objet, pied de message non modifiable et exécution à valider", async ({
  page,
}) => {
  await mockApi(page);
  await page.route("**/api/v1/todo?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("limit") === "50")
      await route.fulfill({
        json: {
          items: [
            {
              ...draftItem,
              draft: {
                ...draftItem.draft,
                subject: "Re: Financement du Master",
                footer: "Répondez STOP pour ne plus recevoir de messages.",
                attachments: [{ id: "f1", label: "Brochure du programme", filename: "brochure.pdf", campaign_id: 1 }],
              },
            },
          ],
          total: 1,
          limit: 50,
          offset: 0,
          counts: { validation: 1 },
        },
      });
    else await route.fallback();
  });
  await open(page);
  await page
    .getByRole("button", { name: /Marie Dupont/ })
    .first()
    .click();
  const draft = page.getByRole("region", { name: "Brouillon de l’agent" });
  await expect(
    draft.getByText("objet : Re: Financement du Master"),
  ).toBeVisible();
  await expect(
    draft.getByText("ajouté automatiquement, non modifiable"),
  ).toBeVisible();
  await expect(
    draft.getByText("Répondez STOP pour ne plus recevoir de messages."),
  ).toBeVisible();
  await expect(draft.getByText("pied de message compris")).toBeVisible();
  // D-42 : le document joint par l'agent est visible et se relit avant validation.
  const attachments = draft.getByRole("list", { name: "Pièces jointes" });
  await expect(attachments.getByText("Brochure du programme")).toBeVisible();
  await expect(attachments.getByText("(brochure.pdf)")).toBeVisible();
  await expect(attachments.getByRole("button", { name: "Relire le document" })).toBeVisible();
  await page.getByText("Sources, confiance et contexte", { exact: true }).click();
  await expect(page.getByText("À valider", { exact: true })).toBeVisible();
});

test("traités : trace de la décision, état d'envoi et nouvelle tentative", async ({
  page,
}) => {
  await mockApi(page);
  const retries: string[] = [];
  let execution = "failed";
  await page.route("**/api/v1/todo/treated", async (route) =>
    route.fulfill({
      json: {
        hours: 24,
        total: 2,
        items: [
          {
            id: "draft:c9:m9",
            conversation_id: "c9",
            prospect: { ...prospect, first_name: "Karim", last_name: "Sylla" },
            channel: "email",
            decision: "approved",
            decided_at: "2026-10-15T09:00:00Z",
            decided_by: 1,
            edited: true,
            content: "Bonjour Karim, voici les informations.",
            reason: null,
            execution,
            execution_detail: execution === "failed" ? "SMTP : envoi refusé" : null,
          },
          {
            id: "draft:c8:m8",
            conversation_id: "c8",
            prospect: { ...prospect, first_name: "Léa", last_name: "Fontaine" },
            channel: "email",
            decision: "rejected",
            decided_at: "2026-10-15T08:00:00Z",
            decided_by: 1,
            edited: false,
            content: "Brouillon refusé.",
            reason: "Ton trop familier",
            execution: "rejected",
            execution_detail: null,
          },
        ],
      },
    }),
  );
  await page.route(
    "**/api/v1/conversations/c9/messages/m9/retry-delivery",
    async (route) => {
      retries.push(route.request().url());
      execution = "sending";
      await route.fulfill({
        json: { id: "m9", metadata: { delivery: "not_sent" } },
      });
    },
  );
  await open(page);
  await page.getByRole("tab", { name: "Traités 24 h · 2" }).click();
  await expect(page.getByRole("complementary", { name: "Éléments à traiter" }).getByRole("status")).toHaveText(
    "2 décisions sur 24 h",
  );
  await page.getByRole("button", { name: /Karim Sylla/ }).click();
  const detail = page.getByRole("region", { name: "Traité : Karim Sylla" });
  await expect(detail.getByText("Échec d’envoi")).toBeVisible();
  await expect(detail.getByText("SMTP : envoi refusé")).toBeVisible();
  await expect(detail.getByText("Validé (modifié)")).toBeVisible();
  await detail.getByRole("button", { name: "Réessayer l’envoi" }).click();
  await expect.poll(() => retries.length).toBe(1);
  await expect(page.getByText("Nouvelle tentative demandée", { exact: true })).toBeVisible();
  await expect(detail.getByRole("heading", { name: "Envoi en cours" })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Réessayer l’envoi" })).toHaveCount(0);
  execution = "sent";
  await detail.getByRole("button", { name: "Actualiser l’état" }).click();
  await expect(detail.getByRole("heading", { name: "Envoyée", exact: true })).toBeVisible();
  expect(retries).toHaveLength(1);
  await page.getByRole("button", { name: /Léa Fontaine/ }).click();
  await expect(
    page.getByText("Motif du refus : Ton trop familier"),
  ).toBeVisible();
});

test("échec de validation : le brouillon reste accessible et aucune réussite n’est annoncée", async ({
  page,
}) => {
  await mockApi(page);
  await page.route("**/api/v1/conversations/c1/drafts/m1/approve", (route) =>
    route.fulfill({
      status: 503,
      json: { detail: "Validation temporairement indisponible" },
    }),
  );
  await open(page);
  await page
    .getByRole("button", { name: "Examiner la première demande →" })
    .click();
  await page
    .getByRole("button", { name: "Valider la réponse", exact: true })
    .click();
  const draft = page.getByRole("region", { name: "Brouillon de l’agent" });
  await expect(draft.getByRole("alert")).toHaveText(
    "Validation temporairement indisponible",
  );
  await expect(
    draft.getByRole("button", { name: "Valider la réponse", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Réponse validée", { exact: true })).toHaveCount(0);
});

for (const role of ["ADVISOR", "VIEWER"]) {
  test(`fiche depuis une demande : retour au filtre et consultation sans perte (${role})`, async ({ page }) => {
    if (role === "VIEWER") await page.setViewportSize({ width: 390, height: 844 });
    const calls = await mockApi(page, { role });
    await page.context().route("**/api/v1/prospects/1", (route) => route.fulfill({ json: {
      ...prospect, phone: null, profile: {}, campaigns: [], consent_status: "granted",
      consent_source: "formulaire", created_at: draftItem.created_at,
    }}));
    await page.context().route("**/api/v1/prospects/1/conversation", (route) => route.fulfill({ json: {
      id: "c1", status: "open", channel: "email", messages: [], handoff: null,
    }}));
    await page.context().route("**/api/v1/prospects/1/agent-runs", (route) => route.fulfill({ json: [] }));
    await page.context().route("**/api/v1/campaigns?**", (route) => route.fulfill({ json: {items: [], total: 0} }));
    await open(page);
    await page.getByRole("button", { name: "Brouillons à valider (1)" }).click();
    await expect(page).toHaveURL(/kind=validation/);
    await page.getByRole("button", { name: /Marie Dupont/ }).click();
    if (role === "ADVISOR") {
      await page.getByRole("button", { name: "Modifier", exact: true }).click();
      await page.getByLabel("Texte du brouillon").fill("Version en cours de relecture.");
    }
    const [profile] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("link", { name: "Ouvrir la fiche prospect dans un nouvel onglet" }).click(),
    ]);
    await profile.setViewportSize(page.viewportSize()!);
    await expect(profile.getByRole("heading", { name: "Marie Dupont", exact: true })).toBeVisible();
    await profile.reload();
    await profile.getByRole("link", { name: "← Revenir à la demande" }).click();
    await expect(profile).toHaveURL(/\/todo\?id=draft%3Ac1%3Am1&kind=validation$/);
    await expect(profile.getByRole("region", { name: "À traiter : Marie Dupont" })).toBeVisible();
    if (role === "ADVISOR") await expect(profile.getByRole("button", { name: "Brouillons à valider (1)" })).toHaveAttribute("aria-pressed", "true");
    if (role === "VIEWER") await expect(profile.getByRole("button", { name: "Valider la réponse", exact: true })).toHaveCount(0);
    await profile.close();
    if (role === "ADVISOR") await expect(page.getByLabel("Texte du brouillon")).toHaveValue("Version en cours de relecture.");
    expect(calls.posts).toHaveLength(0);
  });
}

const blockedDecision = {
  id: draftItem.id,
  conversation_id: "c1",
  prospect,
  channel: "email",
  decision: "approved",
  decided_at: new Date().toISOString(),
  decided_by: 7,
  edited: false,
  content: draftItem.draft.content,
  reason: null,
  execution: "blocked",
  execution_detail: "La messagerie est désactivée.",
};

test("mobile : la confirmation est visible et mène à la décision exacte", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByRole("button", { name: "Valider la réponse", exact: true }).click();
  const result = page.getByText("Réponse validée", { exact: true });
  await expect(result).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Marie Dupont : son état d’envoi est suivi dans « Traités ».")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ahmed Belkacem" })).toBeFocused();
  await page.getByRole("button", { name: "Voir la décision" }).click();
  await expect(page.getByRole("region", { name: "Traité : Marie Dupont" })).toBeVisible();
  await expect(page.getByRole("region", { name: "État d’envoi" })).toContainText("aucun envoi n’est encore confirmé");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(calls.posts).toHaveLength(1);
});

test("décision directe : erreur récupérable et absence dans la fenêtre de 24 heures", async ({ page }) => {
  const calls = await mockApi(page);
  let state: "error" | "missing" | "ready" = "error";
  await page.route("**/api/v1/todo/treated", (route) => state === "error"
    ? route.fulfill({ status: 503, json: { detail: "Historique temporairement indisponible" } })
    : route.fulfill({ json: { hours: 24, total: state === "ready" ? 1 : 0, items: state === "ready" ? [blockedDecision] : [] } }));
  await open(page);
  await page.goto("/todo?tab=treated&id=draft%3Ac1%3Am1");
  const detail = page.getByRole("region", { name: "Décision recherchée" });
  await expect(detail.getByRole("alert")).toContainText("Historique temporairement indisponible");
  await expect(detail.getByText("Cette décision n’est pas dans la liste.")).toHaveCount(0);
  state = "missing";
  await detail.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(detail).toContainText("dernières 24 heures");
  await expect(detail.getByRole("link", { name: "Consulter les conversations" })).toBeVisible();
  state = "ready";
  await detail.getByRole("button", { name: "Actualiser les décisions" }).click();
  await expect(page.getByRole("region", { name: "État d’envoi" })).toContainText("La messagerie est désactivée.");
  expect(calls.posts).toHaveLength(0);
});

test("nouvelle tentative en échec : aucune réussite annoncée et observateur sans bouton d’envoi", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/v1/todo/treated", (route) => route.fulfill({ json: { items: [blockedDecision], total: 1, hours: 24 } }));
  let retries = 0;
  await page.route("**/api/v1/conversations/c1/messages/m1/retry-delivery", (route) => {
    retries++;
    return route.fulfill({ status: 503, json: { detail: "Nouvelle tentative indisponible" } });
  });
  await open(page);
  await page.goto("/todo?tab=treated&id=draft%3Ac1%3Am1");
  const delivery = page.getByRole("region", { name: "État d’envoi" });
  await delivery.getByRole("button", { name: "Réessayer l’envoi" }).click();
  await expect(delivery.getByRole("alert")).toContainText("Nouvelle tentative indisponible");
  await expect(delivery.getByRole("status")).toHaveCount(0);
  await expect(delivery.getByRole("heading", { name: "Envoi bloqué" })).toBeVisible();
  expect(retries).toBe(1);
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { id: 7, username: "observateur", role: "VIEWER", email: "v@example.com" } }));
  await page.reload();
  await expect(delivery.getByRole("button", { name: "Actualiser l’état" })).toBeVisible();
  await expect(delivery.getByRole("button", { name: "Réessayer l’envoi" })).toHaveCount(0);
  expect(retries).toBe(1);
});

const optOutItem = {
  ...gapItem,
  id: "optout:c9",
  kind: "opt_out_check",
  priority: "high",
  conversation_id: "c9",
  prospect: { ...prospect, id: 9, first_name: "Noé", last_name: "Martin" },
  title: "Opposition à vérifier",
  detail: "Comment me désinscrire de mon école actuelle pour m'inscrire chez vous ?",
  handoff: null,
  recommendation: {
    action: "Relire le message : confirmer l'opposition, ou rétablir le consentement si ce n'était pas une demande d'arrêt",
    reason: "Désinscription enregistrée par prudence sur une formule ambiguë.",
    risk: "medium",
    confidence: null,
    sources: [],
  },
};

for (const role of ["ADVISOR", "ADMIN"] as const) {
  test(`opposition ambiguë (${role}) : confirmer, et rétablir réservé à l'administrateur`, async ({ page }) => {
    await mockApi(page, { role });
    await page.route("**/api/v1/todo?**", (route) =>
      route.fulfill({
        json: { items: [optOutItem], total: 1, limit: 50, offset: 0, counts: { opt_out_check: 1 } },
      }),
    );
    let decision: unknown = null;
    await page.route("**/api/v1/conversations/c9/opt-out-review", async (route) => {
      decision = route.request().postDataJSON();
      await route.fulfill({ json: { status: "confirmed" } });
    });
    await open(page);
    await expect(page.getByRole("button", { name: "Oppositions à vérifier (1)" })).toBeVisible();
    await page
      .getByRole("complementary", { name: "Éléments à traiter" })
      .getByRole("button", { name: /Noé Martin/ })
      .click();
    await expect(page.getByText("désinscrire de mon école actuelle")).toBeVisible();
    const restore = page.getByRole("button", { name: "Non, rétablir le consentement" });
    if (role === "ADMIN") await expect(restore).toBeVisible();
    else {
      await expect(restore).toHaveCount(0);
      await expect(page.getByText("Seul un administrateur peut rétablir le consentement.")).toBeVisible();
    }
    await page.getByRole("button", { name: "Oui, confirmer l’opposition" }).click();
    await expect(page.getByText("Opposition confirmée", { exact: true })).toBeVisible();
    expect(decision).toEqual({ decision: "confirm" });
    await auditA11y(page, `à traiter, opposition à vérifier (${role})`);
  });
}

test("rétablir le consentement après une opposition ambiguë exige un motif (administrateur)", async ({ page }) => {
  await mockApi(page, { role: "ADMIN" });
  await page.route("**/api/v1/todo?**", (route) =>
    route.fulfill({
      json: { items: [optOutItem], total: 1, limit: 50, offset: 0, counts: { opt_out_check: 1 } },
    }),
  );
  let decision: unknown = null;
  await page.route("**/api/v1/conversations/c9/opt-out-review", async (route) => {
    decision = route.request().postDataJSON();
    await route.fulfill({ json: { status: "restored" } });
  });
  await open(page);
  await page.getByRole("complementary", { name: "Éléments à traiter" }).getByRole("button", { name: /Noé Martin/ }).click();
  await page.getByRole("button", { name: "Non, rétablir le consentement" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Rétablir le consentement ?" });
  const confirm = dialog.getByRole("button", { name: "Rétablir le consentement" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Motif").fill("Il voulait quitter son école actuelle, pas nous.");
  await confirm.click();
  await expect(page.getByText("Consentement rétabli", { exact: true })).toBeVisible();
  expect(decision).toEqual({ decision: "restore", reason: "Il voulait quitter son école actuelle, pas nous." });
});

test("premiers contacts : relus dans la file puis validés ensemble après confirmation", async ({ page }) => {
  await mockApi(page);
  const first = (n: number) => ({
    ...draftItem,
    id: `draft:fc${n}:m${n}`,
    kind: "first_contact",
    priority: "medium",
    conversation_id: `fc${n}`,
    prospect: { ...prospect, id: 10 + n, first_name: `Invité${n}`, last_name: "Salon", stage: "new" },
    title: "Premier contact à valider",
    detail: "L'agent écrit le premier message (prospection)",
    draft: { ...draftItem.draft, message_id: `m${n}`, content: `Bonjour Invité${n}, merci de votre visite au salon.` },
  });
  let pending = [first(1), first(2)];
  let approved: unknown = null;
  await page.context().route("**/api/v1/todo?**", (route) =>
    route.fulfill({
      json: { items: pending, total: pending.length, limit: 50, offset: 0, counts: { first_contact: pending.length } },
    }),
  );
  await page.context().route("**/api/v1/todo/first-contacts/approve", async (route) => {
    approved = route.request().postDataJSON();
    pending = [];
    await route.fulfill({ json: { approved: 2, skipped: 0 } });
  });
  await open(page);
  await page.goto("/todo?kind=first_contact");
  const queue = page.getByRole("complementary", { name: "Éléments à traiter" });
  await expect(queue.getByRole("button", { name: "Premiers contacts (2)" })).toBeVisible();
  // Relire un message avant : le détail s'ouvre comme pour toute demande.
  await queue.getByRole("button", { name: /Invité1 Salon/ }).click();
  await expect(page.getByText("merci de votre visite au salon", { exact: false }).first()).toBeVisible();
  await queue.getByRole("button", { name: "Valider les 2 premiers contacts affichés" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Chaque message partira tel qu’il est écrit", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Valider les 2" }).click();
  await expect(page.getByText("2 premiers contacts validés")).toBeVisible();
  expect(approved).toEqual({
    drafts: [
      { conversation_id: "fc1", message_id: "m1" },
      { conversation_id: "fc2", message_id: "m2" },
    ],
  });
  await expect(queue.getByText("Rien à traiter pour le moment.")).toBeVisible();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }])
  test(`brouillon : « Valider la réponse » visible sans défiler en ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockApi(page);
    await open(page);
    await page.getByRole("complementary", { name: "Éléments à traiter" }).getByRole("button", { name: /Marie Dupont/ }).click();
    const validate = page.getByRole("region", { name: "Brouillon de l’agent" }).getByRole("button", { name: "Valider la réponse", exact: true });
    await expect(validate).toBeVisible();
    // Dans la fenêtre dès l'ouverture, sans défilement de la page.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(validate).toBeInViewport({ ratio: 1 });
  });

test("clavier : une file de trois brouillons se traite sans souris", async ({ page }) => {
  const calls = await mockApi(page);
  const drafts = (["Marie", "Ahmed", "Lina"] as const).map((first_name, n) => ({
    ...draftItem,
    id: `draft:k${n}:m${n}`,
    conversation_id: `k${n}`,
    prospect: { ...prospect, id: 10 + n, first_name, last_name: "Clavier" },
    created_at: new Date(Date.now() - (n + 1) * 3600_000).toISOString(),
    draft: { ...draftItem.draft, message_id: `m${n}`, content: `Bonjour ${first_name}, voici la réponse.` },
  }));
  let items = [...drafts];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path === "/todo") {
      const counts = { validation: items.length };
      return route.fulfill({ json: { items, total: items.length, limit: 100, offset: 0, counts, truncated: false } });
    }
    const approve = path.match(/^\/conversations\/(k\d)\/drafts\/(m\d)\/approve$/);
    if (approve) {
      calls.posts.push({ path, method: request.method(), body: request.postDataJSON() });
      items = items.filter((i) => i.conversation_id !== approve[1]);
      return route.fulfill({ json: { status: "approved" } });
    }
    return route.fallback();
  });
  await open(page);
  const detail = (name: string) => page.getByRole("heading", { name, exact: true });
  const validate = page.getByRole("button", { name: "Valider la réponse", exact: true });

  // J ouvre le premier élément, puis le suivant ; K revient au précédent. Le titre reçoit le focus.
  await expect(page.getByRole("complementary", { name: "Éléments à traiter" }).getByText("Marie Clavier")).toBeVisible();
  await page.keyboard.press("j");
  await expect(detail("Marie Clavier")).toBeFocused();
  await expect(validate).toHaveAttribute("aria-keyshortcuts", "Control+Enter");
  await page.keyboard.press("j");
  await expect(detail("Ahmed Clavier")).toBeFocused();
  await page.keyboard.press("k");
  await expect(detail("Marie Clavier")).toBeFocused();

  // Ctrl Entrée valide ; l'élément suivant s'ouvre.
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("Réponse validée", { exact: true })).toBeVisible();
  await expect(detail("Ahmed Clavier")).toBeFocused();

  // M ouvre la modification, le texte reçoit le focus : les touches y écrivent sans rien déclencher.
  await page.keyboard.press("m");
  const text = page.getByLabel("Texte du brouillon");
  await expect(text).toBeFocused();
  await text.press("ControlOrMeta+a");
  await page.keyboard.type("Bonjour Ahmed, version relue jk");
  await page.keyboard.press("Control+Enter");
  await expect(text).toHaveValue("Bonjour Ahmed, version relue jk");
  await expect(detail("Ahmed Clavier")).toBeVisible();
  expect(calls.posts).toHaveLength(1);
  // Hors du champ, Ctrl Entrée valide la version modifiée.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Valider la version modifiée" })).toBeFocused();
  await page.keyboard.press("Control+Enter");
  await expect(detail("Lina Clavier")).toBeFocused();

  // Une confirmation ouverte neutralise les raccourcis.
  await page.getByRole("button", { name: "Refuser le brouillon" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Refuser le brouillon ?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Annuler" }).focus();
  const url = page.url();
  for (const key of ["j", "k", "m"]) await page.keyboard.press(key);
  await expect(dialog).toBeVisible();
  expect(page.url()).toBe(url);
  await expect(page.getByLabel("Texte du brouillon")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(calls.posts).toHaveLength(2);

  // Le dernier : la file est vide, son titre reçoit le focus.
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("Votre file est à jour.")).toBeVisible();
  expect(calls.posts.map((c) => c.body)).toEqual([
    { content: null },
    { content: "Bonjour Ahmed, version relue jk" },
    { content: null },
  ]);
});

test("clavier : les raccourcis de la file figurent dans la palette", async ({ page }) => {
  await mockApi(page);
  await open(page);
  await expect(page.getByRole("complementary", { name: "Éléments à traiter" }).getByText("Marie Dupont")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Rechercher/ })).toHaveAttribute("aria-keyshortcuts", "Control+K");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Recherche rapide" });
  // La touche ne part pas vers la page pendant la saisie dans la palette.
  await page.keyboard.type("suivant");
  await expect(palette.getByRole("option", { name: /Élément suivant de la file/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/id=draft%3Ac1%3Am1/);
  await expect(page.getByRole("heading", { name: "Marie Dupont", exact: true })).toBeFocused();
  // L'infobulle du bouton donne la touche.
  await page.getByRole("heading", { name: "Marie Dupont", exact: true }).click();
  await page.getByRole("button", { name: "Valider la réponse", exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText(/Valider la réponse\s*Ctrl/);
  // Avec un brouillon ouvert, valider et modifier s'y ajoutent.
  await page.mouse.move(0, 0);
  await page.keyboard.press("Control+k");
  await expect(palette.getByRole("option", { name: /Valider la réponse/ })).toBeVisible();
  await expect(palette.getByRole("option", { name: /Modifier la réponse/ })).toBeVisible();
});

test("question sans réponse : le conseiller propose la réponse pour la base", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  const list = page.getByRole("complementary", { name: "Éléments à traiter" });
  await list.getByRole("button", { name: /Ahmed Belkacem/ }).click();
  const learn = page.getByRole("region", { name: "Apprendre de cette question" });
  await learn.getByRole("button", { name: "Ajouter à la base" }).click();
  // Pré-rempli : la question du prospect, la réponse déjà envoyée par le conseiller, le programme.
  await expect(learn.getByLabel("Question")).toHaveValue("Le certificat est-il reconnu par l'État ?");
  await expect(learn.getByLabel("Réponse")).toHaveValue("Oui, le titre est inscrit au RNCP (niveau 7).");
  await expect(learn.getByText("Un administrateur la relira avant qu’elle entre dans la base.")).toBeVisible();
  await learn.getByLabel("Question").fill("Le certificat est-il reconnu par l’État ?");
  await learn.getByRole("button", { name: "Proposer la réponse" }).click();
  await expect(learn.getByText(/attend la validation d’un administrateur/)).toBeVisible();
  await expect(learn.getByRole("button", { name: "Ajouter à la base" })).toHaveCount(0);
  expect(calls.posts.find((p) => p.path === "/knowledge/suggestions")?.body).toEqual({
    conversation_id: "c2",
    question: "Le certificat est-il reconnu par l’État ?",
    answer: "Oui, le titre est inscrit au RNCP (niveau 7).",
    target_code: "ebihar_students",
  });
  await auditA11y(page, "À traiter, proposition pour la base");
});

test("régénérer : l'agent dit qu'il réécrit, puis la nouvelle version s'ouvre surlignée (règle 9)", async ({ page }) => {
  await mockApi(page);
  // Réponse retardée, comme le vrai modèle : l'état « réécriture » doit se voir pendant l'attente.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/conversations/c1/drafts/m1/regenerate", async (route) => {
    await held;
    await route.fallback();
  });
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByRole("button", { name: "Régénérer" }).click();
  await page.getByRole("alertdialog", { name: "Régénérer la réponse ?" }).getByRole("button", { name: "Régénérer" }).click();
  const draft = page.getByRole("region", { name: "Brouillon de l’agent" });
  await expect(draft.getByRole("status").filter({ hasText: "L’agent réécrit la réponse" })).toBeVisible();
  await expect(draft.getByRole("button", { name: "Réécriture…" })).toHaveAttribute("data-busy", "true");
  await expect(draft.getByRole("button", { name: /Valider la réponse/ })).toBeDisabled();
  await auditA11y(page, "brouillon en cours de réécriture");
  release();
  await expect(page.getByText("Nouvelle version prête", { exact: true })).toBeVisible();
  await expect(draft.getByText("Nouvelle version", { exact: true })).toBeVisible();
  await expect(draft.getByText(/L’agent réécrit la réponse/)).toHaveCount(0);
  // La ligne de la nouvelle version, arrivée sous les yeux, est surlignée une fois.
  await expect(page.locator("li.flash-new")).toHaveCount(1);
});

test("après validation : l'état d'envoi se met à jour tout seul jusqu'à « Envoyée » (règle 38)", async ({ page }) => {
  const calls = await mockApi(page);
  await open(page);
  await page.getByRole("button", { name: /Marie Dupont/ }).click();
  await page.getByRole("button", { name: "Valider la réponse" }).click();
  await expect.poll(() => calls.posts.some((p) => p.path.endsWith("/approve"))).toBe(true);
  await page.getByRole("button", { name: "Voir la décision" }).click();
  const delivery = page.getByRole("region", { name: "État d’envoi" });
  await expect(delivery).toContainText("Approuvée, prête à envoyer");
  // Le serveur termine l'envoi : sans « Actualiser », l'écran le montre à la relecture suivante.
  await page.route("**/api/v1/todo/treated", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: draftItem.id, conversation_id: "c1", prospect, channel: "email", decision: "approved",
            decided_at: new Date().toISOString(), decided_by: 7, edited: false, content: draftItem.draft.content,
            reason: null, execution: "sent", execution_detail: null,
          },
        ],
        total: 1,
        hours: 24,
        truncated: false,
      },
    }),
  );
  await expect(delivery.getByRole("heading")).toContainText("Envoyée", { timeout: 10_000 });
  await expect(delivery).toHaveClass(/flash-new/);
});

const appointmentItem = {
  ...optOutItem,
  id: "appointment:41",
  kind: "appointment",
  priority: "medium",
  conversation_id: "c41",
  prospect: { ...prospect, id: 41, first_name: "Inès", last_name: "Roy" },
  title: "Rendez-vous à clôturer",
  detail: null,
  created_at: new Date(Date.now() - 3600_000).toISOString(),
  appointment: {
    id: 41,
    start_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    end_at: new Date(Date.now() - 3600_000).toISOString(),
    meeting_url: "https://zoom.example/41",
  },
  recommendation: {
    action: "Indiquer si le rendez-vous a eu lieu",
    reason: "Le rendez-vous est terminé. Son suivi alimente l'étape du prospect et les indicateurs.",
    risk: "low",
    confidence: null,
    sources: [],
  },
};

test("rendez-vous terminé : le conseiller indique qu'il a eu lieu depuis la file (D-60)", async ({ page }) => {
  await mockApi(page, { role: "ADVISOR" });
  await page.route("**/api/v1/todo?**", (route) =>
    route.fulfill({
      json: { items: [appointmentItem], total: 1, limit: 50, offset: 0, counts: { appointment: 1 } },
    }),
  );
  let closed: unknown = null;
  await page.route("**/api/v1/appointments/41/close", async (route) => {
    closed = route.request().postDataJSON();
    await route.fulfill({ json: { appointment: {}, prospect_notified: false, notes: [] } });
  });
  await open(page);
  await expect(page.getByRole("button", { name: "Rendez-vous à clôturer (1)" })).toBeVisible();
  await page.getByRole("complementary", { name: "Éléments à traiter" }).getByRole("button", { name: /Inès Roy/ }).click();
  const panel = page.getByRole("region", { name: "Clôturer le rendez-vous" });
  await expect(panel.getByRole("heading", { name: "Le rendez-vous a-t-il eu lieu ?" })).toBeVisible();
  await expect(panel.getByRole("link", { name: /Ouvrir la visio/ })).toHaveAttribute("href", "https://zoom.example/41");
  await auditA11y(page, "à traiter, rendez-vous à clôturer");
  await panel.getByRole("button", { name: "Rendez-vous réalisé avec Inès Roy" }).click();
  await expect(page.getByText("Rendez-vous réalisé", { exact: true })).toBeVisible();
  expect(closed).toEqual({ outcome: "done" });
});

import { expect, test } from "@playwright/test";
import { auditA11y } from "./a11y";
import { mockConsole, NOW } from "./fixtures/console";

/** Pages d'erreur et titre du document (ARCH-02, A11Y-03), sur le jeu de données fixe des captures de référence. */

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

test("adresse inconnue : page introuvable dans la console, titre et retour à l'accueil", { tag: ["@mobile", "@sombre"] }, async ({ page }) => {
  await mockConsole(page);
  const response = await page.goto("/cet-ecran-n-existe-pas");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page introuvable", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Page introuvable · DATUM Academy");
  await expect(page.getByRole("banner")).toBeVisible();
  await auditA11y(page, "page introuvable");
  await page.getByRole("link", { name: "Revenir à Aujourd’hui" }).click();
  await expect(page.getByRole("heading", { name: "Bonjour Nadia" })).toBeVisible();
  await expect(page).toHaveTitle("Aujourd’hui · DATUM Academy");
});

test("erreur d'affichage : message en français, menu conservé, « Réessayer » réaffiche l'écran", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await mockConsole(page);
  // Réponse incomplète de l'API : l'écran d'accueil échoue à l'affichage.
  let broken = true;
  await page.route("**/api/v1/dashboard/summary", (route) => (broken ? route.fulfill({ json: {} }) : route.fallback()));
  await page.goto("/");

  const alert = page.getByRole("alert").filter({ hasText: "Cet écran n’a pas pu s’afficher" });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("Les données déjà enregistrées ne sont pas touchées");
  await expect(page.getByText(/Application error|client-side exception/)).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Navigation principale" })).toBeVisible();
  await auditA11y(page, "erreur d'affichage");

  broken = false;
  await alert.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByRole("heading", { name: "Bonjour Nadia" })).toBeVisible();
  await expect(alert).toHaveCount(0);
  // Le détail technique n'est pas à l'écran, mais reste dans la console du navigateur.
  expect(errors.join("\n")).toMatch(/TypeError/);
});

test("titre du document propre à chaque écran, mis à jour en naviguant", async ({ page }) => {
  await mockConsole(page);
  await page.goto("/login");
  await expect(page).toHaveTitle("Connexion · DATUM Academy");
  await page.goto("/campaigns/1");
  await expect(page.getByRole("heading", { name: "Recrutement eBIHAR 2026", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Campagne · DATUM Academy");
  await page.goto("/prospects");
  await expect(page).toHaveTitle("Prospects · DATUM Academy");
  await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Paramètres" }).click();
  await expect(page.getByRole("heading", { name: "Paramètres", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Paramètres · DATUM Academy");
});

test("fiche impossible à charger : le titre de page reste affiché, « introuvable » pour un 404", { tag: ["@mobile"] }, async ({ page }) => {
  await mockConsole(page);
  await page.route("**/api/v1/prospects/1", (route) => route.fulfill({ status: 500, json: { detail: "Erreur interne" } }));
  await page.goto("/prospects/1");
  await expect(page.getByRole("heading", { level: 1, name: "Fiche prospect" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Impossible de charger la fiche : Erreur interne" })).toBeVisible();
  await auditA11y(page, "fiche prospect en erreur", [], { strict: true });

  await page.route("**/api/v1/campaigns/1", (route) => route.fulfill({ status: 404, json: { detail: "Introuvable" } }));
  await page.goto("/campaigns/1");
  await expect(page.getByRole("heading", { level: 1, name: "Campagne introuvable" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toHaveCount(0);
});

test("onglets : sur une ligne, et flèches de défilement nommées en français", { tag: ["@mobile"] }, async ({ page }) => {
  await mockConsole(page);
  await page.goto("/integrations");
  await expect(page.getByText("Messagerie email").first()).toBeVisible();
  for (const tab of await page.locator(".tabs__tab").filter({ visible: true }).all()) {
    const box = await tab.boundingBox();
    expect(box?.height ?? 0, await tab.innerText()).toBeLessThan(48);
  }
  await expect(page.getByRole("button", { name: /Scroll tabs/ })).toHaveCount(0);
});

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { visibleGroups } from "@/components/shell/navigation";
import type { User } from "@/lib/types";

const user = (role: User["role"]) => ({ id: 1, username: "u", email: "u@demo.example.com", role }) as User;
const menu = (role: User["role"]) =>
  visibleGroups(user(role)).map((g) => [g.name, g.items.map((i) => i.label)] as const);

describe("Menu (D-62)", () => {
  test("administrateur : six groupes, du quotidien au réglage, outils de test à la fin", () => {
    assert.deepEqual(menu("ADMIN"), [
      ["Travail", ["Aujourd’hui", "À traiter", "Conversations", "Rendez-vous"]],
      ["Prospection", ["Prospects", "Campagnes"]],
      ["Agent", ["Agent", "Base de connaissances"]],
      ["Pilotage", ["Tableau de bord", "Analyses"]],
      ["Administration", ["Équipe", "Intégrations", "Paramètres"]],
      ["Outils de test", ["Simulateur", "Évaluation"]],
    ]);
  });

  test("conseiller : « Réglages » sans Équipe ni Intégrations, Simulateur sans Évaluation", () => {
    const groups = new Map(menu("ADVISOR"));
    assert.deepEqual(groups.get("Réglages"), ["Paramètres"]);
    assert.equal(groups.has("Administration"), false);
    assert.deepEqual(groups.get("Outils de test"), ["Simulateur"]);
  });

  test("observateur : aucun groupe vide, ni réglages ni outils de test", () => {
    const names = menu("VIEWER").map(([name]) => name);
    assert.deepEqual(names, ["Travail", "Prospection", "Agent", "Pilotage"]);
  });
});

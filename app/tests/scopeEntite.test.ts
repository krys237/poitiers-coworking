// Refus poli des modules à formulaire de métier (grand livre, caisse, primes médecins, audit) :
// `npm run test:scopeEntite`.
//
// Constat du propriétaire le 07/12/2026 : la donnée est déjà cloisonnée par société, mais la
// FORME ne l'est pas — ces écrans présentent à n'importe quelle société un formulaire taillé pour
// la Polyclinique POITIERS. Ce fichier couvre `moduleConfigurePourEntite` et `estGrandLivreConfigure`
// (`convex/lib/scopeEntite.ts`), qui décident désormais si le formulaire est servi — jamais en
// codant un nom ou un code de société en dur, toujours à partir de `entites.modulesActifs`.
//
// Le contrôle qui compte le plus est le premier : **une liste ABSENTE n'est pas une liste vide.**
// Confondre les deux éteindrait POITIERS et EDR-TIM — créées avant ce champ — derrière un refus
// poli généralisé. C'est la non-régression qui protège la production.

import assert from "node:assert/strict";
import { moduleConfigurePourEntite, estGrandLivreConfigure } from "../convex/lib/scopeEntite.ts";

let passes = 0;
function test(nom: string, fn: () => void) {
  fn();
  passes++;
  console.log(`  ok  ${nom}`);
}

console.log("\n— Règle 1 : modulesActifs ABSENT = le comportement d'AVANT (non-régression production)");

test("sans liste, le grand livre reste réservé à POITIERS — la décision d'avant, intacte", () => {
  // Corrigé le 07/12/2026, après une erreur de spécification de l'agent de déploiement.
  // « Champ absent = comportement d'AVANT » ne veut PAS dire « absent = tout ouvert » : le
  // comportement d'avant du grand livre était `code === "poitiers"`, et lui seul. Confondre les
  // deux aurait servi les huit blocs de la feuille du DAF de la Polyclinique à EDR-TIM, avec
  // droit d'écriture. Ces assertions sont le garde-fou de ce malentendu.
  assert.equal(estGrandLivreConfigure(undefined, "poitiers"), true);
  assert.equal(estGrandLivreConfigure(undefined, "POITIERS"), true);
  assert.equal(estGrandLivreConfigure(undefined, "edr-tim"), false);
  assert.equal(estGrandLivreConfigure(undefined, "les-lilas"), false);
  assert.equal(estGrandLivreConfigure(undefined), false);
  assert.equal(estGrandLivreConfigure([], "poitiers"), false);
  assert.equal(estGrandLivreConfigure(["/financier"], "edr-tim"), true);
});

test("société non configurée (undefined) : la caisse, les primes médecins et l'audit sont servis", () => {
  assert.equal(moduleConfigurePourEntite(undefined, "/caisse"), true);
  assert.equal(moduleConfigurePourEntite(undefined, "/primes-medecins"), true);
  assert.equal(moduleConfigurePourEntite(undefined, "/audit"), true);
});

console.log("\n— Règle 2 : liste VIDE = aucun module (société neuve, pas encore configurée)");

test("liste vide : le grand livre est refusé", () => {
  assert.equal(estGrandLivreConfigure([]), false);
});

test("liste vide : la caisse, les primes médecins et l'audit sont refusés", () => {
  assert.equal(moduleConfigurePourEntite([], "/caisse"), false);
  assert.equal(moduleConfigurePourEntite([], "/primes-medecins"), false);
  assert.equal(moduleConfigurePourEntite([], "/audit"), false);
});

console.log("\n— Une liste choisie s'applique telle quelle, module par module");

test("le module demandé est dans la liste : servi", () => {
  assert.equal(moduleConfigurePourEntite(["/caisse"], "/caisse"), true);
  assert.equal(moduleConfigurePourEntite(["/caisse", "/primes-medecins"], "/primes-medecins"), true);
  assert.equal(estGrandLivreConfigure(["/financier"]), true);
});

test("le module demandé n'est PAS dans la liste : refusé, même si d'autres modules le sont", () => {
  assert.equal(moduleConfigurePourEntite(["/caisse"], "/audit"), false);
  assert.equal(moduleConfigurePourEntite(["/caisse", "/audit"], "/primes-medecins"), false);
  assert.equal(estGrandLivreConfigure(["/caisse", "/audit"]), false);
});

test("une pharmacie ouvrant la caisse et fermant primes médecins / audit : exactement ce qu'elle a choisi", () => {
  const pharmacieLilas = ["/", "/parametres", "/caisse"];
  assert.equal(moduleConfigurePourEntite(pharmacieLilas, "/caisse"), true);
  assert.equal(moduleConfigurePourEntite(pharmacieLilas, "/primes-medecins"), false);
  assert.equal(moduleConfigurePourEntite(pharmacieLilas, "/audit"), false);
  assert.equal(estGrandLivreConfigure(pharmacieLilas), false);
});

test("estGrandLivreConfigure suit sa propre clé de module (/financier), pas une autre ouverte par ailleurs", () => {
  assert.equal(estGrandLivreConfigure(["/caisse", "/primes-medecins", "/audit"]), false);
  assert.equal(estGrandLivreConfigure(["/financier", "/caisse"]), true);
});

console.log(`\nscopeEntite : ${passes} contrôles OK, 0 échec(s)`);

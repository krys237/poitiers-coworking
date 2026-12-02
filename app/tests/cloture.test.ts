// Règle de clôture du grand livre : une journée clôturée n'est jamais réécrite.
// Corrige l'incohérence du § 5 de `ETAT-DU-PROJET.md` — la propagation des soldes réécrivait
// les journées des mois déjà clos.
import { planDeRejeu, periodesFigees } from "../convex/lib/cloture.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => { if (cond) console.log("  ok  " + nom); else { console.error("  KO  " + nom, d ?? ""); echecs++; } };

const J = (date: string) => ({ date, periode: date.slice(0, 7) });

// --- Sans aucune clôture, tout se réécrit (le comportement d'avant la correction) ---
{
  const plan = planDeRejeu([J("2026-10-15"), J("2026-11-02"), J("2026-12-01")], new Set());
  check("aucune clôture : les 3 journées sont à réécrire", plan.every((e) => e.action === "reecrire"), plan.map((e) => e.action));
  check("aucune clôture : aucune période figée", periodesFigees(plan).length === 0, periodesFigees(plan));
}

// --- Le cas du bug : un mois clos au milieu de la chaîne ---
{
  const plan = planDeRejeu(
    [J("2026-10-15"), J("2026-10-31"), J("2026-11-02"), J("2026-11-30"), J("2026-12-01")],
    new Set(["2026-11"]),
  );
  const parDate = Object.fromEntries(plan.map((e) => [e.journee.date, e.action]));
  check("les journées de novembre (clos) sont FIGÉES",
    parDate["2026-11-02"] === "figee" && parDate["2026-11-30"] === "figee", parDate);
  check("octobre, qui précède le mois clos, reste réécrit",
    parDate["2026-10-15"] === "reecrire" && parDate["2026-10-31"] === "reecrire", parDate);
  // Le point qui compte : la propagation NE S'ARRÊTE PAS à la clôture. Une journée ouverte après
  // un mois clos doit rester juste, en repartant des soldes figés de ce mois.
  check("décembre, APRÈS le mois clos, est réécrit malgré tout",
    parDate["2026-12-01"] === "reecrire", parDate);
  check("la période figée est nommée", periodesFigees(plan).join(",") === "2026-11", periodesFigees(plan));
}

// --- Plusieurs mois clos, et le compte rendu les nomme tous une seule fois ---
{
  const plan = planDeRejeu(
    [J("2026-09-30"), J("2026-10-01"), J("2026-10-02"), J("2026-11-15"), J("2026-12-01")],
    new Set(["2026-09", "2026-10"]),
  );
  check("deux mois clos : 3 journées figées sur 5", plan.filter((e) => e.action === "figee").length === 3,
    plan.filter((e) => e.action === "figee").map((e) => e.journee.date));
  check("chaque période clôturée n'est nommée qu'une fois, et triée",
    periodesFigees(plan).join(",") === "2026-09,2026-10", periodesFigees(plan));
}

// --- Tout est clos : rien ne s'écrit ---
{
  const plan = planDeRejeu([J("2026-10-15"), J("2026-10-16")], new Set(["2026-10"]));
  check("mois entièrement clos : aucune journée à réécrire",
    plan.every((e) => e.action === "figee"), plan.map((e) => e.action));
}

// --- L'ordre chronologique est GARANTI, pas supposé ---
// L'appelant enchaîne les soldes sur ce plan : un ordre approximatif produirait une chaîne fausse,
// où une journée recevrait l'ouverture d'un jour postérieur.
{
  const plan = planDeRejeu([J("2026-12-01"), J("2026-10-15"), J("2026-11-02")], new Set());
  check("le plan est rendu trié par date, quel que soit l'ordre d'entrée",
    plan.map((e) => e.journee.date).join(",") === "2026-10-15,2026-11-02,2026-12-01",
    plan.map((e) => e.journee.date));
}

// --- Une liste vide ne casse rien ---
{
  const plan = planDeRejeu([], new Set(["2026-11"]));
  check("liste vide : plan vide, aucune période figée", plan.length === 0 && periodesFigees(plan).length === 0);
}

// --- La fonction ne modifie pas la liste qu'on lui donne ---
{
  const entree = [J("2026-12-01"), J("2026-10-15")];
  const copie = entree.map((e) => e.date).join(",");
  planDeRejeu(entree, new Set());
  check("la liste d'entrée n'est pas réordonnée en place", entree.map((e) => e.date).join(",") === copie,
    entree.map((e) => e.date));
}

if (echecs) { console.error(`\n${echecs} échec(s).`); process.exit(1); }
console.log("\nTous les tests passent.");

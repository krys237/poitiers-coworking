// Modules ouverts par société : `npm run test:modules`.
//
// Le contrôle qui compte le plus est le premier : **une liste ABSENTE n'est pas une liste vide.**
// Confondre les deux éteindrait POITIERS — 93 fiches et 51 journées derrière un menu vide — le
// jour où ce champ est posé en production. C'est le patron de transition de tout ce projet.
import {
  moduleOuvertSurEntite, entiteConfiguree, droitsDansEntite, modulePrincipal,
  normaliserModules, MODULES_INCOMPRESSIBLES,
} from "../convex/lib/modulesEntite.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => { if (cond) console.log("  ok  " + nom); else { console.error("  KO  " + nom, d ?? ""); echecs++; } };
const titre = (s: string) => console.log(`\n— ${s}`);

titre("Règle 1 — absent n'est PAS vide");

check("société non configurée : tout module est ouvert",
  moduleOuvertSurEntite(undefined, "/caisse") && moduleOuvertSurEntite(undefined, "/primes-medecins"));
check("société non configurée : elle n'est pas « configurée »", !entiteConfiguree(undefined));
check("liste VIDE : aucun module n'est ouvert",
  !moduleOuvertSurEntite([], "/caisse") && !moduleOuvertSurEntite([], "/"));
check("liste vide : la société EST configurée — c'est ce qui la distingue d'absente",
  entiteConfiguree([]));

titre("Règle 2 — une liste choisie s'applique telle quelle");

const LISTE = ["/", "/documents", "/parametres", "/commandes"];
check("un module de la liste est ouvert", moduleOuvertSurEntite(LISTE, "/commandes"));
check("un module hors liste est fermé", !moduleOuvertSurEntite(LISTE, "/primes-medecins"));

titre("L'intersection avec les droits");

const DROITS = {
  "/": { voir: true, faire: false },
  "/documents": { voir: true, faire: true },
  "/caisse": { voir: true, faire: true },
  "/primes-medecins": { voir: true, faire: true },
  "/membres": { voir: true, faire: false },
  "/membres/mot-de-passe": { voir: true, faire: true },
};

const d1 = droitsDansEntite(DROITS, undefined);
check("société non configurée : les droits passent intacts",
  Object.keys(d1).length === Object.keys(DROITS).length, Object.keys(d1));

const d2 = droitsDansEntite(DROITS, ["/", "/documents"]);
check("un module fermé sur la société DISPARAÎT, au lieu de rendre voir:false",
  !("caisse" in d2) && !("/caisse" in d2), Object.keys(d2));
check("et les modules ouverts gardent leur cellule de droits telle quelle",
  d2["/documents"]?.faire === true, d2["/documents"]);

// Sans cette règle, fermer « Membres » sur une société laisserait sa case dérivée ouverte —
// un droit de réinitialiser un mot de passe dans une société sans écran Membres.
const d3 = droitsDansEntite(DROITS, ["/", "/membres"]);
check("une clé dérivée suit son module parent",
  "/membres/mot-de-passe" in d3, Object.keys(d3));
const d4 = droitsDansEntite(DROITS, ["/"]);
check("et disparaît quand le parent est fermé",
  !("/membres/mot-de-passe" in d4), Object.keys(d4));

check("modulePrincipal : « /membres/mot-de-passe » → « /membres »",
  modulePrincipal("/membres/mot-de-passe") === "/membres");
check("modulePrincipal : une clé simple se rend elle-même",
  modulePrincipal("/caisse") === "/caisse");
check("modulePrincipal : la racine se rend elle-même", modulePrincipal("/") === "/");

titre("Les incompressibles — ne jamais produire un état dont on ne peut pas sortir");

// Une société configurée à vide sans Paramètres serait une impasse : plus aucun écran pour la
// configurer. Même garde-fou que celui du `rbac` sur le DG, et pour la même raison.
const n1 = normaliserModules([]);
check("une liste vide reçoit quand même le tableau de bord et les Paramètres",
  MODULES_INCOMPRESSIBLES.every((m) => n1.includes(m)), n1);
const n2 = normaliserModules(["/caisse", "/caisse"]);
check("les doublons sont écrasés et le tri est stable",
  n2.length === new Set(n2).size && n2.join() === [...n2].sort().join(), n2);
check("un choix est conservé en plus des incompressibles", n2.includes("/caisse"), n2);
check("normaliserModules ne modifie pas la liste d'entrée",
  (() => { const e = ["/caisse"]; normaliserModules(e); return e.length === 1; })());

if (echecs) { console.error(`\n${echecs} échec(s).`); process.exit(1); }
console.log("\nTous les tests passent.");

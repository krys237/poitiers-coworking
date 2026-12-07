// Choix du fournisseur pour l'envoi d'un bulletin PDF par WhatsApp : `npm run test:document`.
//
// Ce que ces contrôles protègent, et c'est le point de tout le fichier : le jour où
// `NOTIFICATION_HUB_API_KEY` sera posée sur un déploiement, **les bulletins ne doivent PAS se
// détourner tout seuls vers le hub**. Un canal d'envoi de bulletins de paie ne change pas parce
// qu'une clé est apparue quelque part.
import {
  modeDocument, etatDocument, estConfigure, fournisseursDisponibles,
  FOURNISSEURS_DOCUMENT, type ClesDocument,
} from "../convex/lib/transportDocument.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => { if (cond) console.log("  ok  " + nom); else { console.error("  KO  " + nom, d ?? ""); echecs++; } };
const titre = (s: string) => console.log(`\n— ${s}`);

const ULTRA: ClesDocument = { ultramsgInstance: "instance1", ultramsgToken: "jeton1" };
const HUB: ClesDocument = { hubCle: "nhk_poitiers_secret" };
const LES_DEUX: ClesDocument = { ...ULTRA, ...HUB };
const AUCUNE: ClesDocument = {};

titre("Les deux conditions : la clé ET l'interrupteur");

check("interrupteur fermé : simulation, même avec toutes les clés",
  modeDocument(LES_DEUX, false).mode === "simulation");
check("et la raison nomme l'interrupteur, pas la clé",
  (modeDocument(LES_DEUX, false) as any).raison.includes("interrupteur"),
  modeDocument(LES_DEUX, false));
check("interrupteur ouvert sans aucune clé : simulation",
  modeDocument(AUCUNE, true).mode === "simulation");
check("et la raison dit qu'aucun fournisseur n'est configuré",
  (modeDocument(AUCUNE, true) as any).raison.includes("aucun fournisseur"),
  modeDocument(AUCUNE, true));

titre("UltraMsg, le seul fournisseur implémenté à ce jour");

check("UltraMsg configuré et interrupteur ouvert : envoi réel par UltraMsg",
  JSON.stringify(modeDocument(ULTRA, true)) === JSON.stringify({ mode: "reel", fournisseur: "ultramsg" }),
  modeDocument(ULTRA, true));
check("une seule des deux clés UltraMsg ne suffit pas",
  !estConfigure("ultramsg", { ultramsgInstance: "instance1" })
  && !estConfigure("ultramsg", { ultramsgToken: "jeton1" }));

titre("LE garde-fou : la clé du hub ne détourne pas les bulletins");

// Si cette assertion tombe un jour, c'est que le hub a été déclaré `implemente: true` sans que
// personne n'ait décidé que les bulletins devaient passer par lui. Relire `transportDocument.ts`.
check("le hub est déclaré NON implémenté tant que son contrat d'envoi n'est pas connu",
  FOURNISSEURS_DOCUMENT.hub.implemente === false);
check("la clé du hub seule ne rend AUCUN fournisseur disponible",
  fournisseursDisponibles(HUB).length === 0, fournisseursDisponibles(HUB));
check("la clé du hub seule laisse donc en simulation",
  modeDocument(HUB, true).mode === "simulation", modeDocument(HUB, true));
check("et avec les DEUX clés, c'est toujours UltraMsg qui envoie — jamais le hub par surprise",
  (modeDocument(LES_DEUX, true) as any).fournisseur === "ultramsg",
  modeDocument(LES_DEUX, true));

titre("Un fournisseur demandé explicitement");

check("demander le hub aujourd'hui : simulation, en disant que le contrat est inconnu",
  modeDocument(LES_DEUX, true, "hub").mode === "simulation"
  && (modeDocument(LES_DEUX, true, "hub") as any).raison.includes("contrat"),
  modeDocument(LES_DEUX, true, "hub"));
check("demander UltraMsg sans ses clés : simulation, et la raison NOMME les clés manquantes",
  modeDocument(HUB, true, "ultramsg").mode === "simulation"
  && (modeDocument(HUB, true, "ultramsg") as any).raison.includes("ULTRAMSG_INSTANCE_ID"),
  modeDocument(HUB, true, "ultramsg"));
// Pas de repli silencieux : mieux vaut ne rien envoyer que d'envoyer par un canal non choisi.
check("un fournisseur demandé mais inutilisable ne se replie PAS sur un autre",
  modeDocument(LES_DEUX, true, "hub").mode === "simulation",
  modeDocument(LES_DEUX, true, "hub"));

titre("Ce que l'écran Paramètres affiche");

const eUltra = etatDocument(ULTRA, true);
check("UltraMsg actif : réel, fournisseur nommé, aucune raison d'échec",
  eUltra.reel && eUltra.fournisseur === "ultramsg" && eUltra.cleConfiguree && eUltra.raison === null, eUltra);

const eFerme = etatDocument(ULTRA, false);
check("clé présente, interrupteur fermé : `cleConfiguree` reste vrai et la raison l'explique",
  !eFerme.reel && eFerme.cleConfiguree && !eFerme.envoiActive && !!eFerme.raison, eFerme);

const eVide = etatDocument(AUCUNE, true);
check("aucune clé : `cleConfiguree` faux, et l'interrupteur est bien signalé ouvert",
  !eVide.reel && !eVide.cleConfiguree && eVide.envoiActive, eVide);

// L'ancien contrat de `courrier.mode` doit survivre : l'écran lit ces trois champs.
check("le contrat attendu par l'écran est préservé (reel, cleConfiguree, envoiActive)",
  ["reel", "cleConfiguree", "envoiActive"].every((k) => k in eUltra), Object.keys(eUltra));

if (echecs) { console.error(`\n${echecs} échec(s).`); process.exit(1); }
console.log("\nTous les tests passent.");

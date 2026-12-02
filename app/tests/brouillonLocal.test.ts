// Brouillon local du grand livre financier : `npm run test:brouillon`.
//
// Ce qui doit être verrouillé ici tient en deux points, directement issus du mot du
// propriétaire (02/12/2026) :
// 1. Le brouillon ne touche jamais le serveur — ce module ne fait que lire/écrire
//    `localStorage`, et un échec de stockage (quota, navigation privée) ne doit jamais
//    jeter d'exception.
// 2. La comparaison avec l'instantané serveur doit détecter TOUT écart (mouvements, notes,
//    soldes d'ouverture, ou journée apparue entre-temps) — c'est ce qui interdit à
//    `Financier.tsx` d'écraser en silence les chiffres d'un collègue.
import {
  cleBrouillon,
  estPerime,
  memeMouvements,
  memeSoldes,
  comparerServeur,
  ecrireBrouillon,
  lireBrouillon,
  effacerBrouillon,
  PEREMPTION_BROUILLON_MS,
  type BrouillonFinancier,
  type InstantaneServeur,
} from "../src/lib/brouillonLocal.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => {
  if (cond) console.log("  ok  " + nom);
  else {
    console.error("  KO  " + nom, d ?? "");
    echecs++;
  }
};

// --- La clé contient la société ET la date -------------------------------------------------
check(
  "clé : société et date distinguent deux brouillons",
  cleBrouillon("entiteA", "2026-12-01") !== cleBrouillon("entiteA", "2026-12-02") &&
    cleBrouillon("entiteA", "2026-12-01") !== cleBrouillon("entiteB", "2026-12-01")
);

// --- Péremption ------------------------------------------------------------------------------
const maintenant = Date.parse("2026-12-02T10:00:00Z");
check("péremption : un brouillon de moins d'une heure n'est pas périmé",
  !estPerime(maintenant - 60 * 60 * 1000, maintenant));
check("péremption : un brouillon de 72h + 1 minute est périmé",
  estPerime(maintenant - (PEREMPTION_BROUILLON_MS + 60_000), maintenant));
check("péremption : exactement à la limite, pas encore périmé",
  !estPerime(maintenant - PEREMPTION_BROUILLON_MS, maintenant));

// --- Comparaison des mouvements / soldes (clé absente = 0) -----------------------------------
check("mouvements identiques", memeMouvements({ poitiers: { especes: 1000 } }, { poitiers: { especes: 1000 } }));
check("mouvements : clé absente traitée comme 0",
  memeMouvements({ poitiers: { especes: 0 } }, { poitiers: {} }));
check("mouvements : un bloc entier absent côté serveur, tout à 0 reste identique",
  memeMouvements({ poitiers: { especes: 0 }, lilas: { especes: 0 } }, { poitiers: {} }));
check("mouvements : un montant différent est détecté",
  !memeMouvements({ poitiers: { especes: 1000 } }, { poitiers: { especes: 1500 } }));
check("soldes : identiques", memeSoldes({ poitiers_f3: 5000 }, { poitiers_f3: 5000 }));
check("soldes : différents", !memeSoldes({ poitiers_f3: 5000 }, { poitiers_f3: 6000 }));

// --- comparerServeur : le coeur de la règle de sécurité n°2 -----------------------------------
const instantaneVide: InstantaneServeur = { existe: false, mouvements: {}, notes: "", soldesOuverture: {} };

const sansEcart = comparerServeur(instantaneVide, { ...instantaneVide });
check("comparerServeur : aucun écart quand rien n'a changé", !sansEcart.divergent);

const journeeApparue = comparerServeur(instantaneVide, {
  existe: true,
  mouvements: { poitiers: { especes: 25000 } },
  notes: "",
  soldesOuverture: {},
});
check("comparerServeur : une journée créée entre-temps est signalée", journeeApparue.divergent);
check("comparerServeur : le cas précis 'journée apparue' est identifié", journeeApparue.journeeApparue,
  "c'est le scénario des journées blanches du 11/11/2026, côté lecture cette fois");

const instantaneAvecDonnees: InstantaneServeur = {
  existe: true,
  mouvements: { poitiers: { especes: 10000 } },
  notes: "note initiale",
  soldesOuverture: { poitiers_f3: 2000 },
};
const mouvementsChanges = comparerServeur(instantaneAvecDonnees, {
  ...instantaneAvecDonnees,
  mouvements: { poitiers: { especes: 99999 } },
});
check("comparerServeur : un montant changé par un tiers est détecté", mouvementsChanges.divergent);
check("comparerServeur : le détail distingue bien 'mouvements'", mouvementsChanges.mouvementsChanges);
check("comparerServeur : les notes ne sont pas accusées à tort", !mouvementsChanges.notesChangees);

const notesChangees = comparerServeur(instantaneAvecDonnees, { ...instantaneAvecDonnees, notes: "note modifiée par un tiers" });
check("comparerServeur : une note modifiée par un tiers est détectée", notesChangees.divergent && notesChangees.notesChangees);

const soldesChanges = comparerServeur(instantaneAvecDonnees, {
  ...instantaneAvecDonnees,
  soldesOuverture: { poitiers_f3: 999999 },
});
check("comparerServeur : un solde d'ouverture modifié par un tiers est détecté",
  soldesChanges.divergent && soldesChanges.soldesOuvertureChanges);

const toutIdentique = comparerServeur(instantaneAvecDonnees, { ...instantaneAvecDonnees });
check("comparerServeur : rien de divergent quand l'instantané est rejoué à l'identique", !toutIdentique.divergent);

// --- Stockage : wrapper défensif autour de localStorage ---------------------------------------
// On fournit un faux localStorage via globalThis pour exercer le wrapper sans navigateur réel
// (brouillonLocal.ts bascule sur globalThis.localStorage quand `window` n'existe pas).
function fauxStockage() {
  const magasin = new Map<string, string>();
  return {
    getItem: (k: string) => (magasin.has(k) ? magasin.get(k)! : null),
    setItem: (k: string, v: string) => { magasin.set(k, v); },
    removeItem: (k: string) => { magasin.delete(k); },
    get taille() { return magasin.size; },
  };
}

const brouillonTest: BrouillonFinancier = {
  version: 1,
  entiteId: "entiteA",
  date: "2026-12-02",
  enregistreLe: Date.now(),
  mouvements: { poitiers: { especes: 15000 } },
  notes: "en cours de saisie",
  editJ0: false,
  soldesOuvertureSaisis: {},
  instantaneServeur: instantaneVide,
};

(globalThis as any).localStorage = fauxStockage();
try {
  ecrireBrouillon(brouillonTest);
  const relu = lireBrouillon("entiteA", "2026-12-02");
  check("stockage : un brouillon écrit se relit à l'identique",
    JSON.stringify(relu) === JSON.stringify(brouillonTest), relu);

  check("stockage : une autre date ne voit rien (clé scopée société+date)",
    lireBrouillon("entiteA", "2026-12-03") === null);
  check("stockage : une autre société ne voit rien non plus",
    lireBrouillon("entiteB", "2026-12-02") === null);

  effacerBrouillon("entiteA", "2026-12-02");
  check("stockage : après effacement, plus rien à lire", lireBrouillon("entiteA", "2026-12-02") === null);

  // Brouillon périmé : doit être purgé silencieusement à la lecture, jamais restauré.
  ecrireBrouillon({ ...brouillonTest, enregistreLe: Date.now() - (PEREMPTION_BROUILLON_MS + 60_000) });
  check("stockage : un brouillon périmé n'est jamais restauré",
    lireBrouillon("entiteA", "2026-12-02") === null);

  // JSON corrompu : ne doit jamais faire planter la lecture.
  (globalThis as any).localStorage.setItem(cleBrouillon("entiteA", "2026-12-02"), "{ceci n'est pas du json");
  let planteA = false;
  try {
    check("stockage : un brouillon corrompu est traité comme absent, sans exception",
      lireBrouillon("entiteA", "2026-12-02") === null);
  } catch {
    planteA = true;
  }
  check("stockage : lire un brouillon corrompu ne lève jamais", !planteA);
} finally {
  delete (globalThis as any).localStorage;
}

// --- Dégradation totale : pas de localStorage du tout (navigation privée extrême) -------------
let planteB = false;
try {
  check("dégradation : sans localStorage, lire renvoie null sans exception",
    lireBrouillon("entiteA", "2026-12-02") === null);
  ecrireBrouillon(brouillonTest); // ne doit pas lever
  effacerBrouillon("entiteA", "2026-12-02"); // ne doit pas lever
} catch {
  planteB = true;
}
check("dégradation : aucune des trois opérations ne plante quand le stockage est indisponible", !planteB);

if (echecs) {
  console.error(`\n${echecs} test(s) en échec`);
  process.exit(1);
} else {
  console.log("\nTous les tests passent.");
}

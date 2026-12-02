/**
 * Brouillon local du grand livre financier (`Financier.tsx`).
 *
 * Demande du propriétaire (02/12/2026) : quitter l'écran de saisie — ou le rafraîchir par
 * accident — ne doit plus faire perdre une matrice de dizaines de cellules en cours de frappe.
 * Le brouillon vit UNIQUEMENT dans `localStorage` du navigateur : jamais en base, jamais via
 * une mutation Convex.
 *
 * Deux règles de sécurité non négociables (voir le mot du propriétaire) :
 *
 * 1. Ce module n'écrit JAMAIS dans `journeesFinancieres`. Le 11/11/2026, le seul fait d'ouvrir
 *    un tableau y avait créé des « journées blanches » à zéro. Un brouillon qui se déverserait
 *    en base reproduirait ce bug, en pire. Tout ce qui suit reste côté client.
 * 2. Le verrou de saisie expire à 15 min (`verrouFinancierMin`, réglages). Un brouillon restauré
 *    peut donc provenir d'un monde que le serveur a dépassé — un collègue a pu enregistrer la
 *    journée entre-temps. `comparerServeur` compare l'instantané serveur pris au DÉBUT du
 *    brouillon à l'état serveur ACTUEL ; `Financier.tsx` doit présenter l'écart et laisser le
 *    choix (reprendre le brouillon / repartir des chiffres serveur), jamais écraser en silence.
 *
 * Péremption : 72 h. Plus long que les 15 min du verrou (un brouillon est une protection contre
 * l'oubli, pas une session active) mais borné pour ne pas devenir un piège : couvre une coupure
 * de week-end (brouillon laissé vendredi soir, repris lundi matin) sans laisser les brouillons
 * s'accumuler indéfiniment dans le stockage du navigateur.
 */
import type { Mouvements, Soldes } from "../../convex/lib/tresorerie";

const PREFIXE_CLE = "poitiers:brouillon-financier";

/** Durée de péremption d'un brouillon, en millisecondes. Voir justification ci-dessus. */
export const PEREMPTION_BROUILLON_MS = 72 * 60 * 60 * 1000;

/** Instantané des mouvements serveur, pris soit au début du brouillon, soit à l'instant présent. */
export type InstantaneServeur = {
  existe: boolean;
  mouvements: Mouvements;
  notes: string;
  soldesOuverture: Soldes;
};

export type BrouillonFinancier = {
  /** Permet de faire évoluer le format sans casser la lecture d'un brouillon ancien. */
  version: 1;
  entiteId: string;
  date: string;
  /** Horodatage (Date.now()) de la dernière écriture — sert à la péremption. */
  enregistreLe: number;
  mouvements: Mouvements;
  notes: string;
  editJ0: boolean;
  soldesOuvertureSaisis: Soldes;
  /** État du serveur au moment où CE brouillon a commencé (ou a été ré-ancré). */
  instantaneServeur: InstantaneServeur;
};

/** La clé contient la société ET la date : un brouillon du 1er ne doit jamais apparaître le 2. */
export function cleBrouillon(entiteId: string, date: string): string {
  return `${PREFIXE_CLE}:${entiteId}:${date}`;
}

type StockageMinimal = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Accès défensif à `localStorage` : navigation privée, quota dépassé ou stockage désactivé ne
 * doivent jamais faire planter la saisie — on dégrade en silence vers « pas de brouillon ».
 */
function obtenirStockage(): StockageMinimal | null {
  try {
    const porteur: any = typeof window !== "undefined" ? window : globalThis;
    const ls = porteur?.localStorage;
    if (!ls || typeof ls.getItem !== "function") return null;
    return ls as StockageMinimal;
  } catch {
    return null;
  }
}

export function estPerime(enregistreLe: number, maintenant: number = Date.now()): boolean {
  return maintenant - enregistreLe > PEREMPTION_BROUILLON_MS;
}

export function ecrireBrouillon(b: BrouillonFinancier): void {
  const ls = obtenirStockage();
  if (!ls) return;
  try {
    ls.setItem(cleBrouillon(b.entiteId, b.date), JSON.stringify(b));
  } catch {
    // Quota dépassé ou stockage refusé : le brouillon reste en mémoire React pour cette
    // session, mais ne survivra pas à un rafraîchissement. On ne bloque jamais la saisie.
  }
}

/** Lit le brouillon d'une société+date, en purgeant silencieusement s'il est invalide ou périmé. */
export function lireBrouillon(
  entiteId: string,
  date: string,
  maintenant: number = Date.now()
): BrouillonFinancier | null {
  const ls = obtenirStockage();
  if (!ls) return null;
  const cle = cleBrouillon(entiteId, date);
  try {
    const brut = ls.getItem(cle);
    if (!brut) return null;
    const b = JSON.parse(brut) as BrouillonFinancier;
    if (!b || b.version !== 1 || b.entiteId !== entiteId || b.date !== date) {
      ls.removeItem(cle);
      return null;
    }
    if (estPerime(b.enregistreLe, maintenant)) {
      ls.removeItem(cle);
      return null;
    }
    return b;
  } catch {
    // JSON corrompu ou accès refusé : on purge ce qu'on peut et on repart sans brouillon.
    try {
      ls.removeItem(cle);
    } catch {
      /* tant pis */
    }
    return null;
  }
}

export function effacerBrouillon(entiteId: string, date: string): void {
  const ls = obtenirStockage();
  if (!ls) return;
  try {
    ls.removeItem(cleBrouillon(entiteId, date));
  } catch {
    /* tant pis */
  }
}

/** Compare deux jeux de lignes {clé → montant}, en traitant une clé absente comme 0. */
function memeLignes(a: Record<string, number>, b: Record<string, number>): boolean {
  const cles = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const c of cles) {
    if ((a?.[c] ?? 0) !== (b?.[c] ?? 0)) return false;
  }
  return true;
}

export function memeMouvements(a: Mouvements, b: Mouvements): boolean {
  const blocs = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const bloc of blocs) {
    if (!memeLignes(a?.[bloc] ?? {}, b?.[bloc] ?? {})) return false;
  }
  return true;
}

export function memeSoldes(a: Soldes, b: Soldes): boolean {
  return memeLignes(a ?? {}, b ?? {});
}

export type DivergenceServeur = {
  /** Vrai si l'état serveur actuel diffère de l'instantané pris au début du brouillon. */
  divergent: boolean;
  /** La journée n'existait pas encore quand le brouillon a commencé, et existe désormais : un
   *  tiers a enregistré pendant l'absence. C'est le cas le plus sensible. */
  journeeApparue: boolean;
  mouvementsChanges: boolean;
  notesChangees: boolean;
  soldesOuvertureChanges: boolean;
};

/**
 * Compare l'instantané serveur pris au début (ou au dernier ré-ancrage) du brouillon à l'état
 * serveur actuel. Toute divergence signifie qu'un tiers a enregistré la journée entre-temps :
 * c'est ce signal qui interdit à `Financier.tsx` de restaurer le brouillon en silence.
 */
export function comparerServeur(
  instantane: InstantaneServeur,
  actuel: InstantaneServeur
): DivergenceServeur {
  const mouvementsChanges = !memeMouvements(instantane.mouvements, actuel.mouvements);
  const notesChangees = (instantane.notes ?? "") !== (actuel.notes ?? "");
  const soldesOuvertureChanges = !memeSoldes(instantane.soldesOuverture, actuel.soldesOuverture);
  const journeeApparue = !instantane.existe && actuel.existe;
  return {
    divergent: mouvementsChanges || notesChangees || soldesOuvertureChanges || journeeApparue,
    journeeApparue,
    mouvementsChanges,
    notesChangees,
    soldesOuvertureChanges,
  };
}

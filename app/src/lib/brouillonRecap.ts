/**
 * Brouillon local du récapitulatif des salaires (`pages/recap/commun.tsx`).
 *
 * Demandé le 08/12/2026 : le récap financier conserve sa saisie en cours dans le navigateur
 * (`brouillonLocal.ts`), le récap des salaires non. Son brouillon ne vivait qu'en mémoire : un
 * enregistrement refusé (réseau, mois clôturé entretemps, montant hors plafond) puis un onglet
 * fermé ou rechargé, et la frappe était perdue sans trace.
 *
 * Mêmes règles que le financier :
 *  1. le brouillon vit UNIQUEMENT dans `localStorage` — jamais en base ;
 *  2. il n'est jamais renvoyé au serveur en silence : à la réouverture, l'écran le présente et la
 *     RH choisit de l'enregistrer ou de l'abandonner ;
 *  3. péremption 72 h, comme le financier.
 *
 * Clé : société ET période — une saisie de novembre ne doit jamais réapparaître en décembre.
 */
import { PEREMPTION_BROUILLON_MS } from "./brouillonLocal.ts";

const PREFIXE_CLE = "poitiers:brouillon-recap";

/** Valeurs en attente, par couple (employé, société) — la clé `BulletinPeriode.cle`. */
export type LignesEnAttente = Record<string, Record<string, number>>;

export type BrouillonRecap = {
  version: 1;
  entiteId: string;
  periode: string;
  enregistreLe: number;
  lignes: LignesEnAttente;
};

export const cleBrouillonRecap = (entiteId: string, periode: string) => `${PREFIXE_CLE}:${entiteId}:${periode}`;

type StockageMinimal = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function stockage(s?: StockageMinimal | null): StockageMinimal | null {
  if (s !== undefined) return s;
  try {
    const ls = (typeof window !== "undefined" ? window : (globalThis as any))?.localStorage;
    return ls && typeof ls.getItem === "function" ? ls : null;
  } catch {
    return null;
  }
}

/** Ne garde que des lignes non vides aux valeurs numériques finies. */
export function nettoyerLignes(lignes: LignesEnAttente): LignesEnAttente {
  const out: LignesEnAttente = {};
  for (const [cle, champs] of Object.entries(lignes ?? {})) {
    const propres = Object.fromEntries(
      Object.entries(champs ?? {}).filter(([, v]) => typeof v === "number" && Number.isFinite(v)),
    );
    if (Object.keys(propres).length) out[cle] = propres;
  }
  return out;
}

/** Écrit le brouillon, ou l'efface s'il n'y a plus rien en attente. Ne lève jamais. */
export function ecrireBrouillonRecap(
  entiteId: string, periode: string, lignes: LignesEnAttente,
  maintenant = Date.now(), s?: StockageMinimal | null,
): void {
  const ls = stockage(s);
  if (!ls) return;
  const cle = cleBrouillonRecap(entiteId, periode);
  try {
    const propres = nettoyerLignes(lignes);
    if (!Object.keys(propres).length) { ls.removeItem(cle); return; }
    const b: BrouillonRecap = { version: 1, entiteId, periode, enregistreLe: maintenant, lignes: propres };
    ls.setItem(cle, JSON.stringify(b));
  } catch {
    /* quota ou stockage refusé : la saisie continue, simplement sans filet */
  }
}

/** Lit le brouillon d'une société + période ; purge s'il est invalide ou périmé. */
export function lireBrouillonRecap(
  entiteId: string, periode: string, maintenant = Date.now(), s?: StockageMinimal | null,
): BrouillonRecap | null {
  const ls = stockage(s);
  if (!ls) return null;
  const cle = cleBrouillonRecap(entiteId, periode);
  try {
    const brut = ls.getItem(cle);
    if (!brut) return null;
    const b = JSON.parse(brut) as BrouillonRecap;
    const valide = b && b.version === 1 && b.entiteId === entiteId && b.periode === periode
      && typeof b.enregistreLe === "number" && maintenant - b.enregistreLe <= PEREMPTION_BROUILLON_MS;
    const lignes = valide ? nettoyerLignes(b.lignes) : {};
    if (!valide || !Object.keys(lignes).length) { ls.removeItem(cle); return null; }
    return { ...b, lignes };
  } catch {
    try { ls.removeItem(cle); } catch { /* tant pis */ }
    return null;
  }
}

export function effacerBrouillonRecap(entiteId: string, periode: string, s?: StockageMinimal | null): void {
  const ls = stockage(s);
  try { ls?.removeItem(cleBrouillonRecap(entiteId, periode)); } catch { /* tant pis */ }
}

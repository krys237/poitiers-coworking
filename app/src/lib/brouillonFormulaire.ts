/**
 * Brouillon local d'un FORMULAIRE (08/12/2026) — primes médecins, caisse du mois, interventions,
 * commandes. Même principe que le récap financier (`brouillonLocal.ts`) et le récap des salaires
 * (`brouillonRecap.ts`) : une saisie en cours survit à une fenêtre fermée, un onglet rechargé ou
 * une coupure, et rien n'est jamais écrit en base sans que l'utilisateur le demande.
 *
 *  - stockage : `localStorage` UNIQUEMENT, sous une clé qui dit quel formulaire, quelle société,
 *    quel mois ou quel objet — un brouillon ne réapparaît jamais ailleurs ;
 *  - péremption : 72 h, comme les deux autres ;
 *  - un formulaire revenu à son état de départ n'a pas de brouillon : la clé est effacée.
 */
import { PEREMPTION_BROUILLON_MS } from "./brouillonLocal.ts";

const PREFIXE = "poitiers:brouillon-form:";

export type BrouillonFormulaire<T> = { version: 1; enregistreLe: number; valeur: T };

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

export const cleFormulaire = (cle: string) => PREFIXE + cle;

/** Égalité par contenu, suffisante pour des valeurs de formulaire (JSON pur). */
export const memeValeur = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ecrireBrouillonFormulaire<T>(
  cle: string, valeur: T, depart: T, maintenant = Date.now(), s?: StockageMinimal | null,
): void {
  const ls = stockage(s);
  if (!ls) return;
  try {
    if (memeValeur(valeur, depart)) { ls.removeItem(cleFormulaire(cle)); return; }
    const b: BrouillonFormulaire<T> = { version: 1, enregistreLe: maintenant, valeur };
    ls.setItem(cleFormulaire(cle), JSON.stringify(b));
  } catch {
    /* quota ou stockage refusé : la saisie continue, sans filet */
  }
}

export function lireBrouillonFormulaire<T>(
  cle: string, maintenant = Date.now(), s?: StockageMinimal | null,
): BrouillonFormulaire<T> | null {
  const ls = stockage(s);
  if (!ls) return null;
  const k = cleFormulaire(cle);
  try {
    const brut = ls.getItem(k);
    if (!brut) return null;
    const b = JSON.parse(brut) as BrouillonFormulaire<T>;
    if (!b || b.version !== 1 || typeof b.enregistreLe !== "number" || maintenant - b.enregistreLe > PEREMPTION_BROUILLON_MS) {
      ls.removeItem(k);
      return null;
    }
    return b;
  } catch {
    try { ls.removeItem(k); } catch { /* tant pis */ }
    return null;
  }
}

export function effacerBrouillonFormulaire(cle: string, s?: StockageMinimal | null): void {
  try { stockage(s)?.removeItem(cleFormulaire(cle)); } catch { /* tant pis */ }
}

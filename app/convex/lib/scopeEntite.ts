// Fonctions pures de périmètre multi-société (seconde vague, lots 5 à 8, puis 07/12/2026).
//
// Centralise la logique pure testable sans runtime Convex :
// - unicité et recherche de matricule par société (Lot 5) ;
// - séquences de références `CMD-AAAA-NNN` / `INT-AAAA-NNN` par société et par année (Lot 7) ;
// - le refus poli des modules à formulaire de métier (grand livre, caisse, primes médecins,
//   audit) pour une société qui ne les a pas ouverts (07/12/2026).

import { moduleOuvertSurEntite, type ModulesEntite } from "./modulesEntite.ts";

export type FicheMatricule = {
  _id: string;
  matricule: string;
  entiteId?: string;
};

/**
 * Recherche un employé par matricule dans le périmètre d'une société.
 *
 * Quand `entiteId` est fourni, seules les fiches de CETTE société sont considérées :
 * deux sociétés peuvent porter le même matricule sans collision.
 * Sans `entiteId` (branche de transition), la recherche reste globale.
 */
export function trouverParMatriculeDansEntite<T extends FicheMatricule>(
  fiches: readonly T[],
  matricule: string,
  entiteId?: string,
): T | undefined {
  const cible = matricule.trim().toUpperCase();
  if (!cible) return undefined;
  return fiches.find((f) => {
    if (entiteId !== undefined && f.entiteId !== entiteId) return false;
    return f.matricule.trim().toUpperCase() === cible;
  });
}

/**
 * Calcule le prochain numéro de séquence (`PREFIXE-AAAA-NNN`) à partir des références
 * déjà présentes dans le périmètre (société + année).
 *
 * Deux sociétés créant chacune leur première commande de l'année obtiennent toutes les
 * deux `CMD-AAAA-001`.
 */
export function prochaineReference(
  references: readonly string[],
  prefixe: string,
  annee: number | string,
): string {
  const debut = `${prefixe}-${annee}-`;
  let max = 0;
  for (const ref of references) {
    if (!ref.startsWith(debut)) continue;
    const n = parseInt(ref.slice(debut.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return `${debut}${String(max + 1).padStart(3, "0")}`;
}

/**
 * Un module à formulaire de métier (grand livre, caisse, primes médecins, audit…) est-il
 * servi à cette société ?
 *
 * Constat du propriétaire le 07/12/2026 : la donnée est déjà cloisonnée par société, mais la
 * FORME ne l'est pas — ces quatre écrans présentent à n'importe quelle société un formulaire
 * taillé pour la Polyclinique POITIERS (onze postes de caisse, primes médecins, catégories
 * d'audit). **Rien n'est codé en dur** : la décision vient de la configuration de la société
 * elle-même (`entites.modulesActifs`), jamais d'un nom ou d'un code de société recopié ici.
 *
 * Point de passage UNIQUE : chaque fonction Convex qui doit choisir entre « servir le
 * formulaire » et « refuser poliment » appelle CETTE fonction avec sa propre clé de module
 * (`/financier`, `/caisse`, `/primes-medecins`, `/audit`), au lieu de reproduire la règle.
 * Délègue à `moduleOuvertSurEntite` et sa règle n°1 : `modulesActifs` ABSENT = tout est ouvert
 * — c'est ce qui protège POITIERS et EDR-TIM, créées avant ce champ, d'un refus par régression.
 */
export function moduleConfigurePourEntite(modulesActifs: ModulesEntite, module: string): boolean {
  return moduleOuvertSurEntite(modulesActifs, module);
}

/**
 * Le grand livre (`convex/lib/tresorerie.ts`) est-il servi à cette société ?
 *
 * Avant le 07/12/2026, ce test comparait `codeEntite === "poitiers"` — une société codée en
 * dur, contraire à la consigne explicite du propriétaire. Il délègue maintenant à
 * `moduleConfigurePourEntite`, exactement comme les trois autres modules à refus poli
 * (caisse, primes médecins, audit) : la société décide, pas le code.
 */
export function estGrandLivreConfigure(modulesActifs: ModulesEntite, codeEntite?: string): boolean {
  // ⚠️ TRANSITOIRE, et c'est la correction d'une erreur de spécification du 07/12/2026.
  //
  // La règle « champ absent = comportement d'AVANT » est le patron de toutes les transitions de
  // ce projet. Mais le comportement d'avant du grand livre n'était PAS « ouvert à tout le monde » :
  // c'était `code === "poitiers"`, et rien d'autre. Appliquer ici la tolérance du menu
  // (« absent = tout ouvert ») a desserré un garde-fou qui protégeait la production — EDR-TIM,
  // dont `modulesActifs` est absent, se serait vu servir les huit blocs de la feuille du DAF de
  // la Polyclinique, et aurait pu y écrire.
  //
  // Tant qu'une société n'a pas de liste, on rend donc EXACTEMENT la décision d'avant. Ce repli
  // disparaît dès que les deux sociétés de production portent leur liste — c'est une opération de
  // données, à faire juste après ce déploiement, pas une dette de code à oublier.
  if (modulesActifs === undefined) return (codeEntite ?? "").trim().toLowerCase() === "poitiers";
  return moduleConfigurePourEntite(modulesActifs, "/financier");
}

// Logique PURE de la règle de clôture du grand livre : quelles journées une propagation de
// soldes a le droit de réécrire, et lesquelles sont figées.
//
// Pourquoi ce fichier existe (02/12/2026) — l'incohérence du § 5 de `ETAT-DU-PROJET.md` :
// « le report des soldes du grand livre réécrit des journées de mois déjà clôturés ».
// `ecrireJournee` refusait bien d'écrire la journée visée quand son mois était clos, mais la
// propagation en aval (`recalculerSuivantes`) parcourait TOUTES les journées postérieures sans
// jamais regarder leur période. Une correction sur un jour d'un mois ouvert réécrivait donc les
// soldes d'un mois clôturé — exactement ce qu'une clôture est censée interdire.
//
// La règle, une seule, appliquée partout :
//
//   **Une journée clôturée n'est JAMAIS réécrite ; la chaîne reprend depuis ses soldes stockés.**
//
// Elle n'interrompt pas la propagation, et c'est voulu : les journées ouvertes situées APRÈS un
// mois clos doivent rester justes. Comme les soldes du mois clos ne bougent pas, elles repartent
// d'une ouverture figée — ce qui est précisément le sens d'une clôture. C'est la même philosophie
// que le barème daté : une période close ne se rejoue jamais avec une règle postérieure.

export type Action = "reecrire" | "figee";

/** Une journée vue par la règle de clôture — seule sa période compte ici. */
export interface JourneeDatee {
  date: string; // "YYYY-MM-DD"
  periode: string; // "YYYY-MM"
}

/**
 * Marque chaque journée « à réécrire » ou « figée », dans l'ordre chronologique.
 *
 * L'ordre du retour est garanti croissant par date : l'appelant enchaîne les soldes dessus, donc
 * un tri approximatif produirait une chaîne fausse. On ne se repose pas sur l'ordre d'entrée.
 */
export function planDeRejeu<T extends JourneeDatee>(
  journees: readonly T[],
  periodesCloturees: ReadonlySet<string>,
): { journee: T; action: Action }[] {
  return [...journees]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((journee) => ({
      journee,
      action: periodesCloturees.has(journee.periode) ? ("figee" as const) : ("reecrire" as const),
    }));
}

/** Les périodes figées rencontrées dans un plan — ce qu'un compte rendu doit nommer. */
export function periodesFigees<T extends JourneeDatee>(
  plan: readonly { journee: T; action: Action }[],
): string[] {
  const vues = new Set<string>();
  for (const e of plan) if (e.action === "figee") vues.add(e.journee.periode);
  return [...vues].sort();
}

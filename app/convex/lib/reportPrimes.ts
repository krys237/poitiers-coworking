// Report des primes d'un mois sur l'autre — demandé par la RH le 08/12/2026.
//
// Le constat : chaque mois repartait à zéro. Les primes d'AMEFFO LUCIE (SGC) « n'étaient plus
// visibles » en décembre ; elles étaient intactes en novembre, mais rien ne les reprenait. Ses
// mots : les primes sont les mêmes d'un mois à l'autre « tant que l'employé fait un mois entier ».
//
// La règle : un couple (employé, société) SANS saisie pour le mois reprend les montants de sa
// dernière saisie antérieure. Le report se fait côté SERVEUR, dans le calcul des bulletins : si
// l'écran seul affichait les primes reportées, la clôture figerait des bulletins sans elles.
// Dès que la RH modifie une case, la ligne entière est enregistrée et le report devient une
// saisie ordinaire.
//
// Ce qui n'est PAS reporté : les jours travaillés (ils viennent du planning du mois, congés
// déduits — c'est ce qui fait jouer le prorata), et tout ce qui est propre à un mois : heures
// supplémentaires, sanctions, absences, dettes de soins, acompte, gratification, et
// l'augmentation d'ancienneté de l'année (indicative).

/** Les champs de `saisiesMensuelles` repris d'un mois sur l'autre. */
export const CHAMPS_REPORTES = [
  "transport", "primeAssiduite", "indemniteLogement",
  "primeSalissure", "primePanier", "primeLait",
  "primeCaisse", "primeRendement", "primesVariables",
  "indemniteRepresentation", "indemniteVehicule", "indemniteOutillage",
  "anciennete", "mutuellePct",
] as const;

export type ChampReporte = (typeof CHAMPS_REPORTES)[number];

export interface Report {
  /** Période de la saisie reprise, `AAAA-MM`. */
  de: string;
  valeurs: Partial<Record<ChampReporte, number>>;
}

/**
 * Le report d'un couple pour `periode`, à partir de ses saisies ANTÉRIEURES (toutes sociétés
 * confondues — `choisir` retrouve celle du couple dans un mois donné, `pourSociete` en pratique).
 * Remonte au mois le plus récent où le couple a une saisie. `null` s'il n'en a aucune.
 */
export function reportPrimes<T extends { periode: string }>(
  anterieures: T[],
  periode: string,
  choisir: (lignesDuMois: T[]) => T | null | undefined,
): Report | null {
  const parMois = new Map<string, T[]>();
  for (const l of anterieures) {
    if (!(l.periode < periode)) continue;
    parMois.set(l.periode, [...(parMois.get(l.periode) ?? []), l]);
  }
  for (const mois of [...parMois.keys()].sort().reverse()) {
    const ligne = choisir(parMois.get(mois)!);
    if (!ligne) continue;
    const valeurs: Partial<Record<ChampReporte, number>> = {};
    for (const c of CHAMPS_REPORTES) {
      const m = (ligne as Record<string, unknown>)[c];
      if (typeof m === "number" && Number.isFinite(m) && m > 0) valeurs[c] = m;
    }
    return { de: mois, valeurs };
  }
  return null;
}

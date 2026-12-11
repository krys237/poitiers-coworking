// Jours fériés camerounais — logique PURE.
//
// Trois natures bien distinctes, qu'il ne faut pas confondre :
//
//  1. les fériés à DATE FIXE : connus avec certitude, générables pour n'importe quelle année ;
//  2. les fériés PASCAUX (Vendredi Saint, Ascension) : calculables par le comput de Pâques ;
//  3. les fériés MUSULMANS (Aïd el-Fitr, Aïd el-Adha) : NON calculables de façon fiable — ils
//     dépendent de l'observation lunaire et sont fixés chaque année par acte administratif.
//     Ils doivent être SAISIS à la main dans la table `joursFeries`.
//
// ⚠️ Résultat de la calibration sur le planning réel de la RH (61 lignes exploitables) :
//      · fériés fixes seuls ......... 48/56 lignes reproduites  ← meilleur ajustement
//      · aucun férié ................ 42/56
//      · tous les fériés ............ 39/56
//    Autrement dit, elle décompte les fériés FIXES mais pas les fériés mobiles. Rien ne dit que
//    ce soit volontaire : c'est une pratique à lui faire confirmer. D'où le choix d'architecture :
//    **la liste effective est une donnée d'entreprise, jamais une constante du moteur.**

import type { JourFerie } from "./congesOuvrables.ts";

export interface FerieFixe {
  mois: number; // 1–12
  jour: number;
  libelle: string;
}

/** Les 6 fériés à date fixe du calendrier camerounais. */
export const FERIES_FIXES: FerieFixe[] = [
  { mois: 1, jour: 1, libelle: "Jour de l'An" },
  { mois: 2, jour: 11, libelle: "Fête de la Jeunesse" },
  { mois: 5, jour: 1, libelle: "Fête du Travail" },
  { mois: 5, jour: 20, libelle: "Fête Nationale" },
  { mois: 8, jour: 15, libelle: "Assomption" },
  { mois: 12, jour: 25, libelle: "Noël" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (a: number, m: number, j: number) => `${a}-${pad(m)}-${pad(j)}`;

/** Les fériés fixes d'une année donnée. */
export function feriesFixesDeLAnnee(annee: number): JourFerie[] {
  return FERIES_FIXES.map((f) => ({
    date: iso(annee, f.mois, f.jour),
    libelle: f.libelle,
    chome: true,
  }));
}

/**
 * Dimanche de Pâques (comput grégorien, algorithme de Meeus/Jones/Butcher).
 * Renvoie une date ISO.
 */
export function paques(annee: number): string {
  const a = annee % 19;
  const b = Math.floor(annee / 100);
  const c = annee % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31); // 3 = mars, 4 = avril
  const jour = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(annee, mois, jour);
}

const JOUR_MS = 86_400_000;
const versT = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const decaler = (s: string, n: number) => new Date(versT(s) + n * JOUR_MS).toISOString().slice(0, 10);

/**
 * Les fériés pascaux d'une année : Vendredi Saint (Pâques − 2) et Ascension (Pâques + 39).
 *
 * `chome = true` par DÉCISION DU PROPRIÉTAIRE (20/10/2026) : « considère ces différents jours
 * comme tels, mais ce sera configurable au niveau du barème ». La calibration montrait que la RH
 * ne les décomptait pas dans son classeur 2026 — c'était donc un écart de pratique, désormais
 * tranché en faveur de la règle légale. Conséquence assumée : 10 lignes de son planning 2026
 * voient leur date de retour décalée d'un jour (voir `docs/rh/CALIBRATION-PLANNING.md`).
 */
export function feriesPascauxDeLAnnee(annee: number, chome = true): JourFerie[] {
  const p = paques(annee);
  return [
    { date: decaler(p, -2), libelle: "Vendredi Saint", chome },
    { date: decaler(p, 39), libelle: "Ascension", chome },
  ];
}

/**
 * Les fériés musulmans ne sont PAS calculés : ils sont fixés chaque année par acte administratif
 * sur avis des autorités religieuses. Cette fonction ne renvoie donc rien et sert de rappel
 * explicite : ces deux dates doivent être saisies dans l'écran « Jours fériés ».
 */
export const FERIES_A_SAISIR = ["Aïd el-Fitr (Djouldé Soumaé)", "Aïd el-Adha (Tabaski)"] as const;

/**
 * Jeu de fériés par défaut d'une année, tel qu'il est proposé à l'initialisation :
 * les 6 fixes et les 2 pascaux, tous chômés. Les 2 fêtes musulmanes restent absentes — elles ne
 * sont pas calculables et doivent être saisies (`FERIES_A_SAISIR`).
 * Chaque date reste décochable dans l'écran : le décompte est configurable au niveau du barème.
 */
export function feriesParDefaut(annee: number): JourFerie[] {
  const base = [...feriesFixesDeLAnnee(annee), ...feriesPascauxDeLAnnee(annee)];
  return [...base, ...lendemainsDeFetesCiviles(base)];
}

/** Les 4 fêtes légales CIVILES (loi n°73/5 du 7 décembre 1973, art. 2). Les autres sont religieuses. */
export const FETES_CIVILES = ["Jour de l'An", "Fête de la Jeunesse", "Fête du Travail", "Fête Nationale"];

/**
 * Loi n°73/5, art. 2 : « lorsqu'une fête légale civile est célébrée un dimanche ou un jour férié,
 * le jour consécutif est assimilé à cette fête du point de vue des conditions de travail et de
 * rémunération » — il est donc chômé. Recherche du 11/12/2026.
 *
 * Rien de tel pour les fêtes RELIGIEUSES (art. 3) : le lendemain n'est férié que sur arrêté
 * présidentiel, et « non chômé ». Il se saisit alors à la main (Décréter un férié).
 */
export function lendemainsDeFetesCiviles(feries: JourFerie[]): JourFerie[] {
  const dates = new Set(feries.map((f) => f.date));
  const out: JourFerie[] = [];
  for (const f of feries) {
    if (!f.libelle || !FETES_CIVILES.includes(f.libelle)) continue;
    const dimanche = new Date(versT(f.date)).getUTCDay() === 0;
    const surUnFerie = feries.some((g) => g !== f && g.date === f.date);
    if (!dimanche && !surUnFerie) continue;
    let d = decaler(f.date, 1);
    while (dates.has(d)) d = decaler(d, 1);
    dates.add(d);
    out.push({ date: d, libelle: `${f.libelle} (lendemain, loi 73/5 art. 2)`, chome: true });
  }
  return out;
}

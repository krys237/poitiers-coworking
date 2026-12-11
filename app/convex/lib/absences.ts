// Logique PURE du planning des absences : jours calendaires, ventilation par mois, acquisition et solde de congés.
import { TYPES_ABSENCE } from "./absencesLegales.ts";
import { compterOuvrables, decaler, indexFeries, jourSemaine, prochainJourOuvrable, type ReglesOuvrables } from "./congesOuvrables.ts";

export type TypeAbsence = string;

// Dérivés du catalogue légal (lib/absencesLegales.ts) : une seule source de vérité.
// « payé » = rémunéré par l'employeur ou la CNPS, donc n'entame pas les jours travaillés.
export const PAYE_PAR_DEFAUT: Record<string, boolean> = Object.fromEntries(
  TYPES_ABSENCE.map((t) => [t.cle, t.quiPaie !== "personne"]),
);
export const LIBELLE_TYPE: Record<string, string> = Object.fromEntries(
  TYPES_ABSENCE.map((t) => [t.cle, t.libelle]),
);
export const CONGES_PAR_MOIS_DEFAUT = 1.5; // jours acquis par mois de service

export interface Evenement { type: TypeAbsence; dateDebut: string; dateFin: string; paye: boolean; }

const jour = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;

// Jours calendaires inclus entre deux dates ("YYYY-MM-DD").
export function joursCalendaires(debut: string, fin: string): number {
  return Math.max(0, Math.round((jour(fin) - jour(debut)) / 86400000) + 1);
}

// Bornes d'un mois "YYYY-MM" et son nombre de jours.
export function bornesMois(periode: string) {
  const y = +periode.slice(0, 4), m = +periode.slice(5, 7);
  const finT = Date.UTC(y, m, 0);
  return { debut: `${periode}-01`, fin: iso(finT), jours: new Date(finT).getUTCDate() };
}

// Part d'un événement (en jours) tombant dans un mois donné.
export function joursDansMois(ev: { dateDebut: string; dateFin: string }, periode: string): number {
  const { debut, fin } = bornesMois(periode);
  const a = ev.dateDebut > debut ? ev.dateDebut : debut;
  const b = ev.dateFin < fin ? ev.dateFin : fin;
  return a > b ? 0 : joursCalendaires(a, b);
}

/**
 * La même intersection, mais comptée en jours OUVRABLES (lot R4).
 *
 * C'est la bascule annoncée depuis le lot R0 : le planning annuel compte en ouvrables
 * (dimanches et fériés exclus) tandis que la paie était alimentée en jours CALENDAIRES. Un congé
 * de 18 jours ouvrables s'étale sur 21 à 23 jours calendaires : la paie retirait donc trop de
 * jours travaillés, et l'indemnité portait sur trop de jours.
 */
export function joursOuvrablesDansMois(
  ev: { dateDebut: string; dateFin: string },
  periode: string,
  feries: Set<string>,
  regles?: ReglesOuvrables,
): number {
  const { debut, fin } = bornesMois(periode);
  const a = ev.dateDebut > debut ? ev.dateDebut : debut;
  const b = ev.dateFin < fin ? ev.dateFin : fin;
  return a > b ? 0 : compterOuvrables(a, b, feries, regles);
}

// ---------------------------------------------------------------------------
// Décompte d'une absence (11/12/2026)
// ---------------------------------------------------------------------------
//
// Règle rappelée par la RH le 11/12/2026 : « le dimanche est considéré comme un jour férié payé
// en permanence ; quand la personne part en congé, le dimanche n'entre pas dans le décompte ».
// La paie l'appliquait déjà (lot R4), mais l'écran des absences affichait des jours CALENDAIRES :
// un congé du 1er au 7 décembre s'y lisait « 7 j » alors que la paie en décomptait 6.

/**
 * Première période où un calendrier des fériés MANQUANT ne fait plus retomber la paie en jours
 * calendaires : on exclut au moins les dimanches. Avant, le repli calendaire reste — un mois déjà
 * arrêté ne se rejoue pas avec une règle postérieure.
 */
export const PERIODE_DIMANCHE_TOUJOURS_EXCLU = "2026-12";

/**
 * Fériés à utiliser pour une période. `undefined` = décompte calendaire (ancien comportement,
 * réservé aux périodes antérieures à `PERIODE_DIMANCHE_TOUJOURS_EXCLU` sans calendrier).
 */
export function feriesPourPeriode(
  lignes: { date: string; chome?: boolean }[],
  periode: string,
): Set<string> | undefined {
  if (lignes.length) return indexFeries(lignes);
  return periode >= PERIODE_DIMANCHE_TOUJOURS_EXCLU ? new Set() : undefined;
}

export interface DecompteAbsence {
  /** Jours décomptés : ouvrables pour un congé payé, calendaires sinon. */
  jours: number;
  calendaires: number;
  /** Dimanches et fériés chômés compris dans la période — exclus du décompte d'un congé payé. */
  dimanches: number;
  feries: number;
  enOuvrables: boolean;
  /** Congé payé seulement : le départ tombe un jour non ouvrable (dimanche ou férié). */
  departNonOuvrable: boolean;
  /** Congé payé seulement : premier jour de service après le congé. */
  dateRetour?: string;
}

/**
 * Seuls les CONGÉS PAYÉS se comptent en jours ouvrables (décret n°75/28). Une maladie, une
 * absence ou une mise à pied reste en jours calendaires : leurs plafonds légaux en dépendent.
 */
export function decompteAbsence(
  ev: { type: string; dateDebut: string; dateFin: string },
  feries: Set<string>,
  regles?: ReglesOuvrables,
): DecompteAbsence {
  const calendaires = ev.dateFin < ev.dateDebut ? 0 : joursCalendaires(ev.dateDebut, ev.dateFin);
  if (ev.type !== "conge_paye")
    return { jours: calendaires, calendaires, dimanches: 0, feries: 0, enOuvrables: false, departNonOuvrable: false };
  let dimanches = 0, nbFeries = 0;
  for (let d = ev.dateDebut; d <= ev.dateFin; d = decaler(d, 1)) {
    if (jourSemaine(d) === 0) dimanches++;
    else if (feries.has(d)) nbFeries++;
  }
  const jours = calendaires ? compterOuvrables(ev.dateDebut, ev.dateFin, feries, regles) : 0;
  return {
    jours, calendaires, dimanches, feries: nbFeries, enOuvrables: true,
    departNonOuvrable: calendaires > 0 && prochainJourOuvrable(ev.dateDebut, feries, regles) !== ev.dateDebut,
    dateRetour: calendaires ? prochainJourOuvrable(decaler(ev.dateFin, 1), feries, regles) : undefined,
  };
}

/** « 6 j ouvrables · 7 calendaires, 1 dimanche exclu » — pour un toast ou une infobulle. */
export function libelleDecompte(d: DecompteAbsence): string {
  const j = (n: number) => `${n} j`;
  if (!d.enOuvrables) return `${j(d.jours)} calendaire${d.jours > 1 ? "s" : ""}`;
  const exclus = [
    d.dimanches ? `${d.dimanches} dimanche${d.dimanches > 1 ? "s" : ""}` : "",
    d.feries ? `${d.feries} férié${d.feries > 1 ? "s" : ""}` : "",
  ].filter(Boolean).join(" et ");
  return `${j(d.jours)} ouvrable${d.jours > 1 ? "s" : ""}` +
    (exclus ? ` · ${d.calendaires} calendaires, ${exclus} exclu${d.dimanches + d.feries > 1 ? "s" : ""}` : "");
}

// Liste des mois "YYYY-MM" couverts par un événement.
export function periodesTouchees(ev: { dateDebut: string; dateFin: string }): string[] {
  const out: string[] = [];
  let y = +ev.dateDebut.slice(0, 4), m = +ev.dateDebut.slice(5, 7);
  const finP = ev.dateFin.slice(0, 7);
  for (let i = 0; i < 120; i++) {
    const p = `${y}-${String(m).padStart(2, "0")}`;
    out.push(p);
    if (p >= finP) break;
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

// Mois de service ouvrant droit à congés jusqu'à la période incluse.
// Sans date d'embauche : depuis janvier de l'année de la période (acquisition année en cours).
export function moisDeService(dateDebut: string | undefined, periode: string): number {
  const y2 = +periode.slice(0, 4), m2 = +periode.slice(5, 7);
  if (!dateDebut) return m2;
  const y1 = +dateDebut.slice(0, 4), m1 = +dateDebut.slice(5, 7);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) + 1);
}

export interface ResumeMois {
  joursCalendaires: number;
  joursBase: number;
  absencesNonPayees: number;   // entament les jours travaillés
  absencesPayees: number;      // maladie justifiée, autres absences rémunérées
  congesPrisMois: number;
  congesPrisCumul: number;     // jusqu'à la fin de la période
  congesAcquisCumul: number;   // solde initial + taux × mois de service
  soldeConges: number;         // acquis − pris (cumulés)
  joursTravailles: number;     // joursBase − absences non payées → alimente la paie
  /** Vrai si les congés payés ont été comptés en jours OUVRABLES (lot R4). */
  congesEnOuvrables: boolean;
  /**
   * Les congés payés qui touchent le mois, avec leurs dates (lot R10).
   *
   * Demande de la RH du 03/11/2026 : « ajouter la période de congés au nombre de jours pris ».
   * Un nombre de jours seul ne permet pas de vérifier une ligne — « 18 j » peut être juste ou
   * faux, « du 3 au 28 août » se contrôle d'un coup d'œil.
   *
   * Les bornes sont celles de l'ÉVÉNEMENT, pas celles du mois : un congé du 25 juin au 20 juillet
   * s'affiche en entier sur les deux bulletins, ce qui est l'information utile — le salarié veut
   * savoir quel congé est en cause, pas où le mois le coupe.
   */
  congesDuMois: { debut: string; fin: string; jours: number }[];
}

export function resumeMois(args: {
  employe: { dateDebut?: string; congesInitial?: number; joursBase?: number };
  evenements: Evenement[]; periode: string; congesParMois: number;
  /**
   * Jours fériés de la période. **Présents → les congés payés se comptent en jours OUVRABLES**
   * (lot R4) ; absents → en jours calendaires, comme avant la bascule.
   *
   * L'option existe pour que les mois déjà CLOS gardent exactement les chiffres sous lesquels ils
   * ont été arrêtés : on ne rejoue pas une paie archivée avec une règle postérieure.
   */
  feries?: Set<string>;
  reglesOuvrables?: ReglesOuvrables;
}): ResumeMois {
  const { employe, evenements, periode, congesParMois } = args;
  const enOuvrables = args.feries !== undefined;
  const { jours: joursCal, fin } = bornesMois(periode);
  let absencesNonPayees = 0, absencesPayees = 0, congesPrisMois = 0, congesPrisCumul = 0;
  const congesDuMois: { dateDebut: string; dateFin: string; jours: number }[] = [];

  for (const ev of evenements) {
    const j = joursDansMois(ev, periode);
    if (ev.type === "conge_paye") {
      // Seuls les CONGÉS PAYÉS basculent en ouvrables : ce sont les seuls dont le décompte est
      // posé par le décret n°75/28. Une maladie ou une mise à pied reste en jours calendaires.
      congesPrisMois += enOuvrables
        ? joursOuvrablesDansMois(ev, periode, args.feries!, args.reglesOuvrables)
        : j;
      if (ev.dateDebut <= fin) {
        const borneFin = ev.dateFin < fin ? ev.dateFin : fin;
        congesPrisCumul += enOuvrables
          ? compterOuvrables(ev.dateDebut, borneFin, args.feries!, args.reglesOuvrables)
          : joursCalendaires(ev.dateDebut, borneFin);
      }
      congesDuMois.push({
        dateDebut: ev.dateDebut, dateFin: ev.dateFin,
        jours: enOuvrables
          ? joursOuvrablesDansMois(ev, periode, args.feries!, args.reglesOuvrables)
          : j,
      });
    } else if (ev.paye) absencesPayees += j;
    else absencesNonPayees += j;
  }

  const joursBase = employe.joursBase ?? 30;
  const congesAcquisCumul = round1((employe.congesInitial ?? 0) + congesParMois * moisDeService(employe.dateDebut, periode));
  return {
    joursCalendaires: joursCal, joursBase, absencesNonPayees, absencesPayees, congesPrisMois, congesPrisCumul,
    congesEnOuvrables: enOuvrables,
    congesDuMois: congesDuMois
      .filter((c) => c.jours > 0)
      .sort((a, b) => a.dateDebut.localeCompare(b.dateDebut))
      .map((c) => ({ debut: c.dateDebut, fin: c.dateFin, jours: c.jours })),
    congesAcquisCumul, soldeConges: round1(congesAcquisCumul - congesPrisCumul),
    // Les congés payés sont rémunérés par l'indemnité de congés (journalier × congés pris) : ils sortent des jours travaillés.
    joursTravailles: Math.max(0, joursBase - absencesNonPayees - congesPrisMois),
  };
}

// ---------------------------------------------------------------------------
// Libellé des périodes de congé (lot R10)
// ---------------------------------------------------------------------------

const JJMM = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const JJMMAAAA = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/**
 * « du 03/08 au 28/08 », à mettre à côté d'un nombre de jours.
 *
 * Demande de la RH du 03/11/2026. L'année n'apparaît que lorsqu'un congé enjambe deux années —
 * sinon elle encombre une colonne déjà serrée, et le mois de paie la donne déjà.
 */
export function libellePeriodeConge(c: { debut: string; fin: string }): string {
  const memeAnnee = c.debut.slice(0, 4) === c.fin.slice(0, 4);
  return memeAnnee
    ? `du ${JJMM(c.debut)} au ${JJMM(c.fin)}`
    : `du ${JJMMAAAA(c.debut)} au ${JJMMAAAA(c.fin)}`;
}

/**
 * Plusieurs congés dans le même mois : « du 03/08 au 10/08 et du 20/08 au 28/08 ».
 * Au-delà de deux, on abrège plutôt que de déborder : « du 03/08 au 10/08 + 2 autres ».
 */
export function libellePeriodesConges(
  conges: { debut: string; fin: string }[],
  maxDetaille = 2,
): string {
  if (!conges.length) return "";
  if (conges.length <= maxDetaille) return conges.map(libellePeriodeConge).join(" et ");
  const reste = conges.length - 1;
  return `${libellePeriodeConge(conges[0])} + ${reste} autre${reste > 1 ? "s" : ""}`;
}

// Moteur de paie PUR (aucune dépendance Convex) — testable isolément.
//
// Les QUATRE ASSIETTES sont calculées par `lib/rubriques.ts` depuis le lot R2 : salaire brut,
// salaire brut intermédiaire, salaire taxable, salaire cotisable plafonné. Voir l'en-tête de ce
// fichier-là pour la définition de chacune et `ANALYSE-RH-CONGES-IMPOT.md` pour leur origine
// (les colonnes V, W, Z et AA du DIPE de la responsable RH).
//
// Formules : salaire journalier = brut ÷ 30 ; salaire de base = journalier × jours travaillés ;
// indemnité de congés = journalier × congés pris ; IRPP annuel exact (base × 70 % − CNPS −
// abattement annuel) sur les tranches annuelles ; CAC sur l'IRPP ; TDL sur le salaire de base ;
// RAV sur le salaire taxable ; Total 1 (brut), Total 2 (net). Montants en ENTIERS FCFA.
//
// Le calcul dépend d'un BARÈME DATÉ (voir schema `baremes`) : un bulletin utilise toujours la
// version du barème applicable à sa période. **Les interrupteurs introduits par le lot R2 sont
// optionnels et leur absence rejoue le comportement d'avant la correction** — un mois rejoué avec
// son barème d'époque redonne donc exactement les mêmes chiffres.

import {
  calculerAssiettes,
  RUBRIQUES_DEFAUT,
  type Assiettes,
  type Rubrique,
} from "./rubriques.ts";

/**
 * Salaire de base d'un employé, quel que soit le nom sous lequel il a été enregistré.
 * `salaireBrut` est l'ancien nom du même montant : il n'a jamais désigné un brut, puisque toutes
 * les primes s'ajoutent par-dessus. Unique point de lecture, pour que la migration soit invisible.
 */
export const salaireDeBase = (e: { salaireBase?: number; salaireBrut?: number }) =>
  e.salaireBase ?? e.salaireBrut ?? 0;

/** Groupes de risque CNPS accidents du travail / maladies professionnelles. */
export const TAUX_ATMP: Record<"A" | "B" | "C", number> = { A: 1.75, B: 2.5, C: 5 };

/** Tranche d'un barème forfaitaire : `jusqua` exclusif, `null` = au-delà. */
export interface TrancheForfait { jusqua: number | null; montant: number }

export interface Bareme {
  plafondCnps: number;
  tauxPvidSal: number;      // %
  tauxPvidPat: number;      // %
  tauxPf: number;           // %
  tauxAtmp: number;         // %
  tauxCfcSal: number;       // %
  tauxCfcPat: number;       // %
  tauxFne: number;          // %
  abattementIrppPct: number;// % d'abattement forfaitaire (30 % → base × 0,7)
  tauxCac: number;          // % de l'IRPP
  irppBrackets: { jusqua: number | null; taux: number }[]; // tranches exprimées en base MENSUELLE
  abattementIrppAnnuel?: number; // abattement annuel (déf. 500 000), appliqué ÷ 12
  tdlActif?: boolean;       // taxe de développement local (déf. actif)
  ravActif?: boolean;       // redevance audiovisuelle (déf. actif)

  // --- Corrections du lot R2 (toutes optionnelles : absentes = comportement historique) -------
  /**
   * C1 — le transport entre dans l'assiette TAXABLE (tranché le 20/10/2026). Il reste hors de
   * l'assiette cotisable. Absent ou `false` = ancien comportement (transport détaxé).
   */
  transportTaxable?: boolean;
  /**
   * C3 — plafonner l'assiette AT/MP. La **loi ne la plafonne pas** (seuls PVID et prestations
   * familiales le sont) ; `true` rejoue la pratique du tableur. Voir A-VERIFIER B6.
   */
  atmpPlafonne?: boolean;
  /**
   * C4 — asseoir le CFC patronal et le FNE sur le salaire BRUT (et non sur le taxable),
   * conformément à son DIPE et à ses notes.
   */
  cfcPatronalEtFneSurBrut?: boolean;
  /**
   * C6 — plancher d'exonération des retenues SALARIALES (déf. 62 000, tranché le 20/10/2026).
   * Les charges PATRONALES n'ont jamais de plancher : « l'employeur a toujours un montant à payer
   * dès qu'il y a un salaire ».
   */
  seuilExoneration?: number;
  /**
   * Règles de l'allocation de congé (lot R4), portées par le barème DATÉ pour que les arbitrages
   * du 05/11/2026 restent réversibles sans intervention technique — et pour qu'un mois rejoué
   * avec son barème d'époque redonne exactement les mêmes chiffres.
   *
   * `conventionFraction` est le seul point que personne n'a tranché : voir A-VERIFIER R-5.
   */
  allocationPlafondMois?: number;
  allocationMoisAvantPremierConge?: number;
  allocationConventionFraction?: "jours_du_mois" | "trente" | "trente_virgule_44";
  /** C8 — groupe de risque AT/MP de l'établissement ; prime sur `tauxAtmp` s'il est renseigné. */
  groupeRisqueAtmp?: "A" | "B" | "C";
  /**
   * Tranches forfaitaires de la TDL et de la RAV, portées par le barème DATÉ.
   * `jusqua` est le seuil EXCLUSIF (« en deçà de »), `null` pour la dernière tranche ouverte —
   * même convention que `irppBrackets`. Absentes, les tables par défaut s'appliquent.
   */
  tdlBareme?: TrancheForfait[];
  ravBareme?: TrancheForfait[];
  /** Catalogue de rubriques applicable à la période (déf. `RUBRIQUES_DEFAUT`). */
  rubriques?: Rubrique[];

  // --- Règles des primes, demandées par la RH le 08/12/2026 (absentes = comportement d'avant) ---
  /**
   * Les primes des rubriques `proratisable` (transport, assiduité, logement, salissure, panier,
   * lait) sont payées au prorata des jours travaillés : `montant mensuel × jours / joursBase`,
   * jamais au-delà du montant mensuel. La RH saisit toujours le montant PLEIN ; le bulletin porte
   * le plein en base et le proratisé en gain. Ses mots : « oui tant que l'employé fait un mois
   * entier ; en cas de congé annuel ou maladie ça change au prorata ».
   */
  primesProratisees?: boolean;
  /**
   * Un couple (employé, société) sans saisie pour le mois reprend les primes de sa dernière saisie
   * (voir `lib/reportPrimes`). Porté par le barème DATÉ : un mois antérieur garde son calcul.
   */
  primesReportees?: boolean;
  /**
   * La mutuelle se calcule sur le SALAIRE DE BASE du mois (journalier × jours travaillés, la ligne
   * 66111) et non sur le Total 1. Arbitrage de la RH du 08/12/2026, option « B » : sur l'exemple
   * d'AMEFFO LUCIE, 3 % × 100 000 = 3 000 au lieu de 3 % × 139 722 = 4 192. Absent = Total 1.
   */
  mutuelleSurSalaireBase?: boolean;
}

export interface SaisieMois {
  joursTravailles: number;
  joursBase: number;        // jours de référence (déf. 30)
  sanctions: number;        // FCFA
  primesVariables: number;  // « Primes fixes » du mois (FCFA)
  transport: number;        // prime de transport
  primeAssiduite: number;
  indemniteLogement: number;
  heuresSup: number;
  anciennete: number;
  /**
   * Second élément d'ancienneté, demandé le 21/10/2026 : la RH distingue l'ancienneté qui figure
   * dans le groupe « primes fixes » (`anciennete`) de celle qui a sa propre colonne au
   * récapitulatif. Deux montants DISTINCTS, donc aucun double comptage.
   */
  ancienneteSeparee?: number;
  mutuellePct: number;      // %
  dettesSoins: number;
  acompte: number;
  absences: number;         // retenue pour absences (FCFA)
  congesPris: number;       // jours de congé pris dans le mois → indemnité
  congesAcquis: number;     // cumul acquis (information bulletin)
  congesRestants?: number;  // reste à prendre (information bulletin)
}

// Lignes libres du registre "Primes & charges" (par employé et par mois).
export interface LigneLibre { libelle: string; montant: number; }
export interface Extras {
  primes?: LigneLibre[];
  charges?: LigneLibre[];
  /**
   * Montants des rubriques nommées que la saisie mensuelle ne porte pas en champ dédié
   * (salissure, panier, lait, représentation, véhicule, outillage, caisse, rendement,
   * gratification…), indexés par code de rubrique.
   */
  rubriques?: Record<string, number>;
  /** Déclarant qui ne subit ni taxe ni cotisation (SESAME, SOFINA) — voir `chargesPatronales`. */
  sansRetenues?: boolean;
  /** C9 — exonération « jeunes de moins de 35 ans » (LF 2026) : charges fiscales et patronales. */
  exonereJeune?: boolean;
  /**
   * Allocation de congé calculée au 1/16 (lot R4), qui REMPLACE l'indemnité proratisée.
   *
   * Les deux ne mesurent pas la même chose. `journalier × congesPris` proratise le salaire du
   * mois ; l'allocation légale vaut `N × (salaire de base + ancienneté) ÷ 16`, où N est la
   * période de référence — elle ne dépend donc pas du nombre de jours pris ce mois-ci.
   *
   * Absent → on garde la proratisation, ce qui laisse intacts les mois calculés avant R4.
   * Voir `lib/allocationConge.ts` et A-VERIFIER R-5.
   */
  allocationConge?: number;
  /**
   * Les périodes de congé du mois (lot R10), reprises telles quelles sur le bulletin à côté du
   * nombre de jours. « 18 j » ne se vérifie pas ; « du 3 au 28 août » se contrôle d'un coup d'œil.
   */
  periodesConges?: { debut: string; fin: string; jours: number }[];
}

export interface LigneGain { code: string; libelle: string; base: number; gain: number; }
export interface LigneCotisation { code: string; libelle: string; base: number; taux: number; retenue: number; chargePatronale: number; }

export interface DetailsBulletin {
  salaireJournalier: number; salaireBase: number; joursTravailles: number;
  congesAcquis: number; congesPris: number; congesRestants: number; indemniteConges: number;
  /** Vrai si `indemniteConges` porte l'allocation légale au 1/16, et non la proratisation. */
  allocationLegale?: boolean;
  /** Dates des congés du mois, pour l'affichage à côté du nombre de jours (lot R10). */
  periodesConges?: { debut: string; fin: string; jours: number }[];
  primes: number; heuresSup: number; anciennete: number;
  /** OPTIONNEL : les snapshots des mois clôturés avant le 21/10/2026 ne le portent pas. */
  ancienneteSeparee?: number;
  total1: number; total2: number; brutTaxable: number; baseCnps: number;
  mutuelle: number; acompteImpotsCnps: number; chargesSalariales: number; chargesPatronales: number;
  irpp: number; cac: number; tdl: number; rav: number; cnpsSalarie: number;
  /**
   * Les quatre assiettes, exposées telles quelles pour l'écran d'audit et le DIPE.
   * OPTIONNEL : les snapshots des mois clôturés AVANT le lot R2 ne les portent pas.
   */
  assiettes?: Assiettes;
  /** Vrai si le salarié est sous le plancher d'exonération des retenues salariales. */
  exonereSalarial?: boolean;
  /** Présent quand des primes ont été proratisées : `jours` travaillés sur `base` jours. */
  prorataPrimes?: { jours: number; base: number };
}

export interface Bulletin {
  brut: number;               // = Total 1 (TOTAL BRUT)
  totalRetenues: number;      // toutes les retenues salariales (cotisations, impôts et retenues diverses)
  net: number;                // = max(0, Total 2)
  chargesSalariales: number;  // cotisations & impôts seulement (CNPS, IRPP, CAC, TDL, RAV, CFC)
  chargesPatronales: number;  // info employeur
  lignesGain: LigneGain[];
  cotisations: LigneCotisation[];
  details: DetailsBulletin;
}

/**
 * Barèmes forfaitaires (Code général des impôts) — `[seuil EXCLUSIF, montant]` : la première
 * ligne dont `montant < seuil` s'applique. Cette forme reproduit littéralement le texte légal
 * (« en deçà de 62 000 FCFA ») et les formules du DIPE (`IF(F < 62000 ; 0 ; IF(F < 75001 ; 250 …`).
 */
export const TDL_BAREME: [number, number][] = [
  [62000, 0], [75001, 250], [100001, 500], [125001, 750], [150001, 1000], [200001, 1250],
  [250001, 1500], [300001, 2000], [500001, 2250], [Infinity, 2500], // C5 : plafond légal 2 500
];
export const RAV_BAREME: [number, number][] = [
  [62000, 0], // C10 : première tranche alignée sur 62 000 (et non 50 000)
  [100000, 750], [200000, 1950], [300000, 3250], [400000, 4550], [500000, 5850], [600000, 7150],
  [700000, 8450], [800000, 9750], [900000, 11050], [1000000, 12350], [Infinity, 13000],
];

/** Convertit les tranches stockées (`jusqua: null` = au-delà) en table interne. */
export const trancheVersTable = (t: TrancheForfait[]): [number, number][] =>
  t.map((x) => [x.jusqua ?? Infinity, x.montant]);

/** Et l'inverse, pour afficher ou enregistrer une table par défaut. */
export const tableVersTranches = (t: [number, number][]): TrancheForfait[] =>
  t.map(([seuil, montant]) => ({ jusqua: Number.isFinite(seuil) ? seuil : null, montant }));

/**
 * Contrôle d'un barème forfaitaire saisi : seuils strictement croissants et dernière tranche
 * ouverte. Sans cela une tranche inatteignable passerait inaperçue — `baremeInf` renvoie la
 * PREMIÈRE tranche satisfaite, donc un seuil mal ordonné masque silencieusement les suivants.
 */
export function validerTranches(t: TrancheForfait[], nom: string): string[] {
  const e: string[] = [];
  if (!t.length) return [`${nom} : au moins une tranche est nécessaire.`];
  if (t[t.length - 1].jusqua !== null)
    e.push(`${nom} : la dernière tranche doit être ouverte (seuil vide).`);
  for (let i = 0; i < t.length; i++) {
    if (t[i].montant < 0) e.push(`${nom} : montant négatif sur la tranche ${i + 1}.`);
    if (t[i].jusqua === null && i !== t.length - 1)
      e.push(`${nom} : seule la dernière tranche peut être ouverte (tranche ${i + 1}).`);
    if (i > 0) {
      const p = t[i - 1].jusqua;
      const c = t[i].jusqua;
      if (p !== null && c !== null && c <= p)
        e.push(`${nom} : le seuil de la tranche ${i + 1} (${c}) doit dépasser le précédent (${p}).`);
    }
  }
  return e;
}

/** Lecture d'un barème forfaitaire à seuils exclusifs. */
export const baremeInf = (table: [number, number][], montant: number) =>
  table.find(([seuil]) => montant < seuil)?.[1] ?? table[table.length - 1][1];

const pct = (montant: number, taux: number) => Math.round((montant * taux) / 100);

// IRPP progressif sur une base donnée avec des tranches exprimées dans la même unité (mensuelle ou annuelle).
export function computeIrpp(baseImposable: number, brackets: Bareme["irppBrackets"]): number {
  if (baseImposable <= 0) return 0;
  let irpp = 0;
  let plancher = 0;
  for (const b of brackets) {
    const plafond = b.jusqua ?? Infinity;
    if (baseImposable <= plancher) break;
    const portion = Math.min(baseImposable, plafond) - plancher;
    if (portion > 0) irpp += (portion * b.taux) / 100;
    plancher = plafond;
  }
  return Math.round(irpp);
}

export function computeBulletin(salaireBaseRef: number, s: SaisieMois, b: Bareme, extras: Extras = {}): Bulletin {
  const joursBase = s.joursBase || 30;
  const abattementAnnuel = b.abattementIrppAnnuel ?? 500000;
  const tdlActif = b.tdlActif ?? true;
  const ravActif = b.ravActif ?? true;
  const seuil = b.seuilExoneration ?? 0;
  const rubriques = b.rubriques ?? RUBRIQUES_DEFAUT;

  // 1. Salaire journalier, salaire de base, indemnité de congés.
  const journalier = salaireBaseRef / joursBase;
  const salaireBase = Math.round(journalier * s.joursTravailles);
  // L'allocation légale prime sur la proratisation quand elle est fournie — voir `Extras`.
  const indemniteConges = extras.allocationConge !== undefined
    ? Math.round(extras.allocationConge)
    : Math.round(journalier * (s.congesPris || 0));
  const congesRestants = s.congesRestants ?? Math.max(0, (s.congesAcquis || 0) - (s.congesPris || 0));

  // 2. Gains — liste fixe (toujours présente, même à zéro) + lignes libres du registre.
  const primesRegistre = (extras.primes ?? []).map((p) => ({ libelle: p.libelle, montant: Math.round(p.montant) })).filter((p) => p.montant);
  const primesLibres = primesRegistre.reduce((t, p) => t + p.montant, 0);

  // Prorata des primes de présence (08/12/2026) — voir `Bareme.primesProratisees`. La liste des
  // primes concernées est celle du CATALOGUE (`proratisable`), pas une liste en dur : une rubrique
  // personnalisée en base suit son propre drapeau.
  const facteurPrime = b.primesProratisees
    ? Math.min(1, Math.max(0, (s.joursTravailles || 0) / joursBase))
    : 1;
  const proratisable = new Set(rubriques.filter((r) => r.proratisable).map((r) => r.code));
  const auProrata = (code: string, montant: number) => {
    const m = Math.round(montant || 0);
    return facteurPrime < 1 && proratisable.has(code) ? Math.round(m * facteurPrime) : m;
  };
  const transport = auProrata("66121", s.transport);
  const primeAssiduite = auProrata("66122", s.primeAssiduite);
  const indemniteLogement = auProrata("6631", s.indemniteLogement);
  const autresPleins = extras.rubriques ?? {};
  const autresRubriques: Record<string, number> = Object.fromEntries(
    Object.entries(autresPleins).map(([code, m]) => [code, auProrata(code, m)]),
  );
  const primes = s.primesVariables + transport + primeAssiduite + indemniteLogement + primesLibres
    + Object.values(autresRubriques).reduce((t, m) => t + Math.round(m || 0), 0);
  // ⚠️ `ancienneteSeparee` est l'AUGMENTATION de l'ancienneté de l'année, affichée pour mémoire :
  // elle n'entre PAS dans le Total 1. Le montant qui compte est le global, porté par `anciennete`
  // (rubrique 66116). Décision du 05/11/2026 — voir A-VERIFIER R-2a et le commentaire de la
  // rubrique 66117 dans `lib/rubriques.ts`.
  //
  // L'ajouter ici comptait l'augmentation DEUX FOIS : une fois dans le global, une fois à part.
  // La ligne reste présente dans `lignesGain` — elle doit se voir sur le bulletin — mais à
  // montant non sommé.
  const ancienneteSeparee = s.ancienneteSeparee ?? 0;
  const total1 = salaireBase + primes + indemniteConges + s.heuresSup + s.anciennete;

  const lignesGain: LigneGain[] = [
    { code: "66111", libelle: "Salaire du mois", base: salaireBase, gain: salaireBase },
    { code: "66112", libelle: "Forfait heures supplémentaires", base: 0, gain: s.heuresSup },
    { code: "66116", libelle: "Ancienneté", base: 0, gain: s.anciennete },
    { code: "66117", libelle: "Augmentation d'ancienneté (indicatif)", base: 0, gain: ancienneteSeparee },
    { code: "6613", libelle: "Congés payés", base: 0, gain: indemniteConges },
    // `base` = montant mensuel plein saisi, `gain` = montant payé (proratisé le cas échéant).
    { code: "66121", libelle: "Prime de transport", base: s.transport, gain: transport },
    { code: "66122", libelle: "Prime d'assiduité", base: s.primeAssiduite, gain: primeAssiduite },
    { code: "6631", libelle: "Indemnité de logement", base: s.indemniteLogement, gain: indemniteLogement },
    { code: "66125", libelle: "Primes fixes", base: 0, gain: s.primesVariables },
    ...Object.entries(autresRubriques)
      .filter(([, m]) => Math.round(m || 0))
      .map(([code, m]) => ({
        code,
        libelle: rubriques.find((r) => r.code === code)?.libelle ?? code,
        // Le plein en base seulement s'il a été proratisé : sinon la ligne reste telle qu'avant.
        base: Math.round(m) !== Math.round(autresPleins[code] || 0) ? Math.round(autresPleins[code] || 0) : 0,
        gain: Math.round(m),
      })),
    ...primesRegistre.map((p) => ({ code: "PRIME", libelle: p.libelle, base: 0, gain: p.montant })),
  ];

  // 3. LES QUATRE ASSIETTES, calculées depuis le catalogue de rubriques daté.
  const montants: Record<string, number> = {
    "66111": salaireBase,
    "66112": s.heuresSup,
    "66116": s.anciennete,
    "66117": ancienneteSeparee,
    "6613": indemniteConges,
    "66121": transport,
    "66122": primeAssiduite,
    "6631": indemniteLogement,
    "66125": s.primesVariables,
    ...autresRubriques,
  };
  if (primesLibres) montants["PRIME"] = (montants["PRIME"] ?? 0) + primesLibres;

  const assiettes = calculerAssiettes(montants, rubriques, {
    plafondCnps: b.plafondCnps,
    atmpPlafonne: b.atmpPlafonne ?? true,              // historique : plafonné
    transportTaxable: b.transportTaxable ?? false,      // historique : transport détaxé
    codeTransport: "66121",
  });

  // Base de la mutuelle : le salaire de base du mois depuis l'arbitrage du 08/12/2026, le Total 1
  // avant (les mois antérieurs se rejouent ainsi à l'identique avec leur barème).
  const baseMutuelle = b.mutuelleSurSalaireBase ? salaireBase : total1;
  const mutuelle = pct(baseMutuelle, s.mutuellePct);
  const brutTaxable = assiettes.taxable;
  const baseCnps = assiettes.cotisablePlafonne;

  // 4. Retenues SALARIALES — soumises au plancher d'exonération (62 000) et à l'exonération jeunes.
  //
  // ⚠️ La comparaison est `<=` et non `<`. Décision du 05/11/2026 (A-VERIFIER R-2b), sur la
  // précision de la RH : « ça commence à 62 001 F, 62 000 n'est pas taxable ». Le plancher est
  // donc inclusif : un salarié dont le taxable vaut EXACTEMENT 62 000 est exonéré.
  // Avec `<`, il était taxé — un écart d'un franc d'assiette, invisible à l'œil, qui se découvre
  // en contrôle.
  const exonereSalarial = brutTaxable <= seuil || extras.exonereJeune === true;
  const siDu = (montant: number) => (exonereSalarial ? 0 : montant);

  const cnpsSalarie = pct(baseCnps, b.tauxPvidSal); // la CNPS n'est PAS une retenue fiscale : pas de plancher
  const cfcSalarie = siDu(pct(brutTaxable, b.tauxCfcSal));

  // IRPP : (base taxable × (1 − abattement %) − CNPS salarié − abattement annuel ÷ 12), tranches annuelles.
  const baseIrppMensuelle = Math.max(0, brutTaxable * (1 - b.abattementIrppPct / 100) - cnpsSalarie - abattementAnnuel / 12);
  const tranchesAnnuelles = b.irppBrackets.map((t) => ({ jusqua: t.jusqua === null ? null : t.jusqua * 12, taux: t.taux }));
  const irpp = siDu(Math.round(computeIrpp(baseIrppMensuelle * 12, tranchesAnnuelles) / 12));
  const cac = pct(irpp, b.tauxCac);
  const tableTdl = b.tdlBareme?.length ? trancheVersTable(b.tdlBareme) : TDL_BAREME;
  const tableRav = b.ravBareme?.length ? trancheVersTable(b.ravBareme) : RAV_BAREME;
  const tdl = tdlActif ? siDu(baremeInf(tableTdl, salaireBase)) : 0;
  const rav = ravActif ? siDu(baremeInf(tableRav, brutTaxable)) : 0;

  // 5. Charges PATRONALES — aucun plancher : dès qu'un salaire est versé, l'employeur cotise.
  //    L'exonération « jeunes » de la LF 2026 ne couvre PAS les charges sociales CNPS.
  const baseCfcFne = b.cfcPatronalEtFneSurBrut ? assiettes.brut : brutTaxable;
  const tauxAtmp = b.groupeRisqueAtmp ? TAUX_ATMP[b.groupeRisqueAtmp] : b.tauxAtmp;
  const pf = pct(baseCnps, b.tauxPf);
  const pvidPat = pct(baseCnps, b.tauxPvidPat);
  const atmp = pct(assiettes.cotisableAtmp, tauxAtmp);
  const fne = extras.exonereJeune ? 0 : pct(baseCfcFne, b.tauxFne);
  const cfcPat = extras.exonereJeune ? 0 : pct(baseCfcFne, b.tauxCfcPat);
  /**
   * Déclarant qui ne subit NI taxe NI cotisation : SESAME et SOFINA déduisent elles-mêmes, donc
   * leur bulletin ne porte que le net. Décision du propriétaire du 27/11/2026, qui applique enfin
   * une consigne consignée depuis le chantier RH (`ETAT-DU-PROJET.md` § 5, « les trois sociétés
   * ont les mêmes cotisations, alors que la légende dit SESAME non déclarés CNPS »).
   *
   * ⚠️ Mis à ZÉRO, pas retiré : les lignes de cotisation restent présentes sur le bulletin, à
   * montant nul, comme le fait déjà le reste de la liste fixe. Un bulletin dont les lignes
   * changeraient de nombre selon le déclarant serait illisible à la comparaison.
   *
   * Pas de part PATRONALE non plus : sans CNPS, il n'y a ni PVID patronal, ni prestations
   * familiales, ni AT/MP.
   *
   * Ce qui RESTE déduit : sanctions, absences, dettes de soins, acompte et mutuelle. Ce ne sont ni
   * des taxes ni des cotisations, mais des retenues d'une autre nature, et elles sont dues.
   *
   * Un mois CLÔTURÉ ne se rejoue pas : ses bulletins sont des snapshots figés, que
   * `bulletinsPourPeriode` restitue sans repasser par ce calcul. La bascule est donc datée par
   * construction, sans rien à faire.
   */
  const sansRetenues = extras.sansRetenues === true;
  const chargesPatronales = sansRetenues ? 0 : pf + pvidPat + atmp + fne + cfcPat;

  const chargesSalariales = sansRetenues ? 0 : cnpsSalarie + irpp + cac + tdl + rav + cfcSalarie;
  const acompteImpotsCnps = s.acompte + chargesSalariales;

  const chargesRegistre = (extras.charges ?? []).map((c) => ({ libelle: c.libelle, montant: Math.round(c.montant) })).filter((c) => c.montant);
  const retenue = (code: string, libelle: string, base: number, taux: number, montant: number) =>
    ({ code, libelle, base, taux, retenue: montant, chargePatronale: 0 });
  const patron = (code: string, libelle: string, base: number, taux: number, montant: number) =>
    ({ code, libelle, base, taux, retenue: 0, chargePatronale: montant });

  // Les onze lignes de taxe et de cotisation tombent à ZÉRO pour un déclarant qui n'en subit pas.
  // Elles restent PRÉSENTES : un bulletin dont le nombre de lignes changerait selon le déclarant
  // serait illisible à la comparaison, et la liste codée est fixe depuis le format du directeur.
  const z = (x: number) => (sansRetenues ? 0 : x);
  const cotisations: LigneCotisation[] = [
    retenue("43131", "Retenue CNPS", baseCnps, b.tauxPvidSal, z(cnpsSalarie)),
    patron("66411", "PF", baseCnps, b.tauxPf, z(pf)),
    patron("66412", "PVID PAT", baseCnps, b.tauxPvidPat, z(pvidPat)),
    patron("66413", "ATMP", assiettes.cotisableAtmp, tauxAtmp, z(atmp)),
    retenue("44721", "IRPP", brutTaxable, 0, z(irpp)),
    retenue("44722", "CAC", irpp, b.tauxCac, z(cac)),
    retenue("44723", "TDL", salaireBase, 0, z(tdl)),
    retenue("44724", "CFC SAL", brutTaxable, b.tauxCfcSal, z(cfcSalarie)),
    patron("64131", "F.N.E.", baseCfcFne, b.tauxFne, z(fne)),
    patron("64132", "CFC PAT", baseCfcFne, b.tauxCfcPat, z(cfcPat)),
    retenue("44725", "RAV", brutTaxable, 0, z(rav)),
    retenue("", "Sanctions", 0, 0, s.sanctions),
    retenue("", "Absences", 0, 0, s.absences),
    retenue("", "Dettes de soins", 0, 0, s.dettesSoins),
    retenue("", "Acompte", 0, 0, s.acompte),
    retenue("", `Mutuelle (${s.mutuellePct}%)`, baseMutuelle, s.mutuellePct, mutuelle),
    ...chargesRegistre.map((c) => retenue("RETENUE", c.libelle, c.montant, 0, c.montant)),
  ];

  const totalRetenues = cotisations.reduce((t, c) => t + c.retenue, 0);
  const total2 = total1 - totalRetenues;
  const net = Math.max(0, total2);

  return {
    brut: total1, totalRetenues, net, chargesSalariales, chargesPatronales, lignesGain, cotisations,
    details: {
      salaireJournalier: Math.round(journalier), salaireBase, joursTravailles: s.joursTravailles,
      congesAcquis: s.congesAcquis || 0, congesPris: s.congesPris || 0, congesRestants, indemniteConges,
      allocationLegale: extras.allocationConge !== undefined,
      ...(extras.periodesConges?.length ? { periodesConges: extras.periodesConges } : {}),
      primes, heuresSup: s.heuresSup, anciennete: s.anciennete, ancienneteSeparee,
      total1, total2, brutTaxable, baseCnps, mutuelle, acompteImpotsCnps, chargesSalariales, chargesPatronales,
      irpp, cac, tdl, rav, cnpsSalarie, assiettes, exonereSalarial,
      ...(facteurPrime < 1 ? { prorataPrimes: { jours: s.joursTravailles, base: joursBase } } : {}),
    },
  };
}

// Barème par défaut — CNPS / CGI, avec les corrections du lot R2 ACTIVÉES.
// Les versions déjà enregistrées dans la table `baremes` ne portent pas ces champs : elles
// conservent donc le comportement d'avant la correction, ce qui garde les mois passés rejouables.
export const BAREME_DEFAUT: Bareme = {
  plafondCnps: 750000,
  tauxPvidSal: 4.2,
  tauxPvidPat: 4.2,
  tauxPf: 7.0,
  tauxAtmp: 1.75,
  tauxCfcSal: 1.0,
  tauxCfcPat: 1.5,
  tauxFne: 1.0,
  abattementIrppPct: 30,
  tauxCac: 10,
  abattementIrppAnnuel: 500000,
  tdlActif: true,
  ravActif: true,
  // Tranches IRPP en base mensuelle (= tranches annuelles 2 M / 3 M / 5 M ÷ 12).
  irppBrackets: [
    { jusqua: 166667, taux: 10 },
    { jusqua: 250000, taux: 15 },
    { jusqua: 416667, taux: 25 },
    { jusqua: null, taux: 35 },
  ],
  // --- Corrections du lot R2 ---
  transportTaxable: true,          // C1, tranché le 20/10/2026
  atmpPlafonne: false,             // C3 : la loi ne plafonne pas l'assiette AT/MP
  cfcPatronalEtFneSurBrut: true,   // C4
  seuilExoneration: 62000,         // C6, tranché le 20/10/2026
  primesProratisees: true,         // demandé par la RH le 08/12/2026
  primesReportees: true,           // demandé par la RH le 08/12/2026
  mutuelleSurSalaireBase: true,    // arbitrage de la RH du 08/12/2026 (option B)
  allocationPlafondMois: 16,              // R-3b, tranché le 05/11/2026 (16 et non 15)
  allocationMoisAvantPremierConge: 24,    // R-3c, tranché le 05/11/2026
  allocationConventionFraction: "jours_du_mois", // R-5 : retenu par défaut, à confirmer
};

/**
 * Les quatre corrections du lot R2, tranchées le 20/10/2026, telles que `BAREME_DEFAUT` les porte.
 * Une version de barème créée avant ce lot ne les porte pas, et `baremeFromDoc` la rejoue alors
 * avec le comportement d'avant : transport détaxé, AT/MP plafonné, CFC patronal et FNE hors brut,
 * aucun seuil d'exonération.
 *
 * Constaté le 08/12/2026 : la PRODUCTION calculait encore ainsi, sur son unique version du
 * 01/07/2016, alors que la recette portait les corrections.
 */
export const CORRECTIONS_R2 = {
  transportTaxable: BAREME_DEFAUT.transportTaxable,
  atmpPlafonne: BAREME_DEFAUT.atmpPlafonne,
  cfcPatronalEtFneSurBrut: BAREME_DEFAUT.cfcPatronalEtFneSurBrut,
  seuilExoneration: BAREME_DEFAUT.seuilExoneration,
} as const;

/** Les corrections R2 qu'une version de barème n'applique pas (absentes ou différentes). */
export function correctionsR2Manquantes(b: Partial<Record<keyof typeof CORRECTIONS_R2, unknown>>) {
  return (Object.keys(CORRECTIONS_R2) as (keyof typeof CORRECTIONS_R2)[]).filter(
    (k) => b[k] !== CORRECTIONS_R2[k],
  );
}

/**
 * Projection d'un document `baremes` vers l'entrée du moteur — UNIQUE, pour le serveur
 * (`calculBulletins.baremeFromDoc`) comme pour l'aperçu de l'écran (`recap/commun.baremeClient`).
 *
 * Jusqu'au 08/12/2026 l'écran avait sa propre copie, qui avait oublié les corrections R2 : la
 * fenêtre de saisie détaillée affichait un aperçu calculé transport détaxé, AT/MP plafonné, sans
 * seuil d'exonération — un net différent de celui que le serveur enregistrait.
 *
 * Les champs optionnels sont laissés tels quels, y compris absents : une version de barème
 * antérieure rejoue ainsi exactement le calcul de son époque.
 */
export function baremeDepuisDocument(b: any): Bareme {
  return {
    plafondCnps: b.plafondCnps, tauxPvidSal: b.tauxPvidSal, tauxPvidPat: b.tauxPvidPat,
    tauxPf: b.tauxPf, tauxAtmp: b.tauxAtmp, tauxCfcSal: b.tauxCfcSal, tauxCfcPat: b.tauxCfcPat,
    tauxFne: b.tauxFne, abattementIrppPct: b.abattementIrppPct, tauxCac: b.tauxCac,
    irppBrackets: b.irppBrackets,
    abattementIrppAnnuel: b.abattementIrppAnnuel ?? 500000, tdlActif: b.tdlActif ?? true, ravActif: b.ravActif ?? true,
    transportTaxable: b.transportTaxable, atmpPlafonne: b.atmpPlafonne,
    cfcPatronalEtFneSurBrut: b.cfcPatronalEtFneSurBrut, seuilExoneration: b.seuilExoneration,
    groupeRisqueAtmp: b.groupeRisqueAtmp,
    tdlBareme: b.tdlBareme, ravBareme: b.ravBareme,
    primesProratisees: b.primesProratisees, primesReportees: b.primesReportees,
    mutuelleSurSalaireBase: b.mutuelleSurSalaireBase,
    ...(b.rubriques ? { rubriques: b.rubriques } : {}),
  };
}

/**
 * Une ligne de retenue s'affiche-t-elle sur le BULLETIN remis au salarié ?
 *
 * La mutuelle est retenue (elle entre dans le total des retenues et réduit le net) mais n'apparaît
 * pas sur le bulletin : arbitrage de la RH du 09/12/2026, avec l'option « B » de la mutuelle. Le
 * total des retenues et le net restent les montants RÉELS — ils ne se retrouvent donc plus en
 * additionnant les seules lignes affichées, et c'est assumé. Règle unique pour le PDF, l'e-mail du
 * courrier de paie et l'écran.
 */
export const ligneVisibleSurBulletin = (c: { libelle: string }) => !c.libelle.trim().toLowerCase().startsWith("mutuelle");

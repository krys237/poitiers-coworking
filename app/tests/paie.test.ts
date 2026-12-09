// Test de sanité du moteur de paie (sans framework) : `npm run test:paie`.
// Hors du dossier convex/ : Convex bundle tout ce dossier comme fonctions serveur.
import { computeBulletin, computeIrpp, BAREME_DEFAUT, TDL_BAREME, RAV_BAREME, baremeInf, CORRECTIONS_R2, correctionsR2Manquantes, baremeDepuisDocument, ligneVisibleSurBulletin } from "../convex/lib/paie.ts";
import type { SaisieMois } from "../convex/lib/paie.ts";

let echecs = 0;
function check(nom: string, cond: boolean, detail?: unknown) {
  if (cond) console.log(`  ok  ${nom}`);
  else { console.error(`  KO  ${nom}`, detail ?? ""); echecs++; }
}
// Barème d'AVANT le lot R2 : les interrupteurs de correction absents rejouent l'ancien
// comportement (transport détaxé, CFC patronal et FNE sur le taxable, assiette AT/MP plafonnée,
// pas de plancher d'exonération). Les cas de référence du directeur ci-dessous doivent continuer
// de donner EXACTEMENT les mêmes chiffres : c'est la garantie qu'un mois clôturé reste rejouable.
const BAREME_LEGACY = {
  ...BAREME_DEFAUT,
  transportTaxable: undefined,
  atmpPlafonne: undefined,
  cfcPatronalEtFneSurBrut: undefined,
  seuilExoneration: undefined,
  // Règles du 08/12/2026 : un barème « legacy » ne les porte pas non plus. Sans ces lignes, chaque
  // nouveau réglage par défaut fuyait dans les tests de l'ancien comportement.
  primesProratisees: undefined,
  primesReportees: undefined,
  mutuelleSurSalaireBase: undefined,
};

const vide: SaisieMois = {
  joursTravailles: 30, joursBase: 30, sanctions: 0, primesVariables: 0, transport: 0, primeAssiduite: 0, indemniteLogement: 0,
  heuresSup: 0, anciennete: 0, mutuellePct: 0, dettesSoins: 0, acompte: 0, absences: 0, congesPris: 0, congesAcquis: 0,
};

// 1. Cas de référence (application PAIE du directeur) : TARGNE, brut 150 000, transport 15 000, 30 jours, TDL+RAV.
const t = computeBulletin(150000, { ...vide, transport: 15000, congesAcquis: 9 }, BAREME_LEGACY);
console.log("Référence 150 000 + transport 15 000 :", { brut: t.brut, chargesSal: t.chargesSalariales, retenues: t.totalRetenues, net: t.net });
check("journalier = brut ÷ 30", t.details.salaireJournalier === 5000);
check("Total brut = base + transport", t.brut === 165000, t.brut);
check("barème d'époque : base taxable = brut − transport", t.details.brutTaxable === 150000, t.details.brutTaxable);
check("CNPS salarié 4,2 % de la base plafonnée", t.details.cnpsSalarie === 6300, t.details.cnpsSalarie);
check("IRPP annuel : (150 000×0,7 − 6 300 − 41 667)×12 = 684 400 → 10 % ÷ 12 = 5 703", t.details.irpp === 5703 && t.details.cac === 570, t.details);
check("TDL barème sur salaire de base 150 000 → 1 000", t.details.tdl === 1000, t.details.tdl);
check("RAV barème sur base taxable 150 000 → 1 950", t.details.rav === 1950, t.details.rav);
check("charges salariales = CNPS + IRPP + CAC + TDL + RAV + CFC = 17 023", t.chargesSalariales === 6300 + 5703 + 570 + 1000 + 1950 + 1500, t.chargesSalariales);

// 1 bis. Cas réel de la liste des salaires du directeur : ABAMI, brut 106 950 → retenues 11 420, net 95 530.
const a = computeBulletin(106950, vide, BAREME_LEGACY);
check("ABAMI 106 950 : charges salariales 11 420 (identique à la référence)", a.chargesSalariales === 11420, a.details);
check("ABAMI 106 950 : net 95 530 (identique à la référence)", a.net === 95530, a.net);
check("net = brut − retenues", t.net === t.brut - t.totalRetenues);
check("reste à prendre = acquis − pris", t.details.congesRestants === 9);

// 2. Cadre : brut 1 300 000, transport 30 000, logement 50 000 → IRPP positif, plafond CNPS.
const c = computeBulletin(1300000, { ...vide, transport: 30000, indemniteLogement: 50000 }, BAREME_LEGACY);
console.log("Cadre 1 300 000 :", { brut: c.brut, irpp: c.details.irpp, cac: c.details.cac, net: c.net });
check("CNPS plafonnée à 750 000", c.details.baseCnps === 750000 && c.details.cnpsSalarie === 31500);
check("IRPP annuel : base ((1 350 000×0,7 − 31 500 − 41 667)×12) → ~2 054 …", c.details.irpp > 0 && c.details.cac === Math.round(c.details.irpp * 0.1), c.details);
check("IRPP progressif croissant", computeIrpp(5_000_000, [{ jusqua: 2_000_000, taux: 10 }, { jusqua: 3_000_000, taux: 15 }, { jusqua: null, taux: 25 }]) === 200000 + 150000 + 500000);
check("IRPP nul si base nulle", computeIrpp(0, BAREME_DEFAUT.irppBrackets) === 0);

// 3. Congés, jours travaillés, retenues diverses et registre.
const s3: SaisieMois = { ...vide, joursTravailles: 25, congesPris: 5, congesAcquis: 12, sanctions: 5000, absences: 3000, acompte: 20000, mutuellePct: 2 };
const b3 = computeBulletin(200000, s3, BAREME_LEGACY, { primes: [{ libelle: "Prime de rendement", montant: 15000 }], charges: [{ libelle: "Retenue sur avance", montant: 8000 }] });
check("salaire de base proratisé : 200 000 × 25/30", b3.details.salaireBase === 166667, b3.details.salaireBase);
check("indemnité de congés = journalier × congés pris (5)", b3.details.indemniteConges === 33333, b3.details.indemniteConges);
check("Total 1 = base + indemnité + primes registre", b3.brut === 166667 + 33333 + 15000, b3.brut);
check("mutuelle 2 % du Total 1", b3.details.mutuelle === Math.round(b3.brut * 0.02));
check("lignes fixes présentes (66111, 6613, 43131, 44725) + registre", ["66111", "6613"].every((k) => b3.lignesGain.some((l) => l.code === k)) && ["43131", "44725"].every((k) => b3.cotisations.some((l) => l.code === k)) && b3.lignesGain.some((l) => l.code === "PRIME") && b3.cotisations.some((l) => l.code === "RETENUE"));
check("acompte / impôts & CNPS = acompte + charges salariales", b3.details.acompteImpotsCnps === 20000 + b3.chargesSalariales);
const somme = b3.cotisations.reduce((x, l) => x + l.retenue, 0);
check("total retenues = somme des lignes listées (dont sanctions, absences, acompte, mutuelle, registre)", b3.totalRetenues === somme, { total: b3.totalRetenues, somme });
check("Total 2 = Total 1 − retenues ; net = max(0, Total 2)", b3.details.total2 === b3.brut - b3.totalRetenues && b3.net === Math.max(0, b3.details.total2));

// 4. Interrupteurs TDL / RAV.
const sans = computeBulletin(150000, { ...vide, transport: 15000 }, { ...BAREME_LEGACY, tdlActif: false, ravActif: false });
check("TDL/RAV désactivées → 0", sans.details.tdl === 0 && sans.details.rav === 0);
// Seuils EXCLUSIFS : « en deçà de 62 000 » → 61 999 est exonéré, 62 000 ne l'est plus.
check("barème forfaitaire : bornes", baremeInf(TDL_BAREME, 61999) === 0 && baremeInf(TDL_BAREME, 62000) === 250 && baremeInf(RAV_BAREME, 5_000_000) === 13000);
check("TDL plafonnée à 2 500 (C5)", baremeInf(TDL_BAREME, 500001) === 2500 && baremeInf(TDL_BAREME, 9_000_000) === 2500);
check("RAV exonérée en deçà de 62 000 (C10)", baremeInf(RAV_BAREME, 61999) === 0 && baremeInf(RAV_BAREME, 62000) === 750);

// --- Corrections R2 : une version de barème d'avant le 20/10/2026 ne les porte pas (08/12/2026) ---
{
  // Le barème de production tel que relevé le 08/12/2026 : aucun des quatre interrupteurs.
  const ancien = { ...BAREME_DEFAUT, transportTaxable: undefined, atmpPlafonne: undefined,
    cfcPatronalEtFneSurBrut: undefined, seuilExoneration: undefined };
  check("R2 : les quatre corrections sont détectées absentes d'un barème ancien",
    correctionsR2Manquantes(ancien).length === 4, correctionsR2Manquantes(ancien));
  check("R2 : aucune ne manque au barème par défaut", correctionsR2Manquantes(BAREME_DEFAUT).length === 0);
  check("R2 : le transport est taxable dans les corrections", CORRECTIONS_R2.transportTaxable === true);
  const avant = computeBulletin(150000, { ...vide, transport: 20000 }, ancien as any);
  const apres = computeBulletin(150000, { ...vide, transport: 20000 }, { ...ancien, ...CORRECTIONS_R2 } as any);
  check("R2 : sans correction, le transport sort de l'assiette taxable",
    apres.details.assiettes.taxable - avant.details.assiettes.taxable === 20000,
    [avant.details.assiettes.taxable, apres.details.assiettes.taxable]);
  check("R2 : avec ou sans correction, le transport reste NON cotisable",
    avant.details.assiettes.cotisable === 150000 && apres.details.assiettes.cotisable === 150000,
    [avant.details.assiettes.cotisable, apres.details.assiettes.cotisable]);
}

// --- Prorata des primes de présence (RH, 08/12/2026) ---
{
  const B = BAREME_DEFAUT;                              // primesProratisees: true
  const SANS = { ...BAREME_DEFAUT, primesProratisees: undefined };
  const saisie = (jours: number) => ({ ...vide, joursTravailles: jours, transport: 5000, primeAssiduite: 3000,
    indemniteLogement: 6000, primesVariables: 10000 });
  const lait = { rubriques: { "6634": 5000, "66123": 8000 } }; // lait (présence) et caisse (non)
  const plein = computeBulletin(150000, saisie(30), B, lait);
  const moitie = computeBulletin(150000, saisie(15), B, lait);
  const g = (b: any, code: string) => b.lignesGain.find((l: any) => l.code === code);
  check("prorata : 30 jours → prime de transport entière", g(plein, "66121").gain === 5000);
  check("prorata : l'exemple de la RH, 15 jours → 5 000 devient 2 500", g(moitie, "66121").gain === 2500, g(moitie, "66121"));
  check("prorata : la base de la ligne garde le montant mensuel plein", g(moitie, "66121").base === 5000);
  check("prorata : assiduité et logement suivent", g(moitie, "66122").gain === 1500 && g(moitie, "6631").gain === 3000);
  check("prorata : la prime de lait (rubrique du DIPE) suit", g(moitie, "6634").gain === 2500, g(moitie, "6634"));
  check("prorata : la prime de caisse, non liée à la présence, reste entière", g(moitie, "66123").gain === 8000);
  check("prorata : les primes fixes restent entières", g(moitie, "66125").gain === 10000);
  check("prorata : 31 jours ne paient jamais plus que le mois", g(computeBulletin(150000, saisie(31), B, lait), "66121").gain === 5000);
  check("prorata : le bulletin le signale", moitie.details.prorataPrimes?.jours === 15 && !plein.details.prorataPrimes);
  check("prorata : les primes proratisées entrent dans le total",
    plein.details.primes - moitie.details.primes === 2500 + 1500 + 3000 + 2500, [plein.details.primes, moitie.details.primes]);
  check("prorata : l'assiette taxable suit le montant payé",
    plein.details.assiettes!.taxable - moitie.details.assiettes!.taxable > 0);
  const avant = computeBulletin(150000, saisie(15), SANS, lait);
  check("prorata : un barème sans la règle paie comme avant (mois passés intacts)", g(avant, "66121").gain === 5000 && g(avant, "6634").gain === 5000);
  // Une rubrique personnalisée en base suit SON drapeau, pas une liste en dur.
  const rub = B.rubriques ?? undefined;
  check("prorata : sans catalogue explicite, le catalogue par défaut fait foi", rub === undefined);
}

// --- Une seule projection du barème, serveur et écran (08/12/2026) ---
{
  const doc = { ...BAREME_DEFAUT, _id: "x", effectiveFrom: "2026-12-01", source: "t", statut: "actif" };
  const proj = baremeDepuisDocument(doc);
  check("projection : les corrections R2 passent à l'écran", proj.transportTaxable === true && proj.seuilExoneration === 62000 && proj.atmpPlafonne === false);
  check("projection : les règles des primes passent", proj.primesProratisees === true && proj.primesReportees === true);
  const ancien = baremeDepuisDocument({ ...doc, transportTaxable: undefined });
  check("projection : un champ absent reste absent (rejeu à l'identique)", ancien.transportTaxable === undefined);
}

// --- Mutuelle sur le salaire de base : arbitrage de la RH du 08/12/2026, option B ---
{
  // L'exemple présenté à la RH : AMEFFO LUCIE, novembre, 3 %.
  const s = { ...vide, joursTravailles: 30, transport: 4000, primeAssiduite: 2500, indemniteLogement: 5075, anciennete: 20147, mutuellePct: 3 };
  const ext = { rubriques: { "6634": 5000, "6632": 3000 } };
  const B = { ...BAREME_DEFAUT, primesProratisees: undefined, primesReportees: undefined };
  const optionB = computeBulletin(100000, { ...s }, B, ext);
  const optionC = computeBulletin(100000, { ...s }, { ...B, mutuelleSurSalaireBase: undefined }, ext);
  check("mutuelle : brut de l'exemple = 139 722", optionB.details.total1 === 139722, optionB.details.total1);
  check("mutuelle B : 3 % du salaire de base = 3 000", optionB.details.mutuelle === 3000, optionB.details.mutuelle);
  check("mutuelle B : net 122 621, le chiffre présenté à la RH", optionB.net === 122621, optionB.net);
  check("mutuelle C (avant l'arbitrage) : 3 % du brut = 4 192, net 121 429",
    optionC.details.mutuelle === 4192 && optionC.net === 121429, [optionC.details.mutuelle, optionC.net]);
  const ligne = optionB.cotisations.find((c) => c.libelle.startsWith("Mutuelle"))!;
  check("mutuelle : la ligne du bulletin affiche la bonne base", ligne.base === 100000 && ligne.retenue === 3000, ligne);
  const quinze = computeBulletin(100000, { ...s, joursTravailles: 15 }, B, ext);
  check("mutuelle : sur 15 jours, la base est le salaire du mois (50 000 → 1 500)", quinze.details.mutuelle === 1500, quinze.details.mutuelle);
  check("mutuelle : la projection du barème transmet le réglage à l'écran",
    baremeDepuisDocument({ ...BAREME_DEFAUT }).mutuelleSurSalaireBase === true);
}

// --- Mutuelle retenue mais masquée sur le bulletin (arbitrage RH du 09/12/2026) ---
{
  const b = computeBulletin(100000, { ...vide, mutuellePct: 3 }, BAREME_DEFAUT);
  const mut = b.cotisations.find((c) => c.libelle.startsWith("Mutuelle"))!;
  check("bulletin : la ligne Mutuelle existe et retient bien 3 000", mut.retenue === 3000);
  check("bulletin : elle n'est pas affichée", !ligneVisibleSurBulletin(mut));
  check("bulletin : les autres lignes restent affichées",
    b.cotisations.filter((c) => !c.libelle.startsWith("Mutuelle")).every(ligneVisibleSurBulletin));
  check("bulletin : le total des retenues compte toujours la mutuelle",
    b.totalRetenues === b.cotisations.reduce((t, c) => t + c.retenue, 0) && b.totalRetenues >= 3000);
}

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

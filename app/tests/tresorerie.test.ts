// Test de sanité du grand livre financier : `npm run test:tresorerie`.
import { calculerSoldes, recetteTotale, SOLDES, SOLDES_PRINCIPAUX, BLOCS, formule } from "../convex/lib/tresorerie.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => { if (cond) console.log("  ok  " + nom); else { console.error("  KO  " + nom, d ?? ""); echecs++; } };

check("8 blocs, 7 soldes principaux", BLOCS.length === 8 && SOLDES_PRINCIPAUX.length === 7, { b: BLOCS.length, s: SOLDES_PRINCIPAUX.length });
check("la colonne « Autres » est sur TOUTES les lignes", BLOCS.every((b) => b.lignes.some((l) => l.cle === "autres" && l.sens === "entree")),
  BLOCS.filter((b) => !b.lignes.some((l) => l.cle === "autres")).map((b) => b.cle));
check("« Partage » s'appelle désormais « Invest »",
  BLOCS.find((b) => b.cle === "autres")!.lignes.find((l) => l.cle === "partage")!.libelle === "Invest");

const ouverture = { poitiers_f3: 100_000, poitiers_om: 20_000, carte_visa: 40_000 };
const m = {
  poitiers: { especes: 50_000, cheque: 20_000, retrait: 30_000, om: 5_000, retrait_om: 1_000, momo: 7_000, retrait_momo: 2_000 },
  carte_visa: { depot: 12_000, retrait: 2_000 },
  edrtim_finance: { especes: 8_000, cheque: 2_000, retrait: 1_000 },
  medicaments: { especes: 4_000 },
  autres: { tdm: 30_000, quantiferon: 6_000 },
};
const s = calculerSoldes(ouverture, m);
// Le dépôt chèque est SORTI du F3 le 13/11/2026 : il n'est pas de la liquidité de caisse.
check("F3 Poitiers = 100000 + 50000 − 30000 = 120000 (ni carte, ni chèque)", s.poitiers_f3 === 120_000, s.poitiers_f3);
check("Chèques Poitiers = 20000, dans sa propre tuile", s.poitiers_cheque === 20_000, s.poitiers_cheque);
check("OM Poitiers = 20000 + 5000 − 1000 = 24000", s.poitiers_om === 24_000, s.poitiers_om);
check("MOMO Poitiers (ouverture absente = 0) = 7000 − 2000 = 5000", s.poitiers_momo === 5_000, s.poitiers_momo);
check("Carte Visa = 40000 + 12000 − 2000 = 50000", s.carte_visa === 50_000, s.carte_visa);
check("E DR TIM Finance = 8000 + 2000 − 1000 = 9000", s.edrtim_finance === 9_000, s.edrtim_finance);
check("Solde Médicaments = 4000", s.medicaments === 4_000, s.medicaments);

// --- Les deux biodiagnostics (13/11/2026) ---
// Biodiagnostic 1 va dans la caisse POITIERS, Advens non. Confondre les deux a produit l'écart
// relevé le 12/11 sur le relevé de la DAF.
const sBio = calculerSoldes({ poitiers_f3: 1_000_000 }, {
  poitiers: { especes: 100_000 },
  biodiagnostic: { especes: 97_600 },
  biodiagnostic_advens: { especes: 3_700_000 },
});
check("Biodiagnostic 1 entre dans le F3 : 1000000 + 100000 + 97600 = 1197600", sBio.poitiers_f3 === 1_197_600, sBio.poitiers_f3);
// Biodiagnostic Advens n'entre PAS dans le F3 — depuis le 02/12/2026, il entre dans ADVENS (apport), plus de solde propre.
check("Biodiagnostic Advens n'entre PAS dans le F3, mais dans ADVENS (absorbé par apport)",
  sBio.poitiers_f3 === 1_197_600 && sBio.advens === 3_700_000, { poitiers_f3: sBio.poitiers_f3, advens: sBio.advens });
check("Biodiagnostic 1 n'a pas de solde propre (son argent est déjà dans le F3)",
  !SOLDES.some((x) => x.cle === "biodiagnostic"), SOLDES.map((x) => x.cle));

// --- La colonne « Autres » (13/11/2026) ---
// Elle alimente le solde de la ligne où elle se trouve, et compte dans la recette.
const sAutres = calculerSoldes({ poitiers_f3: 50_000, carte_visa: 10_000, medicaments: 0 }, {
  poitiers: { autres: 7_000 }, carte_visa: { autres: 3_000 }, medicaments: { autres: 500 },
});
check("« Autres » alimente le F3 de sa ligne : 50000 + 7000 = 57000", sAutres.poitiers_f3 === 57_000, sAutres.poitiers_f3);
check("« Autres » alimente la Carte Visa : 10000 + 3000 = 13000", sAutres.carte_visa === 13_000, sAutres.carte_visa);
check("« Autres » alimente Médicaments : 500", sAutres.medicaments === 500, sAutres.medicaments);
check("« Autres » compte dans la recette totale",
  recetteTotale({ poitiers: { autres: 7_000 }, autres: { autres: 1_000 } }) === 8_000);

// Décision du 06/11/2026 : la carte ne transite plus par la caisse. Une donnée héritée sur
// `poitiers.visa` ne doit donc plus peser sur le F3 — sans quoi la correction des journées
// d'octobre serait silencieusement défaite par un prochain recalcul.
const sHerite = calculerSoldes({ poitiers_f3: 100_000 }, { poitiers: { especes: 50_000, visa: 999_999 } as any });
check("une Visa héritée en caisse est ignorée par le F3", sHerite.poitiers_f3 === 150_000, sHerite.poitiers_f3);
check("la ligne Carte Visa a disparu du bloc POITIERS", !BLOCS.find((b) => b.cle === "poitiers")!.lignes.some((l) => l.cle === "visa"));

check("tous les soldes définis", SOLDES.every((x) => typeof s[x.cle] === "number"));

const r = recetteTotale(m);
const attendu = 50_000 + 20_000 + 5_000 + 7_000 + 12_000 + 8_000 + 2_000 + 4_000 + 30_000 + 6_000;
check(`recette totale = somme des entrées (${attendu}), retraits exclus`, r === attendu, r);

const enchaine = calculerSoldes(s, { poitiers: { especes: 1_000, retrait: 500 } });
check("report J → J+1 : F3 Poitiers = 120000 + 1000 − 500 = 120500", enchaine.poitiers_f3 === 120_500, enchaine.poitiers_f3);
check("formule lisible, avec l'apport du laboratoire et les frais bancaires",
  formule(SOLDES[0]) === "J-1 + Espèces + Autres + Biodiagnostic 1 − Retrait − Frais bancaires", formule(SOLDES[0]));

// --- Frais de retrait (02/12/2026) : saisis à la main, jamais calculés ---
// Garde-fou central du lot : ils diminuent la caisse concernée, mais ne sont JAMAIS une recette
// négative — `recetteTotale` ne somme que les lignes `entree`, donc un retrait (frais compris)
// ne doit strictement rien y changer.
{
  const avant = recetteTotale({ poitiers: { especes: 10_000 } });
  const apres = recetteTotale({ poitiers: { especes: 10_000, frais_om: 500 } });
  check("un frais OM ne change pas la recette totale", avant === apres, { avant, apres });
}
{
  const sFraisOm = calculerSoldes({ poitiers_om: 20_000 }, { poitiers: { om: 5_000, frais_om: 1_200 } });
  check("un frais OM diminue le solde OM POITIERS : 20000 + 5000 − 1200 = 23800", sFraisOm.poitiers_om === 23_800, sFraisOm.poitiers_om);
}
{
  const avant = recetteTotale({ poitiers: { momo: 3_000 } });
  const apres = recetteTotale({ poitiers: { momo: 3_000, frais_momo: 300 } });
  check("un frais MOMO ne change pas la recette totale", avant === apres, { avant, apres });
  const sFraisMomo = calculerSoldes({ poitiers_momo: 1_000 }, { poitiers: { momo: 2_000, frais_momo: 300 } });
  check("un frais MOMO diminue le solde MOMO POITIERS : 1000 + 2000 − 300 = 2700", sFraisMomo.poitiers_momo === 2_700, sFraisMomo.poitiers_momo);
}
{
  const avant = recetteTotale({ poitiers: { especes: 50_000 } });
  const apres = recetteTotale({ poitiers: { especes: 50_000, frais_banque: 2_000 } });
  check("des frais bancaires ne changent pas la recette totale", avant === apres, { avant, apres });
  const sFraisBanquePoitiers = calculerSoldes({ poitiers_f3: 100_000 }, { poitiers: { especes: 10_000, frais_banque: 2_000 } });
  check("des frais bancaires diminuent le F3 POITIERS : 100000 + 10000 − 2000 = 108000", sFraisBanquePoitiers.poitiers_f3 === 108_000, sFraisBanquePoitiers.poitiers_f3);
}

// --- Le solde ADVENS (02/12/2026) ---
// Comble le trou où le bloc `autres` n'alimentait aucune tuile. Doit sommer SES PROPRES lignes
// ET l'apport Biodiagnostic Advens — l'ancien solde `biodiagnostic_advens`, désormais absorbé.
{
  const sAdvens = calculerSoldes({ advens: 1_000_000 }, {
    autres: { tdm: 10_000, partage: 20_000, quantiferon: 5_000, tepscan: 3_000, therapie_vie: 7_000, therapie_sommeil: 4_000, invest_advens: 6_000, autres: 2_000 },
    biodiagnostic_advens: { especes: 500_000, cheque: 100_000, autres: 1_000, retrait: 50_000 },
  });
  // `partage` (« Invest ») vaut 20 000 dans le jeu d'essai et ne doit PAS être compté : arbitrage
  // du 02/12/2026, seul « Invest Advens » alimente ADVENS. La ligne est laissée renseignée exprès,
  // pour que le test échoue si elle revenait dans l'assiette.
  const attenduAdvens = 1_000_000 + (10_000 + 5_000 + 3_000 + 7_000 + 4_000 + 6_000 + 2_000) + (500_000 + 100_000 + 1_000 - 50_000);
  check("ADVENS somme les lignes du bloc « autres » et l'apport Biodiagnostic Advens", sAdvens.advens === attenduAdvens, { obtenu: sAdvens.advens, attenduAdvens });
  check("ADVENS n'inclut PAS « Invest » (`partage`), seulement « Invest Advens »",
    !SOLDES.find((x) => x.cle === "advens")!.plus.includes("partage"), SOLDES.find((x) => x.cle === "advens")!.plus);
  // Et « Invest » n'alimente aucun autre solde : état assumé, en attendant que le DAF le désigne.
  check("« Invest » n'alimente aucun solde pour l'instant",
    !SOLDES.some((x) => x.plus.includes("partage") || (x.apports ?? []).some((a) => a.plus.includes("partage"))),
    SOLDES.filter((x) => x.plus.includes("partage")).map((x) => x.cle));
}
check("il n'existe plus de solde « biodiagnostic_advens »", !SOLDES.some((x) => x.cle === "biodiagnostic_advens"), SOLDES.map((x) => x.cle));
{
  const f = formule(SOLDES.find((x) => x.cle === "advens")!);
  check("formule ADVENS lisible, avec l'apport Biodiagnostic Advens",
    f === "J-1 + TDM + Quantiferon + TEPSCAN + Thérapie de vie + Thérapie de sommeil + Invest Advens + Autres + Biodiagnostic Advens", f);
}

// --- Trois nouveaux champs d'« Autres prestations » (02/12/2026) : ce sont des recettes réelles ---
check("Thérapie de vie / Thérapie de sommeil / Invest Advens comptent dans la recette totale",
  recetteTotale({ autres: { therapie_vie: 1_000, therapie_sommeil: 2_000, invest_advens: 3_000 } }) === 6_000);

// --- Non-régression sur les chiffres réels de la DAF (octobre 2026) ---
// Le relevé papier de la DAF annonçait un F3 supérieur à celui de la plateforme d'un montant qui
// restait constant puis sautait : 97 600 à partir du 16/10, 136 450 à partir du 23/10, 193 450 à
// partir du 30/10. Ces trois sauts sont, au franc près, les recettes Biodiagnostic 1 de ces
// journées. Rejouer la chaîne doit retrouver les chiffres du relevé.
const chaineReelle: { date: string; f3Avant: number; bio: number; dafAttendu: number }[] = [
  { date: "16/10", f3Avant: 31_857_420, bio: 97_600, dafAttendu: 33_318_064 },
  { date: "18/10", f3Avant: 34_178_560, bio: 0, dafAttendu: 34_462_560 },
  { date: "19/10", f3Avant: 34_364_960, bio: 0, dafAttendu: 24_096_060 },
  { date: "20/10", f3Avant: 23_998_460, bio: 0, dafAttendu: 22_679_060 },
];
// Mouvements POITIERS réels de ces journées (espèces / retrait), relus en production le 12/11.
const reels: Record<string, { especes: number; retrait: number }> = {
  "16/10": { especes: 1_363_044, retrait: 0 },
  "18/10": { especes: 186_400, retrait: 0 },
  "19/10": { especes: 1_623_500, retrait: 11_990_000 },
  "20/10": { especes: 3_113_000, retrait: 4_530_000 },
};
// Cumul des recettes Biodiagnostic 1 déjà dans la caisse à l'ouverture de chaque journée.
const cumulBio: Record<string, number> = { "16/10": 0, "18/10": 97_600, "19/10": 97_600, "20/10": 97_600 };
for (const l of chaineReelle) {
  const mvt = reels[l.date];
  const calc = calculerSoldes(
    { poitiers_f3: l.f3Avant + cumulBio[l.date] },
    { poitiers: { especes: mvt.especes, retrait: mvt.retrait }, biodiagnostic: { especes: l.bio } },
  );
  check(`${l.date} : le F3 calculé retrouve le relevé de la DAF (${l.dafAttendu})`, calc.poitiers_f3 === l.dafAttendu, calc.poitiers_f3);
}

// --- Les Lilas et « E DR TIM » retirés le 02/12/2026 : garde-fou de non-retour ---
// Jamais une seule écriture en 48 journées de production, soldes à zéro de bout en bout.
// « E DR TIM FINANCE » en revanche RESTE : ne pas confondre les deux.
check("le bloc « lilas » n'existe plus", !BLOCS.some((b) => b.cle === "lilas"), BLOCS.map((b) => b.cle));
check("les trois soldes Lilas n'existent plus", !SOLDES.some((x) => x.cle.startsWith("lilas_")), SOLDES.map((x) => x.cle));
check("le solde « edrtim » (report pur, immobile) n'existe plus", !SOLDES.some((x) => x.cle === "edrtim"), SOLDES.map((x) => x.cle));
check("« E DR TIM FINANCE » est toujours là, lui",
  SOLDES.some((x) => x.cle === "edrtim_finance") && BLOCS.some((b) => b.cle === "edrtim_finance"));

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); } else console.log("\nTous les tests passent.");

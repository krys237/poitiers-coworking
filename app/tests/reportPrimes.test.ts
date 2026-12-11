// Report des primes d'un mois sur l'autre : `npm run test:report`
import { CHAMPS_REPORTES, estIssueDuPlanning, reportApplicable, reportPrimes, saisieAvecReport } from "../convex/lib/reportPrimes.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => {
  if (cond) console.log("  ok  " + nom);
  else { console.error("  KO  " + nom, d ?? ""); echecs++; }
};

type L = { periode: string; societe?: string } & Record<string, unknown>;
const sgc = (l: L[]) => l.find((x) => x.societe === "SGC");

// Le cas d'AMEFFO LUCIE : novembre saisi pour SGC, décembre vide.
const ameffo: L[] = [
  { periode: "2026-11", societe: "SGC", transport: 4000, primeAssiduite: 2500, primeLait: 5000, primeSalissure: 3000,
    indemniteLogement: 5075, anciennete: 20147, mutuellePct: 3, joursTravailles: 30, heuresSup: 12000, acompte: 20000,
    sanctions: 500, absences: 500, gratification: 50000, ancienneteSeparee: 1500 },
  { periode: "2026-11", societe: "SESAME", transport: 999 },
];
const r = reportPrimes(ameffo, "2026-12", sgc);
check("AMEFFO : décembre reprend les primes de novembre", r?.de === "2026-11", r);
check("… transport, assiduité, lait, salissure, logement", r?.valeurs.transport === 4000 && r?.valeurs.primeAssiduite === 2500
  && r?.valeurs.primeLait === 5000 && r?.valeurs.primeSalissure === 3000 && r?.valeurs.indemniteLogement === 5075, r);
check("… l'ancienneté et la mutuelle", r?.valeurs.anciennete === 20147 && r?.valeurs.mutuellePct === 3);
check("… la part de SGC, jamais celle de SESAME", r?.valeurs.transport !== 999);
for (const c of ["joursTravailles", "heuresSup", "acompte", "sanctions", "absences", "gratification", "ancienneteSeparee"])
  check(`… ${c} n'est PAS reporté`, !(c in (r?.valeurs ?? {})));

check("remonte au DERNIER mois saisi, même lointain",
  reportPrimes([{ periode: "2026-08", societe: "SGC", transport: 1 }, { periode: "2026-10", societe: "SGC", transport: 2 }], "2026-12", sgc)?.valeurs.transport === 2);
check("ignore un mois sans ligne pour ce couple et remonte plus loin",
  reportPrimes([{ periode: "2026-10", societe: "SGC", transport: 7 }, { periode: "2026-11", societe: "SESAME", transport: 9 }], "2026-12", sgc)?.valeurs.transport === 7);
check("n'utilise jamais un mois postérieur ou le mois lui-même",
  reportPrimes([{ periode: "2026-12", societe: "SGC", transport: 1 }, { periode: "2027-01", societe: "SGC", transport: 1 }], "2026-12", sgc) === null);
check("aucune saisie antérieure → pas de report", reportPrimes([], "2026-12", sgc) === null);
check("les montants nuls ou invalides ne sont pas repris",
  Object.keys(reportPrimes([{ periode: "2026-11", societe: "SGC", transport: 0, primeLait: NaN, primePanier: -5 }], "2026-12", sgc)!.valeurs).length === 0);
check("la liste des champs reportés ne contient que des primes, l'ancienneté et la mutuelle",
  !CHAMPS_REPORTES.some((c) => ["joursTravailles", "heuresSup", "acompte", "sanctions", "absences", "gratification", "dettesSoins"].includes(c)));

// --- Saisie créée par le planning (11/12/2026) ---------------------------------------
// Un congé posé à l'avance pour janvier créait une saisie aux primes vides, qui bloquait le report.
{
  const nov = { periode: "2026-11", transport: 15000, primeAssiduite: 10000, joursTravailles: 30 };
  const decPlanning = { periode: "2026-12", transport: 0, primesVariables: 0, joursTravailles: 24, issueDuPlanning: true };
  const decRh = { periode: "2026-12", transport: 0, primeAssiduite: 0, joursTravailles: 24 };
  check("une saisie du planning laisse passer le report", reportApplicable(decPlanning) && estIssueDuPlanning(decPlanning));
  check("une saisie enregistrée par la RH le bloque", !reportApplicable(decRh));
  check("sans saisie, le report s'applique", reportApplicable(undefined));

  const r = reportPrimes([nov], "2026-12", (l) => l[0]);
  const fusion = saisieAvecReport(decPlanning, r) as Record<string, number>;
  check("fusion : primes du report, jours du planning",
    fusion.transport === 15000 && fusion.primeAssiduite === 10000 && fusion.joursTravailles === 24, fusion);
  check("saisie RH sans report : intacte", saisieAvecReport(decRh, null) === decRh);

  const janv = reportPrimes([nov, decPlanning], "2027-01", (l) => l[0]);
  check("la saisie du planning n'est jamais « la dernière saisie » : janvier reprend novembre",
    janv?.de === "2026-11" && janv.valeurs.transport === 15000, janv);
  const janvRh = reportPrimes([nov, decRh], "2027-01", (l) => l[0]);
  check("une saisie RH à zéro reste, elle, la référence (prime retirée volontairement)",
    janvRh?.de === "2026-12" && janvRh.valeurs.transport === undefined, janvRh);
}

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

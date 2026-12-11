// Décompte d'un congé : le dimanche n'y entre pas (`npm run test:decompteConges`).
//
// Règle rappelée par la RH le 11/12/2026 : « le dimanche est considéré comme un jour férié payé
// en permanence ; quand la personne part en congé, le dimanche n'entre pas dans le décompte ».
// Le cas de départ est le congé de recette du 1er au 7 décembre 2026 (dimanche 6 inclus), que
// l'écran des absences affichait « 7 j » alors que la paie en décomptait 6.
import {
  decompteAbsence, feriesPourPeriode, libelleDecompte, resumeMois, PERIODE_DIMANCHE_TOUJOURS_EXCLU,
} from "../convex/lib/absences.ts";
import { indexFeries } from "../convex/lib/congesOuvrables.ts";
import { feriesParDefaut } from "../convex/lib/joursFeriesCameroun.ts";

let echecs = 0;
function verifie(nom: string, ok: boolean, detail?: unknown) {
  if (ok) console.log(`  ✔ ${nom}`);
  else { echecs++; console.error(`  ✘ ${nom}`, detail ?? ""); }
}

const feries2026 = indexFeries(feriesParDefaut(2026));
const conge = (dateDebut: string, dateFin: string) => ({ type: "conge_paye", dateDebut, dateFin });

console.log("Décompte d'un congé payé");
{
  const d = decompteAbsence(conge("2026-12-01", "2026-12-07"), feries2026);
  verifie("1er → 7 décembre : 6 jours ouvrables, pas 7", d.jours === 6 && d.calendaires === 7, d);
  verifie("… le dimanche 6 est compté comme exclu", d.dimanches === 1 && d.feries === 0, d);
  verifie("… retour le mardi 8", d.dateRetour === "2026-12-08", d);
  verifie("… libellé explicite", libelleDecompte(d) === "6 j ouvrables · 7 calendaires, 1 dimanche exclu", libelleDecompte(d));
}
{
  const d = decompteAbsence(conge("2026-12-21", "2026-12-31"), feries2026);
  verifie("21 → 31 décembre : dimanche 27 et Noël exclus → 9 j", d.jours === 9 && d.dimanches === 1 && d.feries === 1, d);
}
{
  const d = decompteAbsence(conge("2026-01-11", "2026-01-12"), feries2026);
  verifie("départ un dimanche (11/01/2026) : 1 jour, signalé", d.jours === 1 && d.departNonOuvrable, d);
}
{
  const d = decompteAbsence(conge("2026-12-05", "2026-12-05"), feries2026);
  verifie("un samedi seul compte 1 jour (semaine de 6 jours ouvrables)", d.jours === 1 && !d.departNonOuvrable, d);
}
{
  const d = decompteAbsence(conge("2026-12-06", "2026-12-06"), feries2026);
  verifie("un dimanche seul ne coûte aucun jour de congé", d.jours === 0 && d.dimanches === 1, d);
}
{
  const d = decompteAbsence(conge("2026-12-28", "2027-01-04"), indexFeries([...feriesParDefaut(2026), ...feriesParDefaut(2027)]));
  // 28,29,30,31 déc + 1er janv (férié) + 2 janv (sam) + 3 (dim) + 4 (lun) → 6 ouvrables
  verifie("congé à cheval sur 2026/2027 : Jour de l'An et dimanche exclus → 6 j", d.jours === 6 && d.feries === 1 && d.dimanches === 1, d);
}

console.log("Les autres absences restent calendaires");
{
  const d = decompteAbsence({ type: "maladie", dateDebut: "2026-12-01", dateFin: "2026-12-07" }, feries2026);
  verifie("maladie 1er → 7 décembre : 7 jours calendaires", d.jours === 7 && !d.enOuvrables, d);
}

console.log("Paie : le dimanche reste payé dans le salaire");
{
  const r = resumeMois({
    employe: { joursBase: 30 },
    evenements: [{ type: "conge_paye", dateDebut: "2026-12-01", dateFin: "2026-12-07", paye: true }],
    periode: "2026-12", congesParMois: 1.5, feries: feries2026,
  });
  verifie("6 jours de congé, 24 jours travaillés (le dimanche reste dans le salaire)", r.congesPrisMois === 6 && r.joursTravailles === 24, r);
  const ecran = decompteAbsence(conge("2026-12-01", "2026-12-07"), feries2026);
  verifie("l'écran et la paie donnent le même chiffre", ecran.jours === r.congesPrisMois);
}

console.log("Calendrier des fériés manquant");
{
  verifie("à partir de décembre 2026 : on exclut au moins les dimanches", feriesPourPeriode([], "2027-01")?.size === 0);
  verifie("avant : repli calendaire inchangé (mois déjà arrêtés)", feriesPourPeriode([], "2026-11") === undefined);
  verifie("seuil documenté", PERIODE_DIMANCHE_TOUJOURS_EXCLU === "2026-12");
  const r = resumeMois({
    employe: { joursBase: 30 },
    evenements: [{ type: "conge_paye", dateDebut: "2027-01-04", dateFin: "2027-01-10", paye: true }],
    periode: "2027-01", congesParMois: 1.5, feries: feriesPourPeriode([], "2027-01"),
  });
  verifie("janvier 2027 sans calendrier : 4 → 10 janvier = 6 jours, pas 7", r.congesPrisMois === 6 && r.joursTravailles === 24, r);
  verifie("un férié non chômé n'est pas exclu", feriesPourPeriode([{ date: "2027-03-26", chome: false }], "2027-03")?.has("2027-03-26") === false);
}

console.log("Calendrier 2027 et fêtes civiles un dimanche (loi n°73/5, art. 2)");
{
  const f27 = feriesParDefaut(2027);
  const dates = f27.map((f) => f.date).sort();
  verifie("2027 : 8 fériés par défaut (aucune fête civile un dimanche)", f27.length === 8, dates);
  verifie("2027 : Vendredi Saint le 26/03, Ascension le 06/05",
    dates.includes("2027-03-26") && dates.includes("2027-05-06"), dates);
  verifie("2027 : Assomption le dimanche 15/08, sans lendemain (fête religieuse, art. 3)",
    dates.includes("2027-08-15") && !dates.includes("2027-08-16"), dates);
  const f23 = feriesParDefaut(2023);
  verifie("2023 : 1er janvier un dimanche → lundi 2 janvier chômé",
    f23.some((f) => f.date === "2023-01-02" && f.chome !== false), f23.map((f) => f.date));
  const f33 = feriesParDefaut(2033);
  // 2033 : 1er mai un dimanche → lundi 2 mai
  verifie("2033 : Fête du Travail un dimanche → lundi 2 mai", f33.some((f) => f.date === "2033-05-02"), f33.map((f) => f.date));
}

if (echecs) {
  console.error(`\n${echecs} test(s) en échec`);
  process.exit(1);
} else console.log("\nTous les tests passent.");

// Calcul partagé des bulletins d'une période (utilisé par payroll, courrier, archives, audit, DIPE).
// Mois ouvert → calcul réactif à la volée ; mois clôturé → snapshots figés. Forme de sortie unifiée.
//
// Depuis le lot R2 bis, l'unité n'est plus l'employé mais le COUPLE (employé, société) : chaque
// société est un employeur distinct qui verse, déclare et cotise pour son propre compte (décision
// du 20/10/2026, « SESAME déclare de son côté »). Un employé rattaché à deux sociétés produit donc
// DEUX bulletins indépendants, chacun avec son propre plafond CNPS et ses propres tranches d'IRPP.
// Aucune consolidation : c'est la conséquence assumée de la déclaration séparée.
//
// Un employé rattaché à une seule société — le cas de tout l'effectif avant la migration — donne
// exactement le même bulletin qu'avant : même société, même salaire de base, même saisie.
import { QueryCtx, MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import { rubriquesPourPeriode } from "../rubriques";
import { statutDocument } from "./immatriculation";
import { rubriquesDeLaSaisie } from "./rubriques";
import { reportApplicable, reportPrimes, saisieAvecReport, type Report } from "./reportPrimes";
import { baremeDepuisDocument, computeBulletin, SaisieMois, Bareme, LigneGain, LigneCotisation, Extras, DetailsBulletin } from "./paie";
import {
  cleCouple, pourSociete, rattachementsEffectifs, societePrincipale, toutesPourSociete, subitLesRetenues,
  type Rattachement, type Societe,
} from "./societes";
import { resumeMois, CONGES_PAR_MOIS_DEFAUT, feriesPourPeriode } from "./absences";
import { allocationConge, congePayeDuMois, type ReglesAllocation } from "./allocationConge";
import { bornesPeriode } from "./periode";

type Ctx = QueryCtx | MutationCtx;

export interface BulletinPeriode {
  /**
   * Clé stable du couple (employé, société) : `<employeId>:<SOCIETE>`. C'est elle qui identifie une
   * ligne d'écran, un brouillon de saisie ou une sélection — `employeId` seul ne suffit plus, un
   * pluri-employé ayant plusieurs bulletins dans le même mois.
   */
  cle: string;
  employeId: Id<"employes">;
  matricule: string;
  /** Matricule du salarié chez CETTE société, quand elle le numérote autrement. */
  matriculeEmployeur?: string;
  nom: string;
  fonction?: string;
  adresse?: string;
  cnps?: string;
  niu?: string;
  email?: string;
  whatsapp?: string;
  categorie?: string;
  echelon?: string;
  departement?: string;
  dateDebut?: string;
  societe: Societe;
  /** Nombre de sociétés qui rémunèrent cet employé ce mois-là (1 = cas courant). */
  nbSocietes: number;
  salaireBase: number;    // salaire de base mensuel VERSÉ PAR CETTE SOCIÉTÉ
  /**
   * Immatriculation fiscale du salarié (lot R8) : décide du titre du document, du droit au PDF
   * et de la présence au DIPE. Portée par la FICHE et non par le rattachement — l'arbitrage du
   * 04/11/2026 dit que c'est l'immatriculation de l'employé, pas celle de la société.
   */
  immatriculeImpots?: boolean;
  titreDocument: string;
  baremeId: Id<"baremes">;
  brut: number;
  totalRetenues: number;
  net: number;
  lignesGain: LigneGain[];
  cotisations: LigneCotisation[];
  details?: DetailsBulletin;
  periodeDu: string;
  periodeAu: string;
  datePaiement: string;
  statut?: "genere" | "envoye";
  envoyeLe?: string;
  valide: boolean;        // mois clôturé = bulletin validé
  valideLe?: string;
  /**
   * Les ENTRÉES de l'allocation de congé, pour que l'aperçu de saisie la recalcule avec la même
   * fonction (`lib/allocationConge.allocationConge`) et les mêmes dates que ce bulletin.
   * Absent = aucun congé payé ce mois-ci, donc pas d'allocation.
   *
   * L'assiette n'y figure pas volontairement : elle vaut `salaireBase + anciennete`, et
   * l'ancienneté est un champ ÉDITABLE du récapitulatif. Passer un montant figé serait faux dès
   * que la RH la modifie — c'est pour cette raison que l'aperçu doit recalculer, et non recevoir.
   * Écart É1 de `docs/coherence/ECARTS-CHIFFRES-DERIVES.md`.
   */
  allocation?: { dateDepart: string; dateRetourPrecedent?: string; dateEmbauche?: string; regles: Partial<ReglesAllocation> };
  /**
   * Présent quand le couple n'a pas de saisie ce mois-ci et que ses primes sont REPRISES de sa
   * dernière saisie (`lib/reportPrimes`, 08/12/2026). L'écran s'en sert comme valeurs de départ
   * — pour afficher exactement ce que le serveur a calculé — et le signale.
   */
  report?: { de: string; valeurs: Record<string, number> };
}

const SAISIE_VIDE = {
  joursTravailles: 30, absencesJours: 0, sanctions: 0, primesVariables: 0, transport: 0, primeAssiduite: 0, indemniteLogement: 0,
  heuresSup: 0, anciennete: 0, mutuellePct: 0, dettesSoins: 0, acompte: 0, absences: 0,
};

export function baremeFromDoc(b: Doc<"baremes">): Bareme {
  // La projection vit dans `lib/paie.baremeDepuisDocument`, partagée avec l'aperçu de l'écran.
  return baremeDepuisDocument(b);
}

export async function baremePourPeriode(ctx: Ctx, periode: string) {
  const debut = `${periode}-01`;
  const baremes = await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect();
  return baremes.find((b) => b.statut === "actif" && b.effectiveFrom <= debut) ?? null;
}

/** Les rattachements effectifs d'un employé : lignes explicites, ou repli sur `employes.societe`. */
export async function rattachementsDe(ctx: Ctx, e: Doc<"employes">): Promise<Rattachement[]> {
  const lignes = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", e._id)).collect();
  return rattachementsEffectifs(e, lignes);
}

/** La société porteuse de la fiche — clé de compatibilité des saisies et primes sans société. */
export async function societePrincipaleDe(ctx: Ctx, e: Doc<"employes">): Promise<Societe> {
  const lignes = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", e._id)).collect();
  return societePrincipale(e, lignes);
}

/**
 * Identité d'une ligne de bulletin : la fiche pour ce qui est personnel (nom, adresse, WhatsApp),
 * le RATTACHEMENT pour ce qui appartient à l'employeur (matricule interne, CNPS, catégorie,
 * salaire de base). Deux employeurs n'immatriculent pas forcément le même salarié pareil.
 */
function identite(e: Doc<"employes">, r: Rattachement, nbSocietes: number) {
  return {
    cle: cleCouple(String(e._id), r.societe),
    employeId: e._id,
    matricule: e.matricule,
    matriculeEmployeur: r.matriculeEmployeur ?? e.matricule,
    nom: e.nom, fonction: e.fonction, adresse: e.adresse,
    cnps: r.cnpsEmployeur ?? e.cnps,
    niu: r.niuEmployeur ?? e.niu,
    email: e.email, whatsapp: e.whatsapp,
    categorie: r.categorie ?? e.categorie,
    echelon: r.echelon ?? e.echelon,
    departement: undefined as string | undefined,
    dateDebut: r.dateDebut ?? e.dateDebut,
    societe: r.societe,
    nbSocietes,
    salaireBase: r.salaireBase,
    immatriculeImpots: e.immatriculeImpots,
    titreDocument: statutDocument(e.immatriculeImpots).titre,
  };
}

/**
 * Lignes du registre « Primes & charges » d'un COUPLE (employé, société) pour un mois.
 * Une prime versée par SOFINA n'a rien à faire dans le bulletin de SGC : c'est un autre employeur.
 */
async function extrasPour(
  ctx: Ctx, employeId: Id<"employes">, periode: string, societe: Societe, principale: Societe,
): Promise<Extras> {
  const toutes = await ctx.db.query("primesCharges")
    .withIndex("by_employe_periode", (q) => q.eq("employeId", employeId).eq("periode", periode)).collect();
  const lignes = toutesPourSociete(toutes, societe, principale);
  return {
    primes: lignes.filter((l) => l.type === "prime").map((l) => ({ libelle: l.libelle, montant: l.montant })),
    charges: lignes.filter((l) => l.type === "charge").map((l) => ({ libelle: l.libelle, montant: l.montant })),
  };
}

export async function bulletinsPourPeriode(ctx: Ctx, periode: string, entiteId?: Id<"entites">): Promise<{
  cloture: boolean; baremeId: Id<"baremes"> | null; bulletins: BulletinPeriode[]; erreur?: string;
  periodeDu: string; periodeAu: string; datePaiement: string;
}> {
  const params = await ctx.db.query("parametresEntreprise").first();
  const bornes = bornesPeriode(periode, params?.jourPaiement ?? 5);
  // Clôture et bulletins figés sont cherchés DANS la société quand elle est fournie. Sans ces deux
  // lignes, clôturer novembre chez POITIERS gèlerait novembre chez EDR-TIM, et la lecture d'un
  // mois clôturé d'un côté rendrait les bulletins figés de TOUTES les sociétés.
  //
  // L'exécutant du lot 6 l'a signalé sans y toucher, et il a eu raison : ma fiche ne l'autorisait
  // qu'à deux lignes dans ce fichier. La restriction était trop serrée — c'est la fiche qui était
  // en défaut, pas lui. Levée ici, par l'intégrateur, comme son compte rendu le demandait.
  const cloture = entiteId
    ? await ctx.db.query("cloturesPaie").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).unique()
    : await ctx.db.query("cloturesPaie").withIndex("by_periode", (q) => q.eq("periode", periode)).unique();

  if (cloture) {
    const figes = entiteId
      ? await ctx.db.query("bulletins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
      : await ctx.db.query("bulletins").withIndex("by_periode", (q) => q.eq("periode", periode)).collect();
    const bulletins: BulletinPeriode[] = [];
    for (const b of figes) {
      const e = await ctx.db.get(b.employeId);
      if (!e) continue;
      // Le bulletin figé porte SA société : on retrouve le rattachement correspondant pour
      // restituer l'identité employeur de l'époque. Si le rattachement a disparu depuis, la fiche
      // sert de repli — un mois clôturé reste lisible quoi qu'il arrive à l'organisation.
      const rattachements = await rattachementsDe(ctx, e);
      const r = rattachements.find((x) => x.societe === b.societe) ?? { ...rattachements[0], societe: b.societe };
      bulletins.push({
        ...identite(e, r, rattachements.length),
        baremeId: b.baremeId, brut: b.brut, totalRetenues: b.totalRetenues, net: b.net,
        lignesGain: b.lignesGain, cotisations: b.cotisations, details: b.details, statut: b.statut, envoyeLe: b.envoyeLe,
        periodeDu: bornes.du, periodeAu: bornes.au, datePaiement: bornes.paiement, valide: true, valideLe: cloture.closedAt,
      });
    }
    bulletins.sort((a, b) => a.nom.localeCompare(b.nom) || a.societe.localeCompare(b.societe));
    return { cloture: true, baremeId: cloture.baremeId, bulletins, ...bornesTriplet(bornes) };
  }

  const baremeDoc = await baremePourPeriode(ctx, periode);
  if (!baremeDoc) return { cloture: false, baremeId: null, bulletins: [], erreur: "Aucun barème applicable à cette période.", ...bornesTriplet(bornes) };
  // Le catalogue de rubriques est résolu pour LA période, comme le barème : un mois clôturé ne
  // sera jamais recalculé avec une définition d'assiette plus récente.
  const bareme = { ...baremeFromDoc(baremeDoc), rubriques: await rubriquesPourPeriode(ctx, periode) };
  const congesParMois = params?.congesParMois ?? CONGES_PAR_MOIS_DEFAUT;

  // Bascule du lot R4 : les congés payés se comptent désormais en jours OUVRABLES, ce qui exige
  // le calendrier des fériés de l'année de la période. S'il n'est pas encore initialisé, on
  // retombe sur le décompte CALENDAIRE plutôt que de refuser de produire un bulletin — un
  // calendrier manquant est un défaut de paramétrage, pas une raison de bloquer la paie. L'écran
  // Planning annuel le réclame par un bandeau.
  const anneePeriode = +periode.slice(0, 4);
  const feriesLignes = await ctx.db
    .query("joursFeries")
    .withIndex("by_annee", (q) => q.eq("annee", anneePeriode))
    .collect();
  // Depuis décembre 2026, un calendrier manquant n'exclut plus « rien » : les dimanches restent
  // hors du décompte des congés (voir `feriesPourPeriode`).
  const feries = feriesPourPeriode(feriesLignes, periode);

  const employes = (entiteId ? await ctx.db.query("employes").withIndex("by_entite_matricule", (q) => q.eq("entiteId", entiteId)).collect() : await ctx.db.query("employes").collect()).filter((e) => e.actif).sort((a, b) => a.nom.localeCompare(b.nom));
  const bulletins: BulletinPeriode[] = [];
  for (const e of employes) {
    const lignesRattachement = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", e._id)).collect();
    const rattachements = rattachementsEffectifs(e, lignesRattachement);
    const principale = societePrincipale(e, lignesRattachement);
    // Les jours travaillés et les congés sont des faits de la PERSONNE, pas de l'employeur : le
    // même résumé mensuel sert aux deux bulletins. Ce que chaque société saisit à part, c'est ses
    // propres montants (salaire de base, primes, acompte…).
    const evs = await ctx.db.query("absences").withIndex("by_employe", (q) => q.eq("employeId", e._id)).collect();
    const r = resumeMois({ employe: e, evenements: evs, periode, congesParMois, feries });
    const saisies = await ctx.db.query("saisiesMensuelles")
      .withIndex("by_employe_periode", (q) => q.eq("employeId", e._id).eq("periode", periode)).collect();
    // Les saisies antérieures, lues seulement si un couple en a besoin pour son report.
    let anterieures: typeof saisies | null = null;

    for (const rat of rattachements) {
      const saisieDuMois = pourSociete(saisies, rat.societe, principale);
      // Report des primes (08/12/2026) : sans saisie ce mois-ci, les montants de la dernière.
      let report: Report | null = null;
      if (reportApplicable(saisieDuMois) && bareme.primesReportees) {
        anterieures ??= await ctx.db.query("saisiesMensuelles")
          .withIndex("by_employe_periode", (q) => q.eq("employeId", e._id).lt("periode", periode)).collect();
        report = reportPrimes(anterieures, periode, (l) => pourSociete(l, rat.societe, principale));
      }
      const saisie = saisieAvecReport<typeof saisies[number]>(saisieDuMois, report);
      const s: SaisieMois = {
        ...SAISIE_VIDE, ...(saisie ?? {}),
        primeAssiduite: saisie?.primeAssiduite ?? 0, indemniteLogement: saisie?.indemniteLogement ?? 0, absences: saisie?.absences ?? 0,
        joursTravailles: saisie?.joursTravailles ?? r.joursTravailles, joursBase: rat.joursBase,
        congesPris: r.congesPrisMois, congesAcquis: r.congesAcquisCumul, congesRestants: r.soldeConges,
      };
      // Les primes nommées du DIPE sont saisies dans des colonnes dédiées de `saisiesMensuelles`
      // et traduites en montants par code de rubrique, seule forme comprise par les assiettes.
      // La règle vit dans `lib/rubriques.rubriquesDeLaSaisie` et NON ici : l'aperçu de saisie doit
      // appliquer exactement la même, sans quoi les deux écrans affichent deux bruts (écart É2).
      const rubriquesSaisies = rubriquesDeLaSaisie(saisie as Record<string, unknown> | null | undefined);
      // L'allocation de congé au 1/16 (lot R4), rattachée au mois du DÉPART. Elle remplace la
      // proratisation `journalier × joursPris`, qui ne mesurait pas la même chose.
      //
      // L'assiette est `salaire de base + ancienneté` : c'est l'assiette `allocConge` du
      // catalogue, confirmée par la RH le 05/11/2026 (A-VERIFIER A3) contre la lecture plus large
      // de l'art. 73. Elle est reconstituée ici plutôt que lue sur le bulletin, le bulletin
      // dépendant lui-même de l'allocation.
      const conge = congePayeDuMois(evs, periode);
      // Les règles du barème, extraites UNE fois : elles servent au calcul ci-dessous et sont
      // exposées telles quelles sur le bulletin, pour que l'aperçu de saisie recalcule à
      // l'identique au lieu d'en deviner d'autres.
      const reglesAlloc: Partial<ReglesAllocation> = {
        ...(bareme.allocationPlafondMois !== undefined ? { plafondMois: bareme.allocationPlafondMois } : {}),
        ...(bareme.allocationMoisAvantPremierConge !== undefined ? { moisAvantPremierConge: bareme.allocationMoisAvantPremierConge } : {}),
        ...(bareme.allocationConventionFraction !== undefined ? { conventionFraction: bareme.allocationConventionFraction } : {}),
      };
      const entreesAlloc = conge
        ? {
            dateDepart: conge.depart,
            ...(conge.retourPrecedent ? { dateRetourPrecedent: conge.retourPrecedent } : {}),
            ...(e.dateDebut ? { dateEmbauche: e.dateDebut } : {}),
            regles: reglesAlloc,
          }
        : null;
      const alloc = entreesAlloc
        ? allocationConge({ assiette: rat.salaireBase + (saisie?.anciennete ?? 0), ...entreesAlloc })
        : null;
      const extras = {
        ...(await extrasPour(ctx, e._id, periode, rat.societe, principale)),
        rubriques: rubriquesSaisies,
        ...(alloc ? { allocationConge: alloc.montant } : {}),
        // SESAME et SOFINA déduisent elles-mêmes : leur bulletin ne porte que le net.
        ...(subitLesRetenues(rat.societe) ? {} : { sansRetenues: true as const }),
        // Les dates des congés du mois, pour les afficher à côté du nombre de jours (lot R10).
        ...(r.congesDuMois.length ? { periodesConges: r.congesDuMois } : {}),
      };
      // Chaque couple appelle le moteur SÉPARÉMENT : plafond CNPS et tranches d'IRPP par employeur.
      const calc = computeBulletin(rat.salaireBase, s, bareme, extras);
      bulletins.push({
        ...identite(e, rat, rattachements.length),
        baremeId: baremeDoc._id, brut: calc.brut, totalRetenues: calc.totalRetenues, net: calc.net,
        lignesGain: calc.lignesGain, cotisations: calc.cotisations, details: calc.details,
        periodeDu: bornes.du, periodeAu: bornes.au, datePaiement: bornes.paiement, valide: false,
        ...(entreesAlloc ? { allocation: entreesAlloc } : {}),
        ...(report ? { report: { de: report.de, valeurs: { ...report.valeurs, joursTravailles: s.joursTravailles } } } : {}),
      });
    }
  }
  return { cloture: false, baremeId: baremeDoc._id, bulletins, ...bornesTriplet(bornes) };
}

const bornesTriplet = (b: { du: string; au: string; paiement: string }) => ({ periodeDu: b.du, periodeAu: b.au, datePaiement: b.paiement });

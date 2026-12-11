import { query, mutation, internalMutation, QueryCtx, MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Id } from "./_generated/dataModel";
import { requireDroit, requireEntiteSiFournie, verifierAppartenanceEntite } from "./lib/authz";
import { salaireDeBase } from "./lib/paie";
import { rattachementsEffectifs, type Societe } from "./lib/societes";
import { resumeMois, joursCalendaires, joursDansMois, periodesTouchees, PAYE_PAR_DEFAUT, CONGES_PAR_MOIS_DEFAUT, TypeAbsence, decompteAbsence, feriesPourPeriode } from "./lib/absences";
// Planning annuel (lot R1) : decompte en jours OUVRABLES et droit a conge.
import {
  compterOuvrables, controlerLigne, dateRetour, dernierJourConge, droitConge, indexFeries,
  moisDeServiceSurAnnee,
} from "./lib/congesOuvrables";
import { allocationConge, jourSuivant } from "./lib/allocationConge";
import {
  EVENEMENTS_FAMILIAUX, PLAFOND_EVENEMENTS_FAMILIAUX_AN, TYPES_ABSENCE,
  controlerAbsence, joursServiceEffectif, remunererAbsence,
} from "./lib/absencesLegales";
import {
  COULEUR_NEUTRE, LIBELLE_OBSERVATION, OBSERVATION_CONSOMME, compteAllocation, detecterChevauchements,
  doublonsEmploye, graduationsMois, joursDeLAnnee, observationDeduite, segmentFrise,
  type CongePose, type Observation,
} from "./lib/planningAnnuel";

// Doit rester aligné sur `schema.ts` et sur le catalogue de `lib/absencesLegales.ts`.
const TYPE = v.union(
  v.literal("conge_paye"), v.literal("absence"), v.literal("maladie"), v.literal("autre"),
  v.literal("maternite"), v.literal("accident_travail"), v.literal("evenement_familial"),
  v.literal("chomage_technique"), v.literal("mise_a_pied"), v.literal("sans_solde"),
  v.literal("formation_syndicale"),
);

async function tauxConges(ctx: QueryCtx | MutationCtx) {
  const p = await ctx.db.query("parametresEntreprise").first();
  return p?.congesParMois ?? CONGES_PAR_MOIS_DEFAUT;
}

// Vue mensuelle : une ligne par employé actif (agrégats + solde + événements du mois + état de la saisie de paie).
export const vueMensuelle = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/paie/planning");
    await requireEntiteSiFournie(ctx, entiteId);
    const congesParMois = await tauxConges(ctx);
    const cloture = entiteId
      ? await ctx.db.query("cloturesPaie").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).unique()
      : await ctx.db.query("cloturesPaie").withIndex("by_periode", (q) => q.eq("periode", periode)).unique();
    const saisies = entiteId
      ? await ctx.db.query("saisiesMensuelles").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
      : await ctx.db.query("saisiesMensuelles").withIndex("by_periode", (q) => q.eq("periode", periode)).collect();
    // Un pluri-employé a UNE saisie PAR SOCIÉTÉ (lot R2 bis) : on les groupe, là où une Map par
    // employé n'en aurait gardé qu'une au hasard et aurait faussé l'état « à recaler ».
    const saisiesDe = new Map<string, typeof saisies>();
    for (const s of saisies) {
      const k = String(s.employeId);
      saisiesDe.set(k, [...(saisiesDe.get(k) ?? []), s]);
    }
    const employes = (
      entiteId
        ? await ctx.db.query("employes").withIndex("by_entite_matricule", (q) => q.eq("entiteId", entiteId)).collect()
        : await ctx.db.query("employes").collect()
    ).filter((e) => e.actif);

    // La vue mensuelle doit compter dans la MÊME unité que la paie, sinon l'écran contredirait
    // le bulletin qu'il annonce.
    const feriesDuMois = await ctx.db
      .query("joursFeries")
      .withIndex("by_annee", (q) => q.eq("annee", +periode.slice(0, 4)))
      .collect();
    const feriesMois = feriesPourPeriode(feriesDuMois, periode);
    // Le décompte affiché d'un congé payé exclut dimanches et fériés de TOUTES les années qu'il
    // touche, pas seulement de celle du mois affiché.
    const feriesAffichage = new Map<string, Set<string>>();
    const feriesDuConge = async (ev: { dateDebut: string; dateFin: string }) => {
      const k = `${ev.dateDebut.slice(0, 4)}-${ev.dateFin.slice(0, 4)}`;
      if (!feriesAffichage.has(k)) feriesAffichage.set(k, await feriesEntre(ctx, ev.dateDebut, ev.dateFin));
      return feriesAffichage.get(k)!;
    };

    const lignes = [];
    for (const e of employes) {
      const evs = await ctx.db.query("absences").withIndex("by_employe", (q) => q.eq("employeId", e._id)).collect();
      const r = resumeMois({ employe: e, evenements: evs, periode, congesParMois, feries: feriesMois });
      const ss = saisiesDe.get(String(e._id)) ?? [];
      const s = ss[0];
      lignes.push({
        employeId: e._id, nom: e.nom, societe: e.societe, fonction: e.fonction, dateDebut: e.dateDebut, ...r,
        evenements: await Promise.all(evs.filter((ev) => joursDansMois(ev, periode) > 0).sort((a, b) => a.dateDebut.localeCompare(b.dateDebut))
          .map(async (ev) => ({ ...ev, decompte: decompteAbsence(ev, await feriesDuConge(ev)) }))),
        paie: s ? { joursTravailles: s.joursTravailles, absencesJours: s.absencesJours } : null,
        // Jours travaillés et absences sont des faits de la PERSONNE : toutes ses sociétés doivent
        // porter le même décompte, sinon le planning n'est pas répercuté partout.
        // Sans saisie, la paie utilise les défauts (joursBase, 0 absence) : synchronisée si le planning y correspond.
        paieSynchronisee: ss.length
          ? ss.every((x) => x.joursTravailles === r.joursTravailles && x.absencesJours === r.absencesNonPayees)
          : r.joursTravailles === r.joursBase && r.absencesNonPayees === 0,
      });
    }
    return { periode, congesParMois, cloture: !!cloture, lignes };
  },
});

// Répercute le planning d'un employé sur sa saisie de paie pour les mois donnés (mois clôturés ignorés).
async function appliquerAuxSaisies(ctx: MutationCtx, employeId: Id<"employes">, periodes: string[]) {
  const e = await ctx.db.get(employeId);
  if (!e) return [];
  const congesParMois = await tauxConges(ctx);
  const evs = await ctx.db.query("absences").withIndex("by_employe", (q) => q.eq("employeId", employeId)).collect();
  const faites: string[] = [];
  // Lot R4 : les congés payés se comptent en jours OUVRABLES, donc il faut le calendrier des
  // fériés. Chargé PAR ANNÉE et mis en cache local — une même mutation peut toucher plusieurs
  // mois, parfois à cheval sur deux années.
  const feriesParAnnee = new Map<number, { date: string; chome: boolean }[]>();
  const feriesDe = async (periode: string) => {
    const annee = +periode.slice(0, 4);
    if (!feriesParAnnee.has(annee))
      feriesParAnnee.set(annee, await ctx.db.query("joursFeries").withIndex("by_annee", (q) => q.eq("annee", annee)).collect());
    return feriesPourPeriode(feriesParAnnee.get(annee)!, periode);
  };
  // Un congé est un fait de la PERSONNE, pas de l'employeur : il se répercute sur la saisie de
  // CHAQUE société qui la rémunère (lot R2 bis). Chacune en tirera son propre bulletin proratisé.
  const lignesRattachement = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", employeId)).collect();
  const societes: Societe[] = rattachementsEffectifs(e, lignesRattachement).map((x) => x.societe);

  for (const periode of periodes) {
    const clos = e.entiteId
      ? await ctx.db.query("cloturesPaie").withIndex("by_entite_periode", (q) => q.eq("entiteId", e.entiteId).eq("periode", periode)).unique()
      : await ctx.db.query("cloturesPaie").withIndex("by_periode", (q) => q.eq("periode", periode)).unique();
    if (clos) continue;
    const r = resumeMois({ employe: e, evenements: evs, periode, congesParMois, feries: await feriesDe(periode) });
    const toutes = await ctx.db.query("saisiesMensuelles")
      .withIndex("by_employe_periode", (q) => q.eq("employeId", employeId).eq("periode", periode)).collect();
    for (const societe of societes) {
      // Une ligne sans société appartient à la société porteuse de la fiche : elle est ici la
      // première du tableau `societes`, d'où le repli sur `toutes[0]` pour ce seul cas.
      const existant = toutes.find((x) => x.societe === societe)
        ?? (societe === societes[0] ? toutes.find((x) => x.societe === undefined) : undefined);
      if (existant) await ctx.db.patch(existant._id, { joursTravailles: r.joursTravailles, absencesJours: r.absencesNonPayees });
      else await ctx.db.insert("saisiesMensuelles", {
        entiteId: e.entiteId,
        employeId, periode, societe, joursTravailles: r.joursTravailles, absencesJours: r.absencesNonPayees,
        issueDuPlanning: true,
        sanctions: 0, primesVariables: 0, transport: 0, heuresSup: 0, anciennete: 0, mutuellePct: 0, dettesSoins: 0, acompte: 0,
      });
    }
    faites.push(periode);
  }
  return faites;
}

/** Fériés chômés de toutes les années touchées par une période — vide si aucun calendrier. */
async function feriesEntre(ctx: QueryCtx, debut: string, fin: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (let a = +debut.slice(0, 4); a <= +fin.slice(0, 4); a++) {
    const lignes = await ctx.db.query("joursFeries").withIndex("by_annee", (q) => q.eq("annee", a)).collect();
    for (const d of indexFeries(lignes)) out.add(d);
  }
  return out;
}

/**
 * Champs du décompte ouvrable à poser sur une absence (11/12/2026). Un congé payé saisi depuis
 * l'écran des absences porte désormais ses jours ouvrables et sa date de retour, comme celui
 * posé depuis la frise : les deux entrées donnent le même chiffre. Toute autre absence les perd.
 */
async function champsDecompte(ctx: QueryCtx, ev: { type: string; dateDebut: string; dateFin: string }) {
  const decompte = decompteAbsence(ev, await feriesEntre(ctx, ev.dateDebut, ev.dateFin));
  const champs = decompte.enOuvrables
    ? { joursOuvrables: decompte.jours, dateRetour: decompte.dateRetour }
    : { joursOuvrables: undefined, dateRetour: undefined };
  return { decompte, champs };
}

export const ajouterAbsence = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    employeId: v.id("employes"), type: TYPE, dateDebut: v.string(), dateFin: v.string(),
    paye: v.optional(v.boolean()), motif: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    await requireDroit(ctx, "/paie/planning", "faire");
    await requireEntiteSiFournie(ctx, a.entiteId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.dateDebut) || !/^\d{4}-\d{2}-\d{2}$/.test(a.dateFin)) throw new ConvexError("Dates au format AAAA-MM-JJ.");
    if (a.dateFin < a.dateDebut) throw new ConvexError("La date de fin précède la date de début.");
    const emp = await ctx.db.get(a.employeId);
    if (!emp) throw new ConvexError("Employé introuvable.");
    await verifierAppartenanceEntite(ctx, emp.entiteId, a.entiteId);
    const jours = joursCalendaires(a.dateDebut, a.dateFin);
    const paye = a.paye ?? PAYE_PAR_DEFAUT[a.type as TypeAbsence];
    const entiteId = a.entiteId ?? emp.entiteId;
    const { decompte, champs } = await champsDecompte(ctx, a);
    const id = await ctx.db.insert("absences", { entiteId, employeId: a.employeId, type: a.type, dateDebut: a.dateDebut, dateFin: a.dateFin, jours, paye, motif: a.motif, ...champs });
    const periodes = await appliquerAuxSaisies(ctx, a.employeId, periodesTouchees(a));
    return { id, jours, decompte, periodes };
  },
});

// Modification d'une absence : mêmes contrôles qu'à l'ajout ; la paie est recalée
// pour les mois touchés AVANT et APRÈS (une absence déplacée d'un mois à l'autre).
export const modifierAbsence = mutation({
  args: {
    absenceId: v.id("absences"), type: v.optional(TYPE), dateDebut: v.optional(v.string()), dateFin: v.optional(v.string()),
    paye: v.optional(v.boolean()), motif: v.optional(v.string()),
  },
  handler: async (ctx, { absenceId, ...patch }) => {
    await requireDroit(ctx, "/paie/planning", "faire");
    const ev = await ctx.db.get(absenceId);
    if (!ev) throw new ConvexError("Absence introuvable.");
    await verifierAppartenanceEntite(ctx, ev.entiteId);
    const dateDebut = patch.dateDebut ?? ev.dateDebut, dateFin = patch.dateFin ?? ev.dateFin;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateDebut) || !/^\d{4}-\d{2}-\d{2}$/.test(dateFin)) throw new ConvexError("Dates au format AAAA-MM-JJ.");
    if (dateFin < dateDebut) throw new ConvexError("La date de fin précède la date de début.");
    const type = patch.type ?? ev.type;
    const { decompte, champs } = await champsDecompte(ctx, { type, dateDebut, dateFin });
    await ctx.db.patch(absenceId, {
      type, dateDebut, dateFin, jours: joursCalendaires(dateDebut, dateFin), ...champs,
      paye: patch.paye ?? (patch.type ? PAYE_PAR_DEFAUT[type as TypeAbsence] : ev.paye),
      motif: patch.motif === undefined ? ev.motif : patch.motif || undefined,
    });
    const periodes = [...new Set([...periodesTouchees(ev), ...periodesTouchees({ dateDebut, dateFin })])];
    return { decompte, periodes: await appliquerAuxSaisies(ctx, ev.employeId, periodes) };
  },
});

export const supprimerAbsence = mutation({
  args: { absenceId: v.id("absences") },
  handler: async (ctx, { absenceId }) => {
    await requireDroit(ctx, "/paie/planning", "faire");
    const ev = await ctx.db.get(absenceId);
    if (!ev) return { periodes: [] as string[] };
    await verifierAppartenanceEntite(ctx, ev.entiteId);
    await ctx.db.delete(absenceId);
    const periodes = await appliquerAuxSaisies(ctx, ev.employeId, periodesTouchees(ev));
    return { periodes };
  },
});

// Recale la saisie de paie de tous les employés sur le planning pour un mois.
export const synchroniserPaie = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/paie/planning", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    const employes = (
      entiteId
        ? await ctx.db.query("employes").withIndex("by_entite_matricule", (q) => q.eq("entiteId", entiteId)).collect()
        : await ctx.db.query("employes").collect()
    ).filter((e) => e.actif);
    let n = 0;
    for (const e of employes) { n += (await appliquerAuxSaisies(ctx, e._id, [periode])).length; }
    return { employes: n, periode };
  },
});

// =====================================================================================
// Planning ANNUEL (lot R1) — la vue qui reprend le classeur de la RH.
//
// Ne touche ni à la vue mensuelle ni à `appliquerAuxSaisies` : la paie continue d'être
// alimentée en jours CALENDAIRES par `lib/absences.ts` jusqu'à la bascule du lot R4.
// Ici le décompte est en jours OUVRABLES (`lib/congesOuvrables`) — les deux cohabitent.
// =====================================================================================

export const vueAnnuelle = query({
  args: { entiteId: v.optional(v.id("entites")), annee: v.number(), seuilChevauchement: v.optional(v.number()) },
  handler: async (ctx, { entiteId, annee, seuilChevauchement }) => {
    await requireDroit(ctx, "/paie/planning");
    await requireEntiteSiFournie(ctx, entiteId);
    const seuil = seuilChevauchement ?? 2;
    const congesParMois = await tauxConges(ctx);

    const feriesLignes = await ctx.db
      .query("joursFeries")
      .withIndex("by_annee", (q) => q.eq("annee", annee))
      .collect();
    const feries = indexFeries(feriesLignes.map((f) => ({ date: f.date, chome: f.chome })));

    const services = entiteId
      ? await ctx.db.query("services").withIndex("by_entite_ordre", (q) => q.eq("entiteId", entiteId)).collect()
      : await ctx.db.query("services").collect();
    services.sort((a, b) => a.ordre - b.ordre);
    const serviceDe = new Map(services.map((s) => [String(s._id), s]));

    const employes = (
      entiteId
        ? await ctx.db.query("employes").withIndex("by_entite_matricule", (q) => q.eq("entiteId", entiteId)).collect()
        : await ctx.db.query("employes").collect()
    ).filter((e) => e.actif);
    const nomEmploye = new Map(employes.map((e) => [String(e._id), e.nom]));
    const aujourdHui = new Date().toISOString().slice(0, 10);

    const lignes = [];
    const poses: CongePose[] = [];

    for (const e of employes) {
      const toutes = await ctx.db
        .query("absences")
        .withIndex("by_employe", (q) => q.eq("employeId", e._id))
        .collect();
      const conges = toutes.filter((a) => a.type === "conge_paye");
      const anneeDe = (a: { anneeReference?: number; dateDebut: string }) =>
        a.anneeReference ?? +a.dateDebut.slice(0, 4);

      // Congés de l'année, et rappel de l'année précédente : les deux colonnes de son classeur.
      const delAnnee = conges
        .filter((a) => anneeDe(a) === annee)
        .sort((x, y) => x.dateDebut.localeCompare(y.dateDebut));
      const rappel = conges
        .filter((a) => anneeDe(a) === annee - 1)
        .sort((x, y) => y.dateDebut.localeCompare(x.dateDebut))[0];

      const service = e.serviceId ? serviceDe.get(String(e.serviceId)) : undefined;
      const principal = delAnnee[0];

      // Droit à congé : calculé, puis surchargé si la RH l'a forcé (décision E5 du 20/10/2026).
      const droit = droitConge({
        // Plafonné à 12 : sans cela le droit valait 1,5 j × (mois depuis l'embauche).
        moisDeService: moisDeServiceSurAnnee(e.dateDebut, annee),
        dateDepart: principal?.dateDebut ?? `${annee}-01-01`,
        dateEmbauche: e.dateDebut,
        sexe: e.sexe,
        enfants: e.enfants,
        regles: { joursParMois: congesParMois },
      });
      const suppCalcule = droit.majAnciennete + droit.majEnfants;
      const suppManuel = principal?.congeSuppManuel;
      const congeSupp = suppManuel ?? suppCalcule;
      const principalArrondi = Math.ceil(droit.principal);

      const evenements = delAnnee.map((a) => {
        const jOuvrables = a.joursOuvrables ?? compterOuvrables(a.dateDebut, a.dateFin, feries);
        return {
          id: String(a._id),
          dateDebut: a.dateDebut,
          dateFin: a.dateFin,
          joursOuvrables: jOuvrables,
          dateRetour: a.dateRetour ?? dateRetour(a.dateDebut, jOuvrables, feries),
          observation:
            (a.observation as Observation | undefined) ??
            observationDeduite({ depart: a.dateDebut, dernierJour: a.dateFin }, aujourdHui),
          commentaire: a.commentaire ?? null,
          remplacant: a.remplacantId
            ? nomEmploye.get(String(a.remplacantId)) ?? "—"
            : a.remplacantTexte ?? null,
          anomalies: controlerLigne(
            { depart: a.dateDebut, totalConge: jOuvrables, retourSaisi: a.dateRetour },
            feries,
          ),
          segment: segmentFrise(
            {
              id: String(a._id),
              employeId: String(e._id),
              employeNom: e.nom,
              serviceId: e.serviceId ? String(e.serviceId) : undefined,
              serviceNom: service?.nom,
              depart: a.dateDebut,
              dernierJour: a.dateFin,
            },
            annee,
            feries,
          ),
        };
      });

      for (const a of delAnnee)
        poses.push({
          id: String(a._id),
          employeId: String(e._id),
          employeNom: e.nom,
          serviceId: e.serviceId ? String(e.serviceId) : undefined,
          serviceNom: service?.nom,
          depart: a.dateDebut,
          dernierJour: a.dateFin,
        });

      const joursPris = evenements.reduce(
        (t, ev) => t + (OBSERVATION_CONSOMME[ev.observation] ? ev.joursOuvrables : 0),
        0,
      );
      const totalConge = principalArrondi + congeSupp;

      // Allocation de congé au 1/16 (lot R4), pour le PREMIER départ de l'année : c'est celui
      // qui porte l'allocation, les suivants relevant d'une autre période de référence.
      //
      // `compteAllocation` (pas `OBSERVATION_CONSOMME`, qui sert au quota de jours déjà
      // consommés) : un congé posé pour le futur n'a encore rien consommé, mais porte bien son
      // allocation — seuls un congé annulé ou reporté n'en portent aucune pour cette année.
      //
      // L'assiette est `salaire de base + ancienneté` (A-VERIFIER A3). L'ancienneté n'est pas
      // connue ici — elle vit dans la saisie mensuelle, qui dépend de la société — donc seule la
      // part « salaire de base » est servie, et l'écran l'annonce comme une ESTIMATION. Le
      // montant qui fait foi est celui du bulletin.
      const premierDepart = evenements
        .filter((ev) => compteAllocation(ev.observation))
        .sort((a, b) => a.dateDebut.localeCompare(b.dateDebut))[0];
      const alloc = premierDepart
        ? allocationConge({
            assiette: salaireDeBase(e),
            dateDepart: premierDepart.dateDebut,
            dateRetourPrecedent: rappel ? jourSuivant(rappel.dateFin) : undefined,
            dateEmbauche: e.dateDebut,
          })
        : null;

      lignes.push({
        employeId: e._id,
        nom: e.nom,
        matricule: e.matricule,
        societe: e.societe,
        serviceId: e.serviceId ?? null,
        serviceNom: service?.nom ?? null,
        couleur: service?.couleur ?? COULEUR_NEUTRE,
        dateEmbauche: e.dateDebut ?? null,
        sexe: e.sexe ?? null,
        enfantsRetenus: droit.enfantsRetenus,
        anneesAnciennete: droit.anneesAnciennete,
        congePrincipal: principalArrondi,
        congeSupplementaire: congeSupp,
        congeSuppCalcule: suppCalcule,
        congeSuppForce: suppManuel !== undefined,
        congeSuppMotif: principal?.congeSuppMotif ?? null,
        totalConge,
        joursPris,
        soldeConge: totalConge - joursPris,
        droitOuvert: droit.droitOuvert,
        moisPourJouissance: droit.moisPourJouissance,
        detailDroit: droit.detail,
        allocation: alloc
          ? {
              n: alloc.n,
              nBrut: alloc.nBrut,
              plafonne: alloc.plafonne,
              droitJours: alloc.droitJours,
              assiette: alloc.assiette,
              montant: alloc.montant,
              tauxJournalier: alloc.tauxJournalier,
              /** L'ancienneté manque à l'assiette : le bulletin fait foi. */
              estimation: true,
              detail: alloc.detail,
            }
          : null,
        rappelAnneePrecedente: rappel ? { debut: rappel.dateDebut, fin: rappel.dateFin } : null,
        evenements,
      });
    }

    lignes.sort(
      (a, b) =>
        (a.serviceNom ?? "zzz").localeCompare(b.serviceNom ?? "zzz") || a.nom.localeCompare(b.nom),
    );

    return {
      annee,
      seuil,
      services,
      lignes,
      graduations: graduationsMois(annee),
      joursAnnee: joursDeLAnnee(annee),
      chevauchements: detecterChevauchements(poses, seuil),
      doublons: doublonsEmploye(poses).map(([x, y]) => ({
        employeNom: x.employeNom,
        premier: { debut: x.depart, fin: x.dernierJour },
        second: { debut: y.depart, fin: y.dernierJour },
      })),
      feriesChomes: feriesLignes.filter((f) => f.chome).length,
      // Sans calendrier de fériés, tout le décompte est faux : l'écran doit le dire fort.
      calendrierAbsent: feriesLignes.length === 0,
    };
  },
});

/**
 * Pose ou met à jour un congé annuel. La date de fin et la date de retour sont **calculées** :
 * la RH saisit la date de départ et le nombre de jours ouvrables, et ne retape plus jamais la
 * date de retour de tête. Recale la saisie de paie des mois touchés, mois clôturés exclus.
 */
export const enregistrerCongeAnnuel = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    absenceId: v.optional(v.id("absences")),
    employeId: v.id("employes"),
    anneeReference: v.number(),
    dateDebut: v.string(),
    joursOuvrables: v.number(),
    observation: v.optional(v.string()),
    commentaire: v.optional(v.string()),
    remplacantId: v.optional(v.id("employes")),
    remplacantTexte: v.optional(v.string()),
    congeSuppManuel: v.optional(v.number()),
    congeSuppMotif: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    await requireDroit(ctx, "/paie/planning", "faire");
    const emp = await ctx.db.get(a.employeId);
    if (!emp) throw new ConvexError("Employé introuvable.");
    await verifierAppartenanceEntite(ctx, emp.entiteId, a.entiteId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.dateDebut)) throw new ConvexError("Date de départ au format AAAA-MM-JJ.");
    if (!Number.isInteger(a.joursOuvrables) || a.joursOuvrables <= 0 || a.joursOuvrables > 120)
      throw new ConvexError("Le nombre de jours de congé doit être un entier compris entre 1 et 120.");
    if (a.congeSuppManuel !== undefined && !a.congeSuppMotif?.trim())
      throw new ConvexError("Une surcharge du congé supplémentaire exige un motif (décision du 20/10/2026).");
    if (a.remplacantId && a.remplacantId === a.employeId)
      throw new ConvexError("Un employé ne peut pas être son propre remplaçant.");
    if (a.observation && !(a.observation in LIBELLE_OBSERVATION))
      throw new ConvexError(`Observation inconnue : ${a.observation}`);

    const feriesLignes = await ctx.db
      .query("joursFeries")
      .withIndex("by_annee", (q) => q.eq("annee", +a.dateDebut.slice(0, 4)))
      .collect();
    if (!feriesLignes.length)
      throw new ConvexError(
        `Aucun jour férié enregistré pour ${a.dateDebut.slice(0, 4)} : initialisez le calendrier avant de poser un congé.`,
      );
    const feries = indexFeries(feriesLignes.map((f) => ({ date: f.date, chome: f.chome })));

    const dateFin = dernierJourConge(a.dateDebut, a.joursOuvrables, feries);
    const retour = dateRetour(a.dateDebut, a.joursOuvrables, feries);

    const commun = {
      entiteId: a.entiteId ?? emp.entiteId,
      employeId: a.employeId,
      type: "conge_paye" as const,
      dateDebut: a.dateDebut,
      dateFin,
      // `jours` reste le décompte CALENDAIRE : c'est encore lui qui alimente la paie (lot R4).
      jours: joursCalendaires(a.dateDebut, dateFin),
      paye: true,
      anneeReference: a.anneeReference,
      joursOuvrables: a.joursOuvrables,
      dateRetour: retour,
      observation: a.observation,
      commentaire: a.commentaire?.trim() || undefined,
      remplacantId: a.remplacantId,
      remplacantTexte: a.remplacantId ? undefined : a.remplacantTexte?.trim() || undefined,
      congeSuppManuel: a.congeSuppManuel,
      congeSuppMotif: a.congeSuppManuel !== undefined ? a.congeSuppMotif?.trim() : undefined,
    };

    let periodesAvant: string[] = [];
    if (a.absenceId) {
      const ev = await ctx.db.get(a.absenceId);
      if (!ev) throw new ConvexError("Congé introuvable.");
      await verifierAppartenanceEntite(ctx, ev.entiteId, a.entiteId ?? emp.entiteId);
      periodesAvant = periodesTouchees(ev);
      await ctx.db.patch(a.absenceId, commun);
    } else {
      await ctx.db.insert("absences", commun);
    }

    const periodes = [
      ...new Set([...periodesAvant, ...periodesTouchees({ dateDebut: a.dateDebut, dateFin })]),
    ];
    return { dateFin, dateRetour: retour, periodes: await appliquerAuxSaisies(ctx, a.employeId, periodes) };
  },
});

// =====================================================================================
// Absences légales (lot R5) — catalogue, contrôles et rémunération.
// Les contrôles AVERTISSENT sans bloquer : la RH est la professionnelle, et plusieurs plafonds
// légaux sont prorogeables ou imputables sur le congé annuel à la demande du salarié. L'outil
// signale, il ne décide pas. Même principe que la fenêtre des comptes rendus.
// =====================================================================================

/** Le catalogue légal, pour l'écran : libellés, textes fondateurs, qui paie, plafonds. */
export const catalogueAbsences = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/paie/planning");
    return {
      types: TYPES_ABSENCE,
      evenementsFamiliaux: EVENEMENTS_FAMILIAUX,
      plafondEvenementsFamiliaux: PLAFOND_EVENEMENTS_FAMILIAUX_AN,
    };
  },
});

/**
 * Contrôle légal d'une absence envisagée, avant saisie : plafonds et justificatif.
 * Le cumul annuel est calculé pour le même employé, le même type et la même année.
 */
export const controlerAvantSaisie = query({
  args: {
    entiteId: v.optional(v.id("entites")),
    employeId: v.id("employes"),
    type: TYPE,
    dateDebut: v.string(),
    jours: v.number(),
    justificatifFourni: v.optional(v.boolean()),
    absenceIdExclue: v.optional(v.id("absences")),
  },
  handler: async (ctx, a) => {
    await requireDroit(ctx, "/paie/planning");
    const emp = await ctx.db.get(a.employeId);
    await verifierAppartenanceEntite(ctx, emp?.entiteId, a.entiteId);
    const annee = a.dateDebut.slice(0, 4);
    const toutes = await ctx.db
      .query("absences")
      .withIndex("by_employe", (q) => q.eq("employeId", a.employeId))
      .collect();
    const cumulAnneeJours = toutes
      .filter((x) => x.type === a.type && x.dateDebut.slice(0, 4) === annee && x._id !== a.absenceIdExclue)
      .reduce((t, x) => t + x.jours, 0);

    return {
      cumulAnneeJours,
      avertissements: controlerAbsence({
        cle: a.type,
        jours: a.jours,
        cumulAnneeJours,
        justificatifFourni: a.justificatifFourni,
      }),
    };
  },
});

/**
 * Service effectif d'un employé sur une année (art. 89 al. 3) : ce qui ouvre réellement
 * droit à congé. La maladie compte dans la limite de 6 mois, l'accident du travail sans
 * limite, l'absence injustifiée et le sans-solde pas du tout.
 */
export const serviceEffectif = query({
  args: { entiteId: v.optional(v.id("entites")), employeId: v.id("employes"), annee: v.number() },
  handler: async (ctx, { entiteId, employeId, annee }) => {
    await requireDroit(ctx, "/paie/planning");
    await requireEntiteSiFournie(ctx, entiteId);
    const emp = await ctx.db.get(employeId);
    await verifierAppartenanceEntite(ctx, emp?.entiteId, entiteId);
    const toutes = await ctx.db
      .query("absences")
      .withIndex("by_employe", (q) => q.eq("employeId", employeId))
      .collect();
    const delAnnee = toutes.filter((x) => +x.dateDebut.slice(0, 4) === annee);
    // Jours calendaires de l'année moins les absences : approximation volontaire, le détail
    // par jour ouvrable relève du lot R4 (liaison planning → paie).
    const joursAnnee = new Date(Date.UTC(annee, 11, 31)).getUTCDate() === 31 ? 365 : 365;
    const absents = delAnnee.reduce((t, x) => t + x.jours, 0);
    const r = joursServiceEffectif(
      delAnnee.map((x) => ({ cle: x.type, jours: x.jours })),
      Math.max(0, joursAnnee - absents),
    );
    return { annee, ...r, joursAbsence: absents };
  },
});

/**
 * Rémunération d'une absence : part employeur, part CNPS et retenue.
 * Le diviseur journalier n'est imposé par aucun texte (voir A-VERIFIER) : il vient des réglages.
 */
export const remuneration = query({
  args: { entiteId: v.optional(v.id("entites")), employeId: v.id("employes"), type: TYPE, jours: v.number(), rangMois: v.optional(v.number()) },
  handler: async (ctx, a) => {
    await requireDroit(ctx, "/paie/planning");
    const e = await ctx.db.get(a.employeId);
    if (!e) throw new ConvexError("Employé introuvable.");
    await verifierAppartenanceEntite(ctx, e.entiteId, a.entiteId);
    return remunererAbsence(a.type, a.jours, salaireDeBase(e), {
      diviseurJournalier: e.joursBase ?? 30,
      rangMois: a.rangMois,
    });
  },
});

/**
 * Reprise du 11/12/2026 — idempotente. Les congés payés saisis depuis l'écran des absences avant
 * ce jour n'ont pas de décompte ouvrable enregistré : on le pose. Seuls `joursOuvrables` et
 * `dateRetour` sont écrits ; aucune saisie de paie n'est recalculée (la paie le faisait déjà).
 */
export const completerDecompteConges = internalMutation({
  args: { appliquer: v.optional(v.boolean()) },
  handler: async (ctx, { appliquer }) => {
    const conges = (await ctx.db.query("absences").collect())
      .filter((a) => a.type === "conge_paye" && a.joursOuvrables === undefined);
    const faits = [];
    for (const a of conges) {
      const { decompte, champs } = await champsDecompte(ctx, a);
      if (appliquer) await ctx.db.patch(a._id, champs);
      faits.push({ id: a._id, du: a.dateDebut, au: a.dateFin, calendaires: a.jours, ouvrables: decompte.jours, retour: decompte.dateRetour });
    }
    return { applique: !!appliquer, conges: faits };
  },
});

/**
 * Reprise du 11/12/2026 — idempotente, simulation par défaut. Marque `issueDuPlanning` les saisies
 * qu'a créées le planning et que la RH n'a jamais enregistrées, pour que le report des primes s'y
 * applique. Reconnues à leur forme : l'enregistrement par la RH pose TOUJOURS `primeAssiduite`,
 * `indemniteLogement` et `absences` (payroll.saisirMois) ; le planning jamais, et il met
 * tous les montants à 0. Bornée aux périodes du report (décembre 2026 et après) : un mois
 * antérieur n'a jamais reporté, on n'y change rien.
 */
export const marquerSaisiesIssuesDuPlanning = internalMutation({
  args: { appliquer: v.optional(v.boolean()) },
  handler: async (ctx, { appliquer }) => {
    const MONTANTS = ["sanctions", "primesVariables", "transport", "heuresSup", "anciennete", "mutuellePct", "dettesSoins", "acompte"] as const;
    const OPTIONNELS = ["primeAssiduite", "indemniteLogement", "absences", "ancienneteSeparee", "primeSalissure", "primePanier", "primeLait",
      "indemniteRepresentation", "indemniteVehicule", "primeCaisse", "primeRendement", "indemniteOutillage", "gratification"] as const;
    const lignes = (await ctx.db.query("saisiesMensuelles").collect()).filter((s) =>
      s.periode >= "2026-12" && s.issueDuPlanning === undefined
      && MONTANTS.every((c) => s[c] === 0) && OPTIONNELS.every((c) => s[c] === undefined));
    if (appliquer) for (const s of lignes) await ctx.db.patch(s._id, { issueDuPlanning: true });
    const noms = new Map<string, string>();
    for (const s of lignes) if (!noms.has(String(s.employeId))) noms.set(String(s.employeId), (await ctx.db.get(s.employeId))?.nom ?? "?");
    return { applique: !!appliquer, saisies: lignes.map((s) => ({ employe: noms.get(String(s.employeId)), periode: s.periode, societe: s.societe ?? null, joursTravailles: s.joursTravailles })) };
  },
});

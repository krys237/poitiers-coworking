// Moteur de rappels automatiques (lot S5) :
//   1. Famille « calendrier » : comptes rendus, journée financière, clôture de paie.
//   2. Famille « délai dépassé » : relance palier 1 + escalade hiérarchique palier 2 (niveau ≥ 7).
//   3. Verrous & délais : verrou grand livre et délai de correction caisse.
//
// Toutes les fonctions sont des `internalMutation` appelables à la main pour la recette
// (`npx convex run rappels:comptesRendus '{}'`). Toute émission passe par `siPasDejaEmis`.

import { internalMutation, type MutationCtx } from "./_generated/server";
import { type Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { dateDouala, estJourOuvrable } from "./lib/fenetre";
import {
  bornerDossiers,
  cleRappel,
  destinatairesEscalade,
  evaluerPalierDossier,
  evaluerRappelCloturePaie,
  rappelsCrAEmettre,
} from "./lib/rappels";
import { notifier } from "./notifications";
import { lireReglages } from "./parametres";
import { droitsEffectifs, type Droits, type Role } from "./rbac";
import {
  atteintEntite,
  droitsDansEntite as droitsDansEntitePerimetre,
  type AccesEntite,
  type EntiteBrute,
} from "./lib/perimetre";
import { droitsDansEntite as droitsDansEntiteModules, moduleOuvertSurEntite } from "./lib/modulesEntite";
import { estGrandLivreConfigure } from "./lib/scopeEntite";

/** Pose la clé dans `rappelsEmis` et renvoie `true` uniquement la première fois (idempotence). */
async function siPasDejaEmis(
  ctx: MutationCtx,
  cle: string,
  destinataireId?: Id<"users">,
  entiteId?: Id<"entites">,
): Promise<boolean> {
  const existant = await ctx.db
    .query("rappelsEmis")
    .withIndex("by_cle", (q) => q.eq("cle", cle))
    .first();
  if (existant) return false;
  await ctx.db.insert("rappelsEmis", {
    entiteId,
    cle,
    destinataireId,
    emisLe: new Date().toISOString(),
  });
  return true;
}

/**
 * 3.1 Compte rendu non déposé : à l'ouverture du créneau et 30 min avant fermeture (Douala) — le
 * créneau DE CHAQUE MEMBRE depuis le 09/12/2026 (règles par membre, poste, service ou rôle, voir
 * `lib/rappels.rappelsCrAEmettre`). Le cron passe toutes les 30 min : chaque membre est rappelé au
 * passage qui correspond à SA fenêtre.
 */
export const comptesRendus = internalMutation({
  args: { forcerPassage: v.optional(v.union(v.literal("ouverture"), v.literal("fermeture"))) },
  handler: async (ctx, a) => {
    const now = new Date();
    const reglages = await lireReglages(ctx);
    const reglage = {
      defaut: { ouverture: reglages.crHeureOuverture, fermeture: reglages.crHeureFermeture, samedi: reglages.crSamedi },
      regles: reglages.crFenetresParPoste,
    };
    const jour = dateDouala(now);

    // Lectures uniques : jamais `vueSuperviseur` ni requête dans une boucle. Les fiches employés ne
    // servent qu'au service d'un membre qui n'en porte pas lui-même (`services.serviceDuMembre`).
    const [duJour, utilisateurs, fiches, entites] = await Promise.all([
      ctx.db.query("comptesRendus").withIndex("by_date", (q) => q.eq("date", jour)).collect(),
      ctx.db.query("users").collect(),
      ctx.db.query("employes").collect(),
      ctx.db.query("entites").collect(),
    ]);
    const entiteParId = new Map(entites.map((e) => [String(e._id), e]));
    const crOuvertParEntite = new Map(
      entites.map((e) => [String(e._id), e.actif && moduleOuvertSurEntite(e.modulesActifs, "/comptes-rendus")]),
    );
    const utilisateursEligibles = utilisateurs.filter((u) => {
      if (!u.entitePrincipaleId) return true;
      return crOuvertParEntite.get(String(u.entitePrincipaleId)) ?? false;
    });
    const utilisateurParId = new Map(utilisateursEligibles.map((u) => [String(u._id), u]));
    const dejaDeposes = new Set(duJour.map((c) => String(c.auteurId)));
    const serviceDeFiche = new Map(fiches.map((f) => [String(f._id), f.serviceId ? String(f.serviceId) : null]));

    const aEmettre = rappelsCrAEmettre(
      now,
      utilisateursEligibles.map((u) => ({
        id: String(u._id),
        role: u.role as Role,
        actif: u.isActive,
        enAttente: Boolean(u.enAttente),
        poste: u.poste ?? null,
        membreId: String(u._id),
        serviceId: u.serviceId ? String(u.serviceId) : (u.employeId ? serviceDeFiche.get(String(u.employeId)) ?? null : null),
      })),
      dejaDeposes,
      reglage,
      a.forcerPassage,
    );

    let rappeles = 0;
    for (const { id, passage, fermeture } of aEmettre) {
      const membreId = id as Id<"users">;
      const user = utilisateurParId.get(id);
      const entiteId = user?.entitePrincipaleId && entiteParId.has(String(user.entitePrincipaleId))
        ? user.entitePrincipaleId
        : undefined;
      const cle = cleRappel("cr", jour, passage, id);
      if (!(await siPasDejaEmis(ctx, cle, membreId, entiteId))) continue;
      await notifier(ctx, {
        entiteId,
        type: "rappel_compte_rendu",
        proprietaireId: membreId,
        dateJour: jour,
        objet: { table: "comptesRendus", id: `${jour}_${id}` },
        lien: "/comptes-rendus",
        rendu: { libelle: jour, extrait: `${String(fermeture).padStart(2, "0")}h00` },
      });
      rappeles++;
    }
    return { jour, aEmettre: aEmettre.length, rappeles };
  },
});

/** 3.2 Journée financière non saisie — 18 h Douala (17 h UTC), lundi au samedi. */
export const journeeFinanciere = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = new Date();
    if (!estJourOuvrable(now, { ouverture: 0, fermeture: 24, samedi: true })) {
      return { emis: false, raison: "dimanche" };
    }
    const jour = dateDouala(now);
    const entites = (await ctx.db.query("entites").collect()).filter(
      (e) =>
        e.actif &&
        estGrandLivreConfigure(e.modulesActifs, e.code),
    );
    if (!entites.length) {
      const existante = await ctx.db
        .query("journeesFinancieres")
        .withIndex("by_date", (q) => q.eq("date", jour))
        .first();
      if (existante) return { emis: false, raison: "deja_saisie" };
      const cle = cleRappel("financier", jour, "unique");
      if (!(await siPasDejaEmis(ctx, cle))) return { emis: false, raison: "deja_emis" };
      await notifier(ctx, {
        type: "rappel_journee_financiere",
        dateJour: jour,
        objet: { table: "journeesFinancieres", id: jour },
        lien: "/financier",
        rendu: { libelle: jour },
      });
      return { emis: true, jour };
    }

    let nbEmis = 0;
    for (const e of entites) {
      const existante = await ctx.db
        .query("journeesFinancieres")
        .withIndex("by_entite_date", (q) => q.eq("entiteId", e._id).eq("date", jour))
        .first();
      if (existante) continue;
      const cle = cleRappel("financier", `${jour}-${String(e._id)}`, "unique");
      if (!(await siPasDejaEmis(ctx, cle, undefined, e._id))) continue;
      await notifier(ctx, {
        entiteId: e._id,
        type: "rappel_journee_financiere",
        dateJour: jour,
        objet: { table: "journeesFinancieres", id: `${jour}-${String(e._id)}` },
        lien: "/financier",
        rendu: { libelle: jour },
      });
      nbEmis++;
    }
    return { emis: nbEmis > 0, nbEmis, jour };
  },
});

/** 3.3 Mois de paie non clôturé — 3 derniers jours avant `jourPaiement` (déf. 5). */
export const cloturePaie = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = new Date();
    const params = await ctx.db.query("parametresEntreprise").first();
    const jourPaiement = params?.jourPaiement ?? 5;
    const evalPaie = evaluerRappelCloturePaie(now, jourPaiement);
    if (!evalPaie.aRappeler) return { emis: false, raison: "hors_fenetre" };

    const entites = (await ctx.db.query("entites").collect()).filter(
      (e) => e.actif && moduleOuvertSurEntite(e.modulesActifs, "/paie/bulletins"),
    );
    if (!entites.length) {
      const cloture = await ctx.db
        .query("cloturesPaie")
        .withIndex("by_periode", (q) => q.eq("periode", evalPaie.periodePrecedente))
        .first();
      if (cloture) return { emis: false, raison: "deja_cloturee" };
      const cle = cleRappel("paie", evalPaie.periodePrecedente, evalPaie.dateJour);
      if (!(await siPasDejaEmis(ctx, cle))) return { emis: false, raison: "deja_emis" };
      await notifier(ctx, {
        type: "rappel_cloture_paie",
        dateJour: evalPaie.dateJour,
        importanceSurcharge: evalPaie.urgent ? "urgent" : "a_traiter",
        objet: { table: "cloturesPaie", id: evalPaie.periodePrecedente },
        lien: "/paie/bulletins",
        rendu: {
          libelle: evalPaie.periodePrecedente,
          extrait: evalPaie.urgent
            ? `Dernier jour avant le paiement du ${jourPaiement}.`
            : `Paiement prévu le ${jourPaiement} du mois.`,
        },
      });
      return { emis: true, periode: evalPaie.periodePrecedente, urgent: evalPaie.urgent };
    }

    let nbEmis = 0;
    for (const e of entites) {
      const actifs = (
        await ctx.db.query("employes").withIndex("by_entite_matricule", (q) => q.eq("entiteId", e._id)).collect()
      ).filter((emp) => emp.actif);
      if (!actifs.length) continue;

      const cloture = await ctx.db
        .query("cloturesPaie")
        .withIndex("by_entite_periode", (q) => q.eq("entiteId", e._id).eq("periode", evalPaie.periodePrecedente))
        .first();
      if (cloture) continue;

      const cle = cleRappel("paie", `${evalPaie.periodePrecedente}-${String(e._id)}`, evalPaie.dateJour);
      if (!(await siPasDejaEmis(ctx, cle, undefined, e._id))) continue;

      await notifier(ctx, {
        entiteId: e._id,
        type: "rappel_cloture_paie",
        dateJour: evalPaie.dateJour,
        importanceSurcharge: evalPaie.urgent ? "urgent" : "a_traiter",
        objet: { table: "cloturesPaie", id: `${evalPaie.periodePrecedente}-${String(e._id)}` },
        lien: "/paie/bulletins",
        rendu: {
          libelle: evalPaie.periodePrecedente,
          extrait: evalPaie.urgent
            ? `Dernier jour avant le paiement du ${jourPaiement}.`
            : `Paiement prévu le ${jourPaiement} du mois.`,
        },
      });
      nbEmis++;
    }
    return { emis: nbEmis > 0, nbEmis, periode: evalPaie.periodePrecedente, urgent: evalPaie.urgent };
  },
});

/** 4. Dossiers qui dorment : relance palier 1 + escalade palier 2 (niveau ≥ 7). */
export const dossiersEnAttente = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const jour = dateDouala(new Date(nowMs));
    const reglages = await lireReglages(ctx);

    // Lectures uniques des droits (jamais dans la boucle des dossiers).
    const [parametres, utilisateurs, entites, accesRows] = await Promise.all([
      ctx.db.query("parametresEntreprise").first(),
      ctx.db.query("users").collect(),
      ctx.db.query("entites").collect(),
      ctx.db.query("accesEntites").collect(),
    ]);
    const surcharges = parametres?.droitsRoles ?? [];
    const entiteParId = new Map(entites.map((e) => [String(e._id), e]));
    const entitesBrutes: EntiteBrute[] = entites.map((e) => ({
      entiteId: String(e._id),
      nom: e.nom,
      actif: e.actif,
      ordre: e.ordre,
    }));
    const accesParMembre = new Map<string, AccesEntite[]>();
    for (const acc of accesRows) {
      const cle = String(acc.membreId);
      const list = accesParMembre.get(cle) ?? [];
      list.push({
        entiteId: String(acc.entiteId),
        role: acc.role,
        droitsPerso: acc.droitsPerso,
        actif: acc.actif,
      });
      accesParMembre.set(cle, list);
    }

    const membresGlobaux = utilisateurs.map((u) => ({
      id: String(u._id),
      role: u.role as Role,
      actif: u.isActive,
      enAttente: Boolean(u.enAttente),
      droits: droitsEffectifs(u.role as Role, surcharges, u.droitsPerso ?? []),
    }));

    const cacheMembresEntite = new Map<string, typeof membresGlobaux>();
    const membresPourEntite = (entiteId?: Id<"entites">) => {
      if (!entiteId) return membresGlobaux;
      const cle = String(entiteId);
      const deja = cacheMembresEntite.get(cle);
      if (deja) return deja;
      const ent = entiteParId.get(cle);
      if (!ent || !ent.actif) {
        cacheMembresEntite.set(cle, []);
        return [];
      }
      const res: typeof membresGlobaux = [];
      for (const u of utilisateurs) {
        const acces = accesParMembre.get(String(u._id)) ?? [];
        const membrePerim = {
          role: u.role as Role,
          entitePrincipaleId: u.entitePrincipaleId ? String(u.entitePrincipaleId) : undefined,
        };
        if (!atteintEntite(membrePerim, acces, entitesBrutes, cle)) continue;
        const droitsPerim = droitsDansEntitePerimetre(
          membrePerim,
          acces,
          entitesBrutes,
          cle,
          surcharges,
          u.droitsPerso ?? [],
        );
        if (!droitsPerim) continue;
        const droits = droitsDansEntiteModules(droitsPerim, ent.modulesActifs) as Droits;
        res.push({
          id: String(u._id),
          role: u.role as Role,
          actif: u.isActive,
          enAttente: Boolean(u.enAttente),
          droits,
        });
      }
      cacheMembresEntite.set(cle, res);
      return res;
    };

    const detenteurs = (module: string, action: "voir" | "faire", entiteId?: Id<"entites">) =>
      membresPourEntite(entiteId)
        .filter((m) => m.actif && !m.enAttente && Boolean(m.droits[module]?.[action]))
        .map((m) => m.id as Id<"users">);

    let emis = 0;

    async function traiterDossier(d: {
      entiteId?: Id<"entites">;
      table: string;
      id: string;
      reference: string;
      module: string;
      lien: string;
      ageHeures: number;
      seuilPalier1H: number;
      aEscalade: boolean;
      actionPalier1: { module: string; action: "voir" | "faire" };
    }) {
      const cleP1 = cleRappel("dort", `${d.table}-${d.id}`, "palier1");
      const traceP1 = await ctx.db
        .query("rappelsEmis")
        .withIndex("by_cle", (q) => q.eq("cle", cleP1))
        .first();

      const palier = evaluerPalierDossier({
        ageHeures: d.ageHeures,
        seuilPalier1H: d.seuilPalier1H,
        escaladeH: reglages.escaladeH,
        aEscalade: d.aEscalade,
        palier1EmisLeMs: traceP1 ? Date.parse(traceP1.emisLe) : null,
        maintenantMs: nowMs,
      });
      if (!palier) return;

      const membresEnt = membresPourEntite(d.entiteId);
      const cibles =
        palier === 1
          ? detenteurs(d.actionPalier1.module, d.actionPalier1.action, d.entiteId)
          : destinatairesEscalade(membresEnt, d.module).map((id) => id as Id<"users">);
      if (!cibles.length) return;

      const cle = cleRappel("dort", `${d.table}-${d.id}`, `palier${palier}`);
      if (!(await siPasDejaEmis(ctx, cle, undefined, d.entiteId))) return;

      const dureeTxt = `${Math.floor(d.ageHeures)} h`;
      await notifier(ctx, {
        entiteId: d.entiteId,
        type: "rappel_dossier_en_attente",
        destinatairesExplicites: cibles,
        moduleSurcharge: d.module,
        importanceSurcharge: palier === 2 ? "urgent" : "a_traiter",
        dateJour: `${jour}-p${palier}`,
        objet: { table: d.table, id: d.id, reference: d.reference },
        lien: d.lien,
        rendu: { reference: d.reference, extrait: dureeTxt },
      });
      emis++;
    }

    // 1. Bons de commande en attente (> relanceCommandeH)
    const cmdAttente = bornerDossiers(
      await ctx.db.query("commandes").withIndex("by_statut", (q) => q.eq("statut", "en_attente")).take(50),
    );
    for (const c of cmdAttente) {
      await traiterDossier({
        entiteId: c.entiteId,
        table: "commandes",
        id: String(c._id),
        reference: c.reference,
        module: "/commandes",
        lien: `/commandes?ref=${c.reference}`,
        ageHeures: (nowMs - c._creationTime) / 3_600_000,
        seuilPalier1H: reglages.relanceCommandeH,
        aEscalade: true,
        actionPalier1: { module: "/commandes/validation", action: "faire" },
      });
    }

    // 2. Litiges non résolus (> relanceLitigeH)
    const cmdLitige = bornerDossiers(
      await ctx.db.query("commandes").withIndex("by_statut", (q) => q.eq("statut", "en_litige")).take(50),
    );
    for (const c of cmdLitige) {
      const debutMs = c.litige?.dateSignalement ? Date.parse(c.litige.dateSignalement) : c._creationTime;
      await traiterDossier({
        entiteId: c.entiteId,
        table: "commandes",
        id: String(c._id),
        reference: c.reference,
        module: "/commandes",
        lien: `/commandes?ref=${c.reference}`,
        ageHeures: (nowMs - debutMs) / 3_600_000,
        seuilPalier1H: reglages.relanceLitigeH,
        aEscalade: true,
        actionPalier1: { module: "/commandes", action: "faire" },
      });
    }

    // 3. Interventions ouvertes (> relanceInterventionH)
    const intOuvertes = bornerDossiers(
      await ctx.db.query("interventions").withIndex("by_statut", (q) => q.eq("statut", "ouverte")).take(50),
    );
    for (const i of intOuvertes) {
      await traiterDossier({
        entiteId: i.entiteId,
        table: "interventions",
        id: String(i._id),
        reference: i.reference,
        module: "/interventions",
        lien: `/interventions?ref=${i.reference}`,
        ageHeures: (nowMs - i._creationTime) / 3_600_000,
        seuilPalier1H: reglages.relanceInterventionH,
        aEscalade: true,
        actionPalier1: { module: "/interventions", action: "faire" },
      });
    }

    // 4. Interventions en cours priorité haute (> relanceInterventionHauteH)
    const intEnCours = bornerDossiers(
      await ctx.db.query("interventions").withIndex("by_statut", (q) => q.eq("statut", "en_cours")).take(50),
    );
    for (const i of intEnCours) {
      if (i.priorite !== "haute") continue;
      const debutMs = i.valideLe ? Date.parse(i.valideLe) : i._creationTime;
      await traiterDossier({
        entiteId: i.entiteId,
        table: "interventions",
        id: String(i._id),
        reference: i.reference,
        module: "/interventions",
        lien: `/interventions?ref=${i.reference}`,
        ageHeures: (nowMs - debutMs) / 3_600_000,
        seuilPalier1H: reglages.relanceInterventionHauteH,
        aEscalade: true,
        actionPalier1: { module: "/interventions", action: "faire" },
      });
    }

    // 5. Comptes rendus en relecture (> relanceCrH, sans escalade)
    const crRecents = await ctx.db.query("comptesRendus").withIndex("by_date").order("desc").take(150);
    const crRelecture = bornerDossiers(crRecents.filter((c) => c.statut === "en_relecture"));
    for (const cr of crRelecture) {
      const debutMs = Date.parse(cr.soumisA) || cr._creationTime;
      await traiterDossier({
        entiteId: cr.entiteId,
        table: "comptesRendus",
        id: String(cr._id),
        reference: `CR ${cr.date}`,
        module: "/comptes-rendus",
        lien: "/comptes-rendus",
        ageHeures: (nowMs - debutMs) / 3_600_000,
        seuilPalier1H: reglages.relanceCrH,
        aEscalade: false,
        actionPalier1: { module: "/comptes-rendus", action: "faire" },
      });
    }

    return { emis };
  },
});

/** 5.1 Rappel 3 min avant expiration du verrou du grand livre (planifié à `prendreVerrou`). */
export const verrouBientotExpire = internalMutation({
  args: { entiteId: v.optional(v.id("entites")), date: v.string(), membreId: v.id("users"), at: v.string() },
  handler: async (ctx, { entiteId, date, membreId, at }) => {
    const verrou = entiteId
      ? await ctx.db
          .query("verrousFinanciers")
          .withIndex("by_entite_date", (q) => q.eq("entiteId", entiteId).eq("date", date))
          .first()
      : await ctx.db
          .query("verrousFinanciers")
          .withIndex("by_date", (q) => q.eq("date", date))
          .first();
    if (!verrou || String(verrou.parId) !== String(membreId) || verrou.at !== at) return;

    const entiteScope = verrou.entiteId ?? entiteId;
    const cle = cleRappel("verrou", `financier-${date}`, at, String(membreId));
    if (!(await siPasDejaEmis(ctx, cle, membreId, entiteScope))) return;

    await notifier(ctx, {
      entiteId: entiteScope,
      type: "rappel_verrou_financier",
      proprietaireId: membreId,
      objet: { table: "verrousFinanciers", id: String(verrou._id), reference: date },
      lien: "/financier",
      rendu: { libelle: date },
    });
  },
});

/** 5.2 Rappel 10 min avant expiration du délai de correction d'une ligne de caisse. */
export const delaiCaisseBientotExpire = internalMutation({
  args: { ligneId: v.id("statsCaisse"), membreId: v.id("users"), creationTime: v.number() },
  handler: async (ctx, { ligneId, membreId, creationTime }) => {
    const ligne = await ctx.db.get(ligneId);
    if (!ligne || ligne._creationTime !== creationTime) return;

    const cle = cleRappel("verrou", `caisse-${String(ligneId)}`, String(creationTime), String(membreId));
    if (!(await siPasDejaEmis(ctx, cle, membreId, ligne.entiteId))) return;

    await notifier(ctx, {
      entiteId: ligne.entiteId,
      type: "rappel_delai_caisse",
      proprietaireId: membreId,
      objet: { table: "statsCaisse", id: String(ligneId) },
      lien: "/caisse",
      rendu: { libelle: `${ligne.dateDebut} → ${ligne.dateFin}` },
    });
  },
});

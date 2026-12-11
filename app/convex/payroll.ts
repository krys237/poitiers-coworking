import { query, mutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireDroit, requireEntiteSiFournie, requireUnDesDroits, verifierAppartenanceEntite } from "./lib/authz";
import { journaliser } from "./lib/journal";
import { bulletinsPourPeriode } from "./lib/calculBulletins";
import { cleCouple, pourSociete, societePrincipale, SOCIETES } from "./lib/societes";
import { internal } from "./_generated/api";
import { lireReglages } from "./parametres";

// Requête RÉACTIVE : les bulletins du mois (calcul à la volée, ou snapshots si le mois est clôturé).
export const bulletinsDuMois = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireUnDesDroits(ctx, ["/paie/bulletins", "/paie/liste", "/paie/saisie", "/paie/archives", "/paie/courrier"]);
    await requireEntiteSiFournie(ctx, entiteId);
    return await bulletinsPourPeriode(ctx, periode, entiteId);
  },
});

// Même calcul, sur un INTERVALLE de périodes (export Liste des salaires sur plusieurs mois) : un
// résultat par mois, dans l'ordre demandé, chacun mois ouvert ou clôturé selon son propre état.
export const bulletinsIntervalle = query({
  args: { entiteId: v.optional(v.id("entites")), periodes: v.array(v.string()) },
  handler: async (ctx, { entiteId, periodes }) => {
    await requireUnDesDroits(ctx, ["/paie/bulletins", "/paie/liste", "/paie/saisie", "/paie/archives", "/paie/courrier"]);
    await requireEntiteSiFournie(ctx, entiteId);
    const resultats = [];
    for (const periode of periodes) resultats.push({ periode, ...(await bulletinsPourPeriode(ctx, periode, entiteId)) });
    return resultats;
  },
});

// Génère et FIGE les bulletins du mois, puis clôture (verrou), comme le grand livre financier.
export const genererEtCloturer = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    const user = await requireDroit(ctx, "/paie/bulletins", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    const dejaClos = entiteId
      ? await ctx.db.query("cloturesPaie").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).first()
      : await ctx.db.query("cloturesPaie").withIndex("by_periode", (q) => q.eq("periode", periode)).first();
    if (dejaClos) throw new ConvexError("Ce mois est déjà clôturé.");
    const r = await bulletinsPourPeriode(ctx, periode, entiteId);
    if (!entiteId && r.cloture) throw new ConvexError("Ce mois est déjà clôturé.");
    if (!r.baremeId) throw new ConvexError(r.erreur ?? "Aucun barème applicable à cette période.");

    const genereLe = new Date().toISOString();
    for (const b of r.bulletins) {
      await ctx.db.insert("bulletins", {
        entiteId,
        employeId: b.employeId, periode, baremeId: b.baremeId, societe: b.societe,
        brut: b.brut, totalRetenues: b.totalRetenues, net: b.net,
        lignesGain: b.lignesGain, cotisations: b.cotisations, details: b.details, statut: "genere", genereLe,
      });
    }
    await ctx.db.insert("cloturesPaie", { entiteId, periode, closedBy: user._id, closedAt: genereLe, baremeId: r.baremeId });
    await journaliser(ctx, { entiteId, auteurId: user._id, auteurNom: user.nom ?? user.email, action: "cloture_paie", cible: periode, detail: `${r.bulletins.length} bulletin(s) figé(s)` });
    // Réglage « PDF à la clôture » : les bulletins figés sont rendus et archivés dans la foulée.
    const pdfAuto = (await lireReglages(ctx)).pdfAutoCloture;
    if (pdfAuto) await ctx.scheduler.runAfter(0, internal.paiePdf.archiverPdfsPlanifie, { entiteId, periode });
    return { periode, bulletins: r.bulletins.length, pdfPlanifies: pdfAuto };
  },
});

/**
 * Les saisies brutes du mois (pour l'édition), indexées par COUPLE `<employeId>:<SOCIETE>` — la
 * même clé que `BulletinPeriode.cle`. Une ligne enregistrée avant le lot R2 bis n'a pas de société
 * et relève de la société porteuse de la fiche : elle garde donc sa clé d'origine et reste
 * modifiable, avant comme après la migration.
 */
export const saisiesDuMois = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/paie/saisie");
    await requireEntiteSiFournie(ctx, entiteId);
    const rows = entiteId
      ? await ctx.db.query("saisiesMensuelles").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
      : await ctx.db.query("saisiesMensuelles").withIndex("by_periode", (q) => q.eq("periode", periode)).collect();
    const principaleDe = new Map<string, "SESAME" | "SOFINA" | "SGC">();
    for (const r of rows) {
      const id = String(r.employeId);
      if (r.societe || principaleDe.has(id)) continue;
      const e = await ctx.db.get(r.employeId);
      if (!e) continue;
      const lignes = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", r.employeId)).collect();
      principaleDe.set(id, societePrincipale(e, lignes));
    }
    return Object.fromEntries(rows.map((r) => {
      const societe = r.societe ?? principaleDe.get(String(r.employeId));
      // Fiche employé disparue : la ligne reste exposée sous son identifiant brut plutôt que perdue.
      return [societe ? cleCouple(String(r.employeId), societe) : String(r.employeId), r];
    }));
  },
});

/**
 * L'ancienneté du mois PRÉCÉDENT, par couple (employé, société) — lot R10, point A6.
 *
 * Sert à proposer l'augmentation de l'année dans la case indicative, pour que la RH n'ait pas à
 * faire la soustraction à la main. Requête séparée de `saisiesDuMois` à dessein : l'écran de
 * saisie fonctionne sans elle, et un mois précédent absent ne doit pas empêcher de saisir.
 */
export const anciennetePrecedente = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/paie/saisie");
    await requireEntiteSiFournie(ctx, entiteId);
    const an = +periode.slice(0, 4);
    const mo = +periode.slice(5, 7);
    const precedente = mo === 1
      ? `${an - 1}-12`
      : `${an}-${String(mo - 1).padStart(2, "0")}`;
    const rows = entiteId
      ? await ctx.db.query("saisiesMensuelles").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", precedente)).collect()
      : await ctx.db.query("saisiesMensuelles").withIndex("by_periode", (q) => q.eq("periode", precedente)).collect();
    const out: Record<string, number> = {};
    for (const r of rows) {
      const cle = r.societe
        ? cleCouple(String(r.employeId), r.societe)
        : String(r.employeId);
      out[cle] = r.anciennete ?? 0;
      // La ligne sans société est celle d'avant le multi-société : elle vaut aussi pour le couple
      // de la société principale, sans quoi l'augmentation serait incalculable sur ces fiches.
      if (!r.societe) out[String(r.employeId)] = r.anciennete ?? 0;
    }
    return { periodePrecedente: precedente, anciennetes: out };
  },
});

const VALEURS = v.object({
  joursTravailles: v.number(), absencesJours: v.number(), sanctions: v.number(),
  primesVariables: v.number(), transport: v.number(), heuresSup: v.number(),
  anciennete: v.number(), ancienneteSeparee: v.optional(v.number()),
  mutuellePct: v.number(), dettesSoins: v.number(), acompte: v.number(),
  primeAssiduite: v.optional(v.number()), indemniteLogement: v.optional(v.number()), absences: v.optional(v.number()),
  primeSalissure: v.optional(v.number()),
  primePanier: v.optional(v.number()),
  primeLait: v.optional(v.number()),
  indemniteRepresentation: v.optional(v.number()),
  indemniteVehicule: v.optional(v.number()),
  primeCaisse: v.optional(v.number()),
  primeRendement: v.optional(v.number()),
  indemniteOutillage: v.optional(v.number()),
  gratification: v.optional(v.number()),
});

// Saisie/màj des éléments variables d'un COUPLE (employé, société) pour un mois : chaque société
// verse sa part et la saisit à part (décision du 20/10/2026). `societe` absente = société porteuse
// de la fiche, ce qui laisse tous les appels existants fonctionner à l'identique.
export const saisirMois = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    employeId: v.id("employes"), periode: v.string(), valeurs: VALEURS,
    societe: v.optional(v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"))),
  },
  handler: async (ctx, { entiteId, employeId, periode, valeurs, societe: societeDemandee }) => {
    await requireDroit(ctx, "/paie/saisie", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    const clos = entiteId
      ? await ctx.db.query("cloturesPaie").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).first()
      : await ctx.db.query("cloturesPaie").withIndex("by_periode", (q) => q.eq("periode", periode)).first();
    if (clos) throw new ConvexError(`Le mois ${periode} est clôturé : saisie en lecture seule.`);
    // Bornes de saisie : une case de tableau n'a pas de garde-fou, le serveur en a un.
    if (valeurs.joursTravailles < 0 || valeurs.joursTravailles > 31) throw new ConvexError("Jours travaillés : entre 0 et 31.");
    if (valeurs.mutuellePct < 0 || valeurs.mutuellePct > 100) throw new ConvexError("Mutuelle : pourcentage entre 0 et 100.");
    const plafond = (await lireReglages(ctx)).plafondSaisie;
    for (const [k, x] of Object.entries(valeurs)) {
      if (typeof x !== "number" || !Number.isFinite(x)) throw new ConvexError(`Valeur invalide pour ${k}.`);
      if (x < 0) throw new ConvexError(`Montant négatif interdit (${k}).`);
      if (k !== "joursTravailles" && k !== "mutuellePct" && k !== "absencesJours" && x > plafond) throw new ConvexError(`Montant invraisemblable pour ${k} (> ${plafond.toLocaleString("fr-FR")} FCFA — plafond réglable dans Paramètres).`);
    }
    const employe = await ctx.db.get(employeId);
    if (!employe) throw new ConvexError("Fiche employé introuvable.");
    await verifierAppartenanceEntite(ctx, employe.entiteId, entiteId);
    const lignes = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", employeId)).collect();
    const principale = societePrincipale(employe, lignes);
    const societe = societeDemandee ?? principale;
    if (!SOCIETES.includes(societe)) throw new ConvexError("Société inconnue.");
    // La société doit effectivement rémunérer cet employé : sinon la saisie produirait un bulletin
    // chez un employeur qui ne l'emploie pas.
    const actives = lignes.filter((l) => l.actif).map((l) => l.societe);
    if (actives.length && !actives.includes(societe)) {
      throw new ConvexError(`${employe.nom} n'est pas rattaché à ${societe} : ajoutez le rattachement dans l'écran Employés.`);
    }

    // Toutes les saisies du couple (employé, mois), société comprise ou non : `pourSociete` retrouve
    // la bonne et évite de créer un doublon à côté d'une ligne antérieure sans société.
    const toutes = await ctx.db.query("saisiesMensuelles")
      .withIndex("by_employe_periode", (q) => q.eq("employeId", employeId).eq("periode", periode)).collect();
    const existant = pourSociete(toutes, societe, principale);
    const v2 = { ...valeurs, primeAssiduite: valeurs.primeAssiduite ?? 0, indemniteLogement: valeurs.indemniteLogement ?? 0, absences: valeurs.absences ?? 0 };
    // Enregistrée par la RH : la saisie n'est plus « issue du planning », le report ne s'y applique plus.
    if (existant) await ctx.db.patch(existant._id, { ...v2, societe, issueDuPlanning: undefined });
    else await ctx.db.insert("saisiesMensuelles", { entiteId: entiteId ?? employe.entiteId, employeId, periode, societe, ...v2 });
  },
});

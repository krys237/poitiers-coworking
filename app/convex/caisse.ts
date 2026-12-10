// Caisse du mois : intervalles de recettes (11 postes), total espèces et chiffre d'affaires calculés.
// Module séparé des Primes médecins depuis le 09/10/2026 : les deux écrans relèvent de personnes
// différentes, donc de droits différents (`/caisse` et `/primes-medecins`).
import { query, mutation, QueryCtx, MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Id } from "./_generated/dataModel";
import { requireDroit, requireEntiteSiFournie } from "./lib/authz";
import { controlerVerrou, etatVerrou, moisPrecedents } from "./lib/verrouSaisie";
import { totalEspeces, chiffreAffaires, totauxCaisse } from "./lib/stats";
import { moduleConfigurePourEntite } from "./lib/scopeEntite";
import { internal } from "./_generated/api";
import { lireReglages } from "./parametres";

const DEVERROUILLAGE = "/caisse/deverrouillage";
const MODULE = "/caisse";
type Ctx = QueryCtx | MutationCtx;

// Caisse du mois : onze postes nommés d'après les guichets de la Polyclinique — propres au
// métier sanitaire de POITIERS. Toute société où ce module n'est pas ouvert reçoit un refus
// poli (retour vide + drapeau explicite), exactement comme `verifierGrandLivre` de
// `financier.ts` — jamais une exception sur une simple lecture.
async function verifierModuleCaisse(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  if (!entiteId) return { configure: true as const, entiteNom: undefined as string | undefined };
  const entite = await ctx.db.get(entiteId);
  if (entite && moduleConfigurePourEntite(entite.modulesActifs, MODULE)) return { configure: true as const, entiteNom: entite.nom };
  return { configure: false as const, entiteNom: entite?.nom ?? "cette société" };
}

// Les ÉCRITURES, elles, refusent franchement : écrire dans un module fermé pour la société ne
// doit pas être possible, et une exception est le bon outil là où une saisie est en jeu.
async function exigerModuleCaisse(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  const mod = await verifierModuleCaisse(ctx, entiteId);
  if (!mod.configure) throw new ConvexError(`La Caisse du mois n'est pas configurée pour « ${mod.entiteNom} ». Activez-la dans Paramètres → Sociétés avant de saisir.`);
}

const CHAMPS = {
  dateDebut: v.string(), dateFin: v.string(), horaires: v.optional(v.string()),
  caissePP: v.number(), scanner: v.number(), quantiferon: v.number(), tenofovir: v.number(), greenEnergy: v.number(),
  esthetique: v.number(), therapieVie: v.number(), therapieSommeil: v.number(), assurance: v.number(), tepScan: v.number(), sortiesDuJour: v.number(),
};

export const liste = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    const me = await requireDroit(ctx, "/caisse");
    await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModuleCaisse(ctx, entiteId);
    if (!mod.configure) {
      return {
        nonConfigure: true as const, entiteNom: mod.entiteNom,
        periode, lignes: [] as any[], totaux: totauxCaisse([]),
        ...(await etatVerrou(ctx, me, DEVERROUILLAGE)),
      };
    }
    const lignes = (
      entiteId
        ? await ctx.db.query("statsCaisse").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
        : await ctx.db.query("statsCaisse").withIndex("by_periode", (q) => q.eq("periode", periode)).collect()
    )
      .sort((a, b) => a.dateDebut.localeCompare(b.dateDebut))
      .map((l) => ({ ...l, totalEspeces: totalEspeces(l), chiffreAffaires: chiffreAffaires(l) }));
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, periode, lignes, totaux: totauxCaisse(lignes), ...(await etatVerrou(ctx, me, DEVERROUILLAGE)) };
  },
});

export const enregistrerLigne = mutation({
  args: { entiteId: v.optional(v.id("entites")), ligneId: v.optional(v.id("statsCaisse")), periode: v.string(), ...CHAMPS },
  handler: async (ctx, { ligneId, ...l }) => {
    const me = await requireDroit(ctx, "/caisse", "faire");
    await requireEntiteSiFournie(ctx, l.entiteId);
    await exigerModuleCaisse(ctx, l.entiteId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.dateDebut) || !/^\d{4}-\d{2}-\d{2}$/.test(l.dateFin)) throw new ConvexError("Dates au format AAAA-MM-JJ.");
    if (l.dateFin < l.dateDebut) throw new ConvexError("La date de fin précède la date de début.");
    if (ligneId) {
      const avant = await ctx.db.get(ligneId);
      if (!avant) throw new ConvexError("Ligne introuvable.");
      await controlerVerrou(ctx, me, avant, DEVERROUILLAGE, `caisse du ${avant.dateDebut} au ${avant.dateFin} (modification)`);
      await ctx.db.patch(ligneId, l); return ligneId;
    }
    const id = await ctx.db.insert("statsCaisse", l);
    const doc = await ctx.db.get(id);
    const reglages = await lireReglages(ctx);
    if (doc && reglages.verrouCaisseMin > 10) {
      await ctx.scheduler.runAfter(
        (reglages.verrouCaisseMin - 10) * 60_000,
        internal.rappels.delaiCaisseBientotExpire,
        { ligneId: id, membreId: me._id, creationTime: doc._creationTime },
      );
    }
    return id;
  },
});

export const supprimerLigne = mutation({
  args: { ligneId: v.id("statsCaisse") },
  handler: async (ctx, { ligneId }) => {
    const me = await requireDroit(ctx, "/caisse", "faire");
    const l = await ctx.db.get(ligneId);
    if (!l) return;
    await exigerModuleCaisse(ctx, l.entiteId);
    await controlerVerrou(ctx, me, l, DEVERROUILLAGE, `caisse du ${l.dateDebut} au ${l.dateFin} (suppression)`);
    await ctx.db.delete(ligneId);
  },
});

export const importer = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), lignes: v.array(v.object(CHAMPS)) },
  handler: async (ctx, { entiteId, periode, lignes }) => {
    await requireDroit(ctx, "/caisse", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    await exigerModuleCaisse(ctx, entiteId);
    for (const l of lignes) await ctx.db.insert("statsCaisse", { entiteId, periode, ...l });
    return { importees: lignes.length };
  },
});

/** Chiffre d'affaires et total espèces des 6 derniers mois (graphe de l'écran). */
export const graphe = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/caisse");
    await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModuleCaisse(ctx, entiteId);
    if (!mod.configure) return { nonConfigure: true as const, entiteNom: mod.entiteNom, caParMois: [] as any[] };
    const caParMois = [];
    for (const p of moisPrecedents(periode, 6)) {
      const lignes = entiteId
        ? await ctx.db.query("statsCaisse").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", p)).collect()
        : await ctx.db.query("statsCaisse").withIndex("by_periode", (q) => q.eq("periode", p)).collect();
      caParMois.push({ periode: p, chiffreAffaires: lignes.reduce((t, l) => t + chiffreAffaires(l), 0), totalEspeces: lignes.reduce((t, l) => t + totalEspeces(l), 0) });
    }
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, caParMois };
  },
});

/** Chiffre d'affaires du mois, pour la tuile du tableau de bord. */
export const kpi = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/caisse");
    await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModuleCaisse(ctx, entiteId);
    if (!mod.configure) return { nonConfigure: true as const, entiteNom: mod.entiteNom, periode, chiffreAffaires: 0, nbLignes: 0 };
    const lignes = entiteId
      ? await ctx.db.query("statsCaisse").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
      : await ctx.db.query("statsCaisse").withIndex("by_periode", (q) => q.eq("periode", periode)).collect();
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, periode, chiffreAffaires: lignes.reduce((t, l) => t + chiffreAffaires(l), 0), nbLignes: lignes.length };
  },
});

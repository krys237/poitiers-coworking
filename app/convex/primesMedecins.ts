// Primes médecins : rétrocessions par catégorie (montant = actes × montant unitaire).
// Module séparé de la Caisse du mois depuis le 09/10/2026 : les deux écrans relèvent de personnes
// différentes, donc de droits différents (`/primes-medecins` et `/caisse`).
//
// Les lignes vivent dans la table partagée `primesMedecins` avec `contexte: "stats"` ; le contexte
// « audit » appartient au module Audit, cloisonné (convex/audit.ts).
import { query, mutation, QueryCtx, MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Id } from "./_generated/dataModel";
import { requireDroit, requireEntiteSiFournie } from "./lib/authz";
import { controlerVerrou, etatVerrou } from "./lib/verrouSaisie";
import { montantTotalPrime, CATEGORIES_PRIMES } from "./lib/stats";
import { moduleConfigurePourEntite } from "./lib/scopeEntite";

const DEVERROUILLAGE = "/primes-medecins/deverrouillage";
const CATEGORIE = v.union(...CATEGORIES_PRIMES.map(([k]) => v.literal(k)));
const MODULE = "/primes-medecins";
type Ctx = QueryCtx | MutationCtx;

// Primes médecins : six catégories propres au métier sanitaire de POITIERS. Toute société où ce
// module n'est pas ouvert reçoit un refus poli (retour vide + drapeau explicite), exactement
// comme `verifierGrandLivre` de `financier.ts` — jamais une exception sur une simple lecture.
async function verifierModulePrimes(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  if (!entiteId) return { configure: true as const, entiteNom: undefined as string | undefined };
  const entite = await ctx.db.get(entiteId);
  if (entite && moduleConfigurePourEntite(entite.modulesActifs, MODULE)) return { configure: true as const, entiteNom: entite.nom };
  return { configure: false as const, entiteNom: entite?.nom ?? "cette société" };
}

// Les ÉCRITURES refusent franchement : écrire dans un module fermé pour la société ne doit pas
// être possible, et une exception est le bon outil là où une saisie est en jeu.
async function exigerModulePrimes(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  const mod = await verifierModulePrimes(ctx, entiteId);
  if (!mod.configure) throw new ConvexError(`Les Primes médecins ne sont pas configurées pour « ${mod.entiteNom} ». Activez ce module dans Paramètres → Sociétés avant de saisir.`);
}

export const liste = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), categorie: v.optional(CATEGORIE) },
  handler: async (ctx, { entiteId, periode, categorie }) => {
    const me = await requireDroit(ctx, "/primes-medecins");
    await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModulePrimes(ctx, entiteId);
    if (!mod.configure) {
      const parCategorieVide: Record<string, number> = {};
      for (const [k] of CATEGORIES_PRIMES) parCategorieVide[k] = 0;
      return {
        nonConfigure: true as const, entiteNom: mod.entiteNom,
        periode, lignes: [] as any[], total: 0, parCategorie: parCategorieVide,
        ...(await etatVerrou(ctx, me, DEVERROUILLAGE)),
      };
    }
    const rows = entiteId
      ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).filter((r) => r.contexte === "stats" && (!categorie || r.categorie === categorie))
      : categorie
        ? await ctx.db.query("primesMedecins").withIndex("by_contexte_periode_categorie", (q) => q.eq("contexte", "stats").eq("periode", periode).eq("categorie", categorie)).collect()
        : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "stats").eq("periode", periode)).collect();
    const parCategorie: Record<string, number> = {};
    for (const [k] of CATEGORIES_PRIMES) parCategorie[k] = 0;
    for (const r of rows) parCategorie[r.categorie] = (parCategorie[r.categorie] ?? 0) + r.montant;
    return {
      nonConfigure: false as const, entiteNom: mod.entiteNom,
      periode, lignes: rows.sort((a, b) => a.designation.localeCompare(b.designation)),
      total: rows.reduce((t, r) => t + r.montant, 0), parCategorie,
      ...(await etatVerrou(ctx, me, DEVERROUILLAGE)),
    };
  },
});

export const enregistrer = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    primeId: v.optional(v.id("primesMedecins")), periode: v.string(), categorie: CATEGORIE, designation: v.string(),
    dateDebut: v.optional(v.string()), dateFin: v.optional(v.string()), actes: v.number(), montantUnitaire: v.number(), notes: v.optional(v.string()),
  },
  handler: async (ctx, { primeId, ...p }) => {
    const me = await requireDroit(ctx, "/primes-medecins", "faire");
    await requireEntiteSiFournie(ctx, p.entiteId);
    await exigerModulePrimes(ctx, p.entiteId);
    if (!p.designation.trim()) throw new ConvexError("Nom du médecin requis.");
    const doc = { contexte: "stats" as const, ...p, designation: p.designation.trim(), montant: montantTotalPrime(p.actes, p.montantUnitaire) };
    if (primeId) {
      const avant = await ctx.db.get(primeId);
      if (!avant) throw new ConvexError("Prime introuvable.");
      await controlerVerrou(ctx, me, avant, DEVERROUILLAGE, `prime de ${avant.designation} (modification)`);
      await ctx.db.patch(primeId, doc); return primeId;
    }
    return await ctx.db.insert("primesMedecins", doc);
  },
});

export const supprimer = mutation({
  args: { primeId: v.id("primesMedecins") },
  handler: async (ctx, { primeId }) => {
    const me = await requireDroit(ctx, "/primes-medecins", "faire");
    const p = await ctx.db.get(primeId);
    if (!p) return;
    await exigerModulePrimes(ctx, p.entiteId);
    await controlerVerrou(ctx, me, p, DEVERROUILLAGE, `prime de ${p.designation} (suppression)`);
    await ctx.db.delete(primeId);
  },
});

export const importer = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    periode: v.string(), categorie: CATEGORIE,
    lignes: v.array(v.object({ designation: v.string(), dateDebut: v.optional(v.string()), dateFin: v.optional(v.string()), actes: v.number(), montantUnitaire: v.number(), notes: v.optional(v.string()) })),
  },
  handler: async (ctx, { entiteId, periode, categorie, lignes }) => {
    await requireDroit(ctx, "/primes-medecins", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    await exigerModulePrimes(ctx, entiteId);
    for (const l of lignes) await ctx.db.insert("primesMedecins", { entiteId, contexte: "stats", periode, categorie, ...l, montant: montantTotalPrime(l.actes, l.montantUnitaire) });
    return { importees: lignes.length };
  },
});

/** Montant par catégorie du mois (graphe de l'écran). */
export const graphe = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/primes-medecins");
    await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModulePrimes(ctx, entiteId);
    if (!mod.configure) {
      return { nonConfigure: true as const, entiteNom: mod.entiteNom, primesParCategorie: CATEGORIES_PRIMES.map(([k, libelle]) => ({ categorie: k, libelle, montant: 0 })) };
    }
    const primes = entiteId
      ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).filter((r) => r.contexte === "stats")
      : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "stats").eq("periode", periode)).collect();
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, primesParCategorie: CATEGORIES_PRIMES.map(([k, libelle]) => ({ categorie: k, libelle, montant: primes.filter((p) => p.categorie === k).reduce((t, p) => t + p.montant, 0) })) };
  },
});

/** Total des primes du mois, pour la tuile du tableau de bord. */
export const kpi = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/primes-medecins");
    await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModulePrimes(ctx, entiteId);
    if (!mod.configure) return { nonConfigure: true as const, entiteNom: mod.entiteNom, periode, primes: 0, nbLignes: 0 };
    const primes = entiteId
      ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).filter((r) => r.contexte === "stats")
      : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "stats").eq("periode", periode)).collect();
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, periode, primes: primes.reduce((t, p) => t + p.montant, 0), nbLignes: primes.length };
  },
});

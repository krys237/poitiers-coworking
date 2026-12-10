import { query, mutation, QueryCtx, MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Id } from "./_generated/dataModel";
import { requireAudit, requireEntiteSiFournie } from "./lib/authz";
import { journaliser } from "./lib/journal";
import { CATEGORIES_AUDIT, LIBELLE_AUDIT, estCategorieAudit, totalLignes, variation, derniersMois, moisPrecedent } from "./lib/audit";
import { bulletinsPourPeriode } from "./lib/calculBulletins";
import { moduleConfigurePourEntite } from "./lib/scopeEntite";

// Module Audit — cloisonné : chaque fonction exige l'auditeur externe ou le DG (lib/authz.requireAudit).
const verifierCategorie = (c: string) => { if (!estCategorieAudit(c)) throw new ConvexError(`Catégorie d'audit inconnue : ${c}`); };
const ligneV = { designation: v.string(), dateDebut: v.optional(v.string()), dateFin: v.optional(v.string()), montant: v.number(), notes: v.optional(v.string()) };
const MODULE = "/audit";
type Ctx = QueryCtx | MutationCtx;

// Quatorze catégories (primes médecins par famille, masse salariale, heures sup, sanctions,
// congés…) propres au métier sanitaire de POITIERS. Toute société où ce module n'est pas ouvert
// reçoit un refus poli (retour vide + drapeau explicite), exactement comme `verifierGrandLivre`
// de `financier.ts` — jamais une exception sur une simple lecture.
async function verifierModuleAudit(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  if (!entiteId) return { configure: true as const, entiteNom: undefined as string | undefined };
  const entite = await ctx.db.get(entiteId);
  if (entite && moduleConfigurePourEntite(entite.modulesActifs, MODULE)) return { configure: true as const, entiteNom: entite.nom };
  return { configure: false as const, entiteNom: entite?.nom ?? "cette société" };
}

// Les ÉCRITURES refusent franchement : écrire dans un module fermé pour la société ne doit pas
// être possible, et une exception est le bon outil là où une saisie est en jeu.
async function exigerModuleAudit(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  const mod = await verifierModuleAudit(ctx, entiteId);
  if (!mod.configure) throw new ConvexError(`L'Audit n'est pas configuré pour « ${mod.entiteNom} ». Activez ce module dans Paramètres → Sociétés avant de saisir.`);
}

export const categories = query({ args: {}, handler: async (ctx) => { await requireAudit(ctx); return CATEGORIES_AUDIT.map(([cle, libelle]) => ({ cle, libelle })); } });

export const lignes = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), categorie: v.string() },
  handler: async (ctx, { entiteId, periode, categorie }) => {
    await requireAudit(ctx); await requireEntiteSiFournie(ctx, entiteId); verifierCategorie(categorie);
    const mod = await verifierModuleAudit(ctx, entiteId);
    if (!mod.configure) return { nonConfigure: true as const, entiteNom: mod.entiteNom, periode, categorie, libelle: LIBELLE_AUDIT[categorie], lignes: [] as any[], total: 0 };
    const rows = entiteId
      ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).filter((r) => r.contexte === "audit" && r.categorie === categorie)
      : await ctx.db.query("primesMedecins")
          .withIndex("by_contexte_periode_categorie", (q) => q.eq("contexte", "audit").eq("periode", periode).eq("categorie", categorie)).collect();
    const l = rows.map((r) => ({ ligneId: r._id, designation: r.designation, dateDebut: r.dateDebut, dateFin: r.dateFin, montant: r.montant, notes: r.notes }))
      .sort((a, b) => a.designation.localeCompare(b.designation));
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, periode, categorie, libelle: LIBELLE_AUDIT[categorie], lignes: l, total: totalLignes(l) };
  },
});

export const enregistrerLigne = mutation({
  args: { entiteId: v.optional(v.id("entites")), ligneId: v.optional(v.id("primesMedecins")), periode: v.string(), categorie: v.string(), ...ligneV },
  handler: async (ctx, { entiteId, ligneId, periode, categorie, ...l }) => {
    await requireAudit(ctx, "faire"); await requireEntiteSiFournie(ctx, entiteId); verifierCategorie(categorie);
    await exigerModuleAudit(ctx, entiteId);
    if (!l.designation.trim()) throw new ConvexError("Désignation requise.");
    const doc = { entiteId, contexte: "audit" as const, periode, categorie, designation: l.designation.trim(), dateDebut: l.dateDebut || undefined, dateFin: l.dateFin || undefined, montant: Math.round(l.montant), notes: l.notes || undefined };
    if (ligneId) { await ctx.db.patch(ligneId, doc); return ligneId; }
    return await ctx.db.insert("primesMedecins", doc);
  },
});

export const supprimerLigne = mutation({
  args: { ligneId: v.id("primesMedecins") },
  handler: async (ctx, { ligneId }) => {
    await requireAudit(ctx, "faire");
    const l = await ctx.db.get(ligneId);
    if (l?.contexte !== "audit") return;
    await exigerModuleAudit(ctx, l.entiteId);
    await ctx.db.delete(ligneId);
  },
});

export const importerLignes = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), categorie: v.string(), lignes: v.array(v.object(ligneV)) },
  handler: async (ctx, { entiteId, periode, categorie, lignes }) => {
    await requireAudit(ctx, "faire"); await requireEntiteSiFournie(ctx, entiteId); verifierCategorie(categorie);
    await exigerModuleAudit(ctx, entiteId);
    let n = 0;
    for (const l of lignes) {
      if (!l.designation.trim()) continue;
      await ctx.db.insert("primesMedecins", { entiteId, contexte: "audit", periode, categorie, designation: l.designation.trim(), dateDebut: l.dateDebut || undefined, dateFin: l.dateFin || undefined, montant: Math.round(l.montant), notes: l.notes || undefined });
      n++;
    }
    return { importees: n };
  },
});

// Toutes les lignes du mois, toutes catégories (vue « Toutes » de l'écran).
export const lignesDuMois = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireAudit(ctx); await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModuleAudit(ctx, entiteId);
    if (!mod.configure) return { nonConfigure: true as const, entiteNom: mod.entiteNom, periode, lignes: [] as any[], total: 0 };
    const rows = entiteId
      ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).filter((r) => r.contexte === "audit")
      : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "audit").eq("periode", periode)).collect();
    const l = rows.map((r) => ({ ligneId: r._id, categorie: r.categorie, libelle: LIBELLE_AUDIT[r.categorie] ?? r.categorie, designation: r.designation, dateDebut: r.dateDebut, dateFin: r.dateFin, montant: r.montant, notes: r.notes }))
      .sort((a, b) => a.libelle.localeCompare(b.libelle) || a.designation.localeCompare(b.designation));
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, periode, lignes: l, total: totalLignes(l) };
  },
});

export const rapport = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), categorie: v.string() },
  handler: async (ctx, { entiteId, periode, categorie }) => {
    await requireAudit(ctx); await requireEntiteSiFournie(ctx, entiteId); verifierCategorie(categorie);
    const mod = await verifierModuleAudit(ctx, entiteId);
    if (!mod.configure) return null;
    const r = entiteId
      ? (await ctx.db.query("rapportsAudit").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).find((x) => x.categorie === categorie) ?? null
      : await ctx.db.query("rapportsAudit").withIndex("by_categorie_periode", (q) => q.eq("categorie", categorie).eq("periode", periode)).first();
    if (!r) return null;
    const auteur = await ctx.db.get(r.auteurId);
    return { contenu: r.contenu, majLe: r.majLe, auteur: auteur?.nom ?? auteur?.email ?? "?" };
  },
});

export const enregistrerRapport = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), categorie: v.string(), contenu: v.string() },
  handler: async (ctx, { entiteId, periode, categorie, contenu }) => {
    const me = await requireAudit(ctx, "faire"); await requireEntiteSiFournie(ctx, entiteId); verifierCategorie(categorie);
    await exigerModuleAudit(ctx, entiteId);
    const majLe = new Date().toISOString();
    const r = entiteId
      ? (await ctx.db.query("rapportsAudit").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).find((x) => x.categorie === categorie) ?? null
      : await ctx.db.query("rapportsAudit").withIndex("by_categorie_periode", (q) => q.eq("categorie", categorie).eq("periode", periode)).first();
    if (r) await ctx.db.patch(r._id, { contenu, auteurId: me._id, majLe });
    else await ctx.db.insert("rapportsAudit", { entiteId, periode, categorie, contenu, auteurId: me._id, majLe });
    await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "audit_rapport", cible: `${categorie} ${periode}`, detail: `${contenu.length} caractères` });
  },
});

// Totaux par catégorie du mois, avec variation par rapport au mois précédent (cartes de synthèse).
export const resume = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireAudit(ctx); await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModuleAudit(ctx, entiteId);
    if (!mod.configure) {
      const anPrecVide = `${Number(periode.slice(0, 4)) - 1}${periode.slice(4)}`;
      return {
        nonConfigure: true as const, entiteNom: mod.entiteNom,
        periode, precedent: moisPrecedent(periode), anPrecedent: anPrecVide,
        categories: CATEGORIES_AUDIT.map(([cle, libelle]) => ({
          cle, libelle, total: 0, precedent: 0, delta: 0, pct: null,
          anPrecedent: 0, variationAn: { delta: 0, pct: null }, rapport: false,
        })),
        total: 0, totalPrecedent: 0, totalAnPrecedent: 0,
      };
    }
    const prec = moisPrecedent(periode);
    const somme = async (p: string) => {
      const rows = entiteId
        ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", p)).collect()).filter((r) => r.contexte === "audit")
        : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "audit").eq("periode", p)).collect();
      const t: Record<string, number> = {};
      for (const r of rows) t[r.categorie] = (t[r.categorie] ?? 0) + r.montant;
      return t;
    };
    // Même mois de l'année précédente : la comparaison qui compte pour un audit annuel.
    const anPrec = `${Number(periode.slice(0, 4)) - 1}${periode.slice(4)}`;
    const [cur, prev, an] = [await somme(periode), await somme(prec), await somme(anPrec)];
    const rapports = entiteId
      ? await ctx.db.query("rapportsAudit").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
      : await ctx.db.query("rapportsAudit").collect();
    const avecRapport = new Set(rapports.filter((r) => r.periode === periode).map((r) => r.categorie));
    const somme1 = (t: Record<string, number>) => Object.values(t).reduce((a, b) => a + b, 0);
    return {
      nonConfigure: false as const, entiteNom: mod.entiteNom,
      periode, precedent: prec, anPrecedent: anPrec,
      categories: CATEGORIES_AUDIT.map(([cle, libelle]) => ({
        cle, libelle, total: cur[cle] ?? 0, precedent: prev[cle] ?? 0, ...variation(prev[cle] ?? 0, cur[cle] ?? 0),
        anPrecedent: an[cle] ?? 0, variationAn: variation(an[cle] ?? 0, cur[cle] ?? 0), rapport: avecRapport.has(cle),
      })),
      total: somme1(cur), totalPrecedent: somme1(prev), totalAnPrecedent: somme1(an),
    };
  },
});

// « Total salaires reçus » : 6 derniers mois — bulletins figés (mois clôturés) ou calcul du mois ouvert.
export const totalSalaires = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), mois: v.optional(v.number()) },
  handler: async (ctx, { entiteId, periode, mois }) => {
    await requireAudit(ctx); await requireEntiteSiFournie(ctx, entiteId);
    const mod = await verifierModuleAudit(ctx, entiteId);
    if (!mod.configure) return [];
    const out = [];
    let prev: number | null = null;
    for (const p of derniersMois(periode, mois ?? 6)) {
      const r = await bulletinsPourPeriode(ctx, p, entiteId);
      const brut = r.bulletins.reduce((t, b) => t + b.brut, 0), retenues = r.bulletins.reduce((t, b) => t + b.totalRetenues, 0), net = r.bulletins.reduce((t, b) => t + b.net, 0);
      out.push({ periode: p, cloture: r.cloture, nombre: r.bulletins.length, brut, retenues, net, ...(prev === null ? { delta: 0, pct: null } : variation(prev, net)) });
      prev = net;
    }
    return out;
  },
});

export const graphes = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), mois: v.optional(v.number()) },
  handler: async (ctx, { entiteId, periode, mois }) => {
    await requireAudit(ctx); await requireEntiteSiFournie(ctx, entiteId);
    // Un audit court souvent sur l'année : l'horizon est choisi par l'écran (6, 12 ou 24 mois).
    const horizon = Math.min(24, Math.max(1, mois ?? 6));
    const mod = await verifierModuleAudit(ctx, entiteId);
    if (!mod.configure) {
      return {
        nonConfigure: true as const, entiteNom: mod.entiteNom,
        parCategorie: CATEGORIES_AUDIT.map(([cle, libelle]) => ({ key: cle, label: libelle, value: 0 })),
        salaires: [] as any[], audit: [] as any[], horizon,
      };
    }
    const rows = entiteId
      ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()).filter((r) => r.contexte === "audit")
      : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "audit").eq("periode", periode)).collect();
    const t: Record<string, number> = {};
    for (const r of rows) t[r.categorie] = (t[r.categorie] ?? 0) + r.montant;
    const parCategorie = CATEGORIES_AUDIT.map(([cle, libelle]) => ({ key: cle, label: libelle, value: t[cle] ?? 0 }));
    const salaires = [], audit = [];
    for (const p of derniersMois(periode, horizon)) {
      const r = await bulletinsPourPeriode(ctx, p, entiteId);
      salaires.push({ key: p, label: p, value: r.bulletins.reduce((s, b) => s + b.net, 0) });
      const lignes = entiteId
        ? (await ctx.db.query("primesMedecins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", p)).collect()).filter((x) => x.contexte === "audit")
        : await ctx.db.query("primesMedecins").withIndex("by_contexte_periode", (q) => q.eq("contexte", "audit").eq("periode", p)).collect();
      audit.push({ key: p, label: p, value: lignes.reduce((s, l) => s + l.montant, 0) });
    }
    return { nonConfigure: false as const, entiteNom: mod.entiteNom, parCategorie, salaires, audit, horizon };
  },
});

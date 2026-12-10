import { query, internalQuery, internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireDroit, requireEntiteSiFournie } from "./lib/authz";
import { identiteEntite } from "./lib/tenant";
import { bulletinsPourPeriode } from "./lib/calculBulletins";

// Mois clôturés : agrégats, état des envois et des PDF archivés.
export const liste = query({
  args: { entiteId: v.optional(v.id("entites")) },
  handler: async (ctx, { entiteId }) => {
    await requireDroit(ctx, "/paie/archives");
    await requireEntiteSiFournie(ctx, entiteId);
    const clotures = (
      entiteId
        ? await ctx.db.query("cloturesPaie").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId)).collect()
        : await ctx.db.query("cloturesPaie").collect()
    ).sort((a, b) => b.periode.localeCompare(a.periode));
    const out = [];
    for (const c of clotures) {
      const bulletins = entiteId
        ? await ctx.db.query("bulletins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", c.periode)).collect()
        : await ctx.db.query("bulletins").withIndex("by_periode", (q) => q.eq("periode", c.periode)).collect();
      const user = await ctx.db.get(c.closedBy);
      out.push({
        periode: c.periode, closedAt: c.closedAt, closedBy: user?.nom ?? user?.email ?? "?",
        nombre: bulletins.length,
        brut: bulletins.reduce((t, b) => t + b.brut, 0),
        net: bulletins.reduce((t, b) => t + b.net, 0),
        envoyes: bulletins.filter((b) => b.statut === "envoye").length,
        pdfs: bulletins.filter((b) => b.pdfId).length,
      });
    }
    return out;
  },
});

// Bulletins figés d'un mois clôturé, avec nom d'employé et URL du PDF archivé.
export const bulletinsDuMois = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, "/paie/archives");
    await requireEntiteSiFournie(ctx, entiteId);
    const bulletins = entiteId
      ? await ctx.db.query("bulletins").withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect()
      : await ctx.db.query("bulletins").withIndex("by_periode", (q) => q.eq("periode", periode)).collect();
    const out = [];
    for (const b of bulletins) {
      const e = await ctx.db.get(b.employeId);
      out.push({
        // Clé du couple (employé, société) : un pluri-employé a un bulletin figé par employeur.
        bulletinId: b._id, cle: `${b.employeId}:${b.societe}`, employeId: b.employeId, nom: e?.nom ?? "?", matricule: e?.matricule ?? "", societe: b.societe,
        brut: b.brut, net: b.net, statut: b.statut, envoyeLe: b.envoyeLe, genereLe: b.genereLe,
        pdfUrl: b.pdfId ? await ctx.storage.getUrl(b.pdfId) : null,
      });
    }
    return out.sort((a, b) => a.nom.localeCompare(b.nom));
  },
});

// Données nécessaires à la génération des PDF d'un mois clôturé (appelé par l'action Node).
export const snapshotsPourPdf = internalQuery({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    // Pas de contrôle de niveau ici : l'action publique `paiePdf.archiverPdfs` l'exige (niv. 4), et la
    // variante planifiée à la clôture tourne sans identité. Interne = injoignable depuis le client.
    const cloture = entiteId
      ? await ctx.db
          .query("cloturesPaie")
          .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode))
          .first()
      : await ctx.db
          .query("cloturesPaie")
          .withIndex("by_periode", (q) => q.eq("periode", periode))
          .first();
    if (!cloture) throw new ConvexError(`Le mois ${periode} n'est pas clôturé : rien à archiver.`);
    const entiteScope = entiteId ?? cloture.entiteId;
    const ent = await identiteEntite(ctx, entiteScope);
    // La forme unifiée (snapshots figés + identité + période + validation) : la même que l'écran et le courrier.
    const r = await bulletinsPourPeriode(ctx, periode, entiteScope);
    const figes = entiteScope
      ? await ctx.db
          .query("bulletins")
          .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteScope).eq("periode", periode))
          .collect()
      : await ctx.db
          .query("bulletins")
          .withIndex("by_periode", (q) => q.eq("periode", periode))
          .collect();
    const out = [];
    for (const f of figes) {
      const b =
        r.bulletins.find((x) => String(x.employeId) === String(f.employeId) && x.societe === f.societe) ??
        r.bulletins.find((x) => String(x.employeId) === String(f.employeId));
      if (!b) continue;
      out.push({ bulletinId: f._id, pdfId: f.pdfId ?? null, entreprise: ent, bulletin: b });
    }
    return out;
  },
});

export const enregistrerPdf = internalMutation({
  args: { bulletinId: v.id("bulletins"), pdfId: v.id("_storage") },
  handler: async (ctx, { bulletinId, pdfId }) => { await ctx.db.patch(bulletinId, { pdfId }); },
});

// Retire les PDF archivés d'un mois (fichiers supprimés du stockage, bulletins remis « à générer »).
// Outil d'administration (CLI) : `npx convex run archives:retirerPdfs '{"periode":"2026-07"}'`.
export const retirerPdfs = internalMutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    const bulletins = entiteId
      ? await ctx.db
          .query("bulletins")
          .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode))
          .collect()
      : await ctx.db
          .query("bulletins")
          .withIndex("by_periode", (q) => q.eq("periode", periode))
          .collect();
    let retires = 0;
    for (const b of bulletins) {
      if (!b.pdfId) continue;
      await ctx.storage.delete(b.pdfId);
      await ctx.db.patch(b._id, { pdfId: undefined });
      retires++;
    }
    return { periode, retires };
  },
});

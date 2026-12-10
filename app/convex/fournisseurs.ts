import { query, mutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireDroit, requireEntite, requireEntiteSiFournie } from "./lib/authz";
import { avecIndicatif, erreurTelephone } from "./lib/telephone";

export const liste = query({
  args: { entiteId: v.optional(v.id("entites")), inclureInactifs: v.optional(v.boolean()) },
  handler: async (ctx, { entiteId, inclureInactifs }) => {
    await requireDroit(ctx, "/commandes");
    await requireEntiteSiFournie(ctx, entiteId);
    const tous = entiteId
      ? await ctx.db
          .query("fournisseurs")
          .withIndex("by_entite_nom", (q) => q.eq("entiteId", entiteId))
          .collect()
      : await ctx.db.query("fournisseurs").order("desc").collect();
    const filtres = inclureInactifs ? tous : tous.filter((f) => f.actif !== false);
    return filtres.sort((a, b) => a.nom.localeCompare(b.nom));
  },
});

export const creer = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    nom: v.string(),
    telephone: v.string(),
    ville: v.optional(v.string()),
    email: v.optional(v.string()),
    categories: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    await requireEntiteSiFournie(ctx, args.entiteId);
    const nomClean = args.nom.trim();
    if (!nomClean) throw new ConvexError("Le nom du fournisseur est obligatoire.");

    const telAvecIndicatif = avecIndicatif(args.telephone.trim());
    const errTel = erreurTelephone(telAvecIndicatif);
    if (errTel) throw new ConvexError(errTel);

    // Vérifier si un fournisseur du même nom existe déjà dans cette société
    const existant = args.entiteId
      ? await ctx.db
          .query("fournisseurs")
          .withIndex("by_entite_nom", (q) => q.eq("entiteId", args.entiteId).eq("nom", nomClean))
          .first()
      : await ctx.db
          .query("fournisseurs")
          .withIndex("by_nom", (q) => q.eq("nom", nomClean))
          .first();

    if (existant && existant.actif) {
      throw new ConvexError(`Un fournisseur nommé "${nomClean}" existe déjà.`);
    }

    const id = await ctx.db.insert("fournisseurs", {
      entiteId: args.entiteId,
      nom: nomClean,
      telephone: telAvecIndicatif,
      ville: args.ville?.trim() || undefined,
      email: args.email?.trim() || undefined,
      categories: args.categories,
      actif: true,
      creePar: user._id,
      creeLe: new Date().toISOString(),
    });

    return id;
  },
});

export const modifier = mutation({
  args: {
    id: v.id("fournisseurs"),
    nom: v.string(),
    telephone: v.string(),
    ville: v.optional(v.string()),
    email: v.optional(v.string()),
    categories: v.optional(v.array(v.string())),
    actif: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireDroit(ctx, "/commandes", "faire");
    const f = await ctx.db.get(args.id);
    if (!f) throw new ConvexError("Fournisseur introuvable.");
    if (f.entiteId) await requireEntite(ctx, f.entiteId);
    const nomClean = args.nom.trim();
    if (!nomClean) throw new ConvexError("Le nom du fournisseur est obligatoire.");

    const telAvecIndicatif = avecIndicatif(args.telephone.trim());
    const errTel = erreurTelephone(telAvecIndicatif);
    if (errTel) throw new ConvexError(errTel);

    await ctx.db.patch(args.id, {
      nom: nomClean,
      telephone: telAvecIndicatif,
      ville: args.ville?.trim() || undefined,
      email: args.email?.trim() || undefined,
      categories: args.categories,
      ...(args.actif !== undefined ? { actif: args.actif } : {}),
    });
  },
});

export const toggleActif = mutation({
  args: { id: v.id("fournisseurs") },
  handler: async (ctx, { id }) => {
    await requireDroit(ctx, "/commandes", "faire");
    const f = await ctx.db.get(id);
    if (!f) throw new ConvexError("Fournisseur introuvable.");
    if (f.entiteId) await requireEntite(ctx, f.entiteId);
    await ctx.db.patch(id, { actif: !f.actif });
    return !f.actif;
  },
});

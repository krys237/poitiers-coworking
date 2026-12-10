import { query, mutation, internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { requireDroit, requireEntite, requireEntiteSiFournie, verifierAppartenanceEntite } from "./lib/authz";
import { prochaineReference } from "./lib/scopeEntite";
import { comparer, totalCommande, normaliserCleProduit } from "./lib/commandes";
import { notifier } from "./notifications";

const TYPE = v.union(v.literal("medicale"), v.literal("fourniture"), v.literal("reactifs_labo"));
const STATUT = v.union(
  v.literal("preparation"),
  v.literal("en_attente"),
  v.literal("validee"),
  v.literal("en_reception"),
  v.literal("en_litige"),
  v.literal("rejetee"),
  v.literal("livree"),
  v.literal("cloturee")
);
const LIGNE = v.object({
  produit: v.string(),
  dci: v.optional(v.string()),
  ancienneDate: v.optional(v.string()),
  ancienneQuantite: v.optional(v.number()),
  quantiteUtilisee: v.optional(v.number()),
  quantiteRestante: v.optional(v.number()),
  quantite: v.number(),
  prixUnitaire: v.number(),
});

// Transitions autorisées du workflow (4 jalons principaux + litige/rejet).
const TRANSITIONS: Record<string, string[]> = {
  preparation: ["en_attente"],
  en_attente: ["validee", "en_reception", "rejetee", "preparation"],
  validee: ["en_reception", "rejetee"],
  en_reception: ["livree", "cloturee", "en_litige"],
  en_litige: ["en_reception", "cloturee", "livree"],
  rejetee: ["preparation"],
  livree: ["cloturee", "en_litige"],
  cloturee: [],
};

// Commande précédente du même type (date antérieure, sinon créée avant le même jour).
function precedente(c: Doc<"commandes">, toutes: Doc<"commandes">[]) {
  return toutes
    .filter((x) => x.type === c.type && x._id !== c._id && (x.date < c.date || (x.date === c.date && x._creationTime < c._creationTime)))
    .sort((a, b) => b.date.localeCompare(a.date) || b._creationTime - a._creationTime)[0] ?? null;
}

export const liste = query({
  args: {
    entiteId: v.optional(v.id("entites")),
    type: v.optional(TYPE),
    fournisseurId: v.optional(v.id("fournisseurs")),
    statut: v.optional(STATUT),
  },
  handler: async (ctx, { entiteId, type, fournisseurId, statut }) => {
    await requireDroit(ctx, "/commandes");
    await requireEntiteSiFournie(ctx, entiteId);
    let rows: Doc<"commandes">[];
    if (entiteId) {
      rows = await ctx.db.query("commandes").withIndex("by_entite_date", (q) => q.eq("entiteId", entiteId)).order("desc").collect();
      if (type) rows = rows.filter((c) => c.type === type);
    } else if (type) {
      rows = await ctx.db.query("commandes").withIndex("by_type_date", (q) => q.eq("type", type)).order("desc").collect();
    } else {
      rows = await ctx.db.query("commandes").withIndex("by_date").order("desc").collect();
    }

    if (fournisseurId) {
      rows = rows.filter((c) => c.fournisseurId === fournisseurId);
    }
    if (statut) {
      rows = rows.filter((c) => c.statut === statut);
    }

    // Récupérer les fournisseurs pour enrichir l'affichage
    const fournisseurIds = Array.from(new Set(rows.map((r) => r.fournisseurId).filter(Boolean))) as any[];
    const fournisseursMap = new Map();
    for (const fId of fournisseurIds) {
      const f: any = await ctx.db.get(fId);
      if (f) fournisseursMap.set(fId, { _id: f._id, nom: f.nom, telephone: f.telephone });
    }

    return rows.map((c) => ({
      _id: c._id,
      reference: c.reference,
      type: c.type,
      libelle: c.libelle,
      date: c.date,
      demandeur: c.demandeur,
      service: c.service,
      statut: c.statut,
      total: totalCommande(c.lignes),
      nbLignes: c.lignes.length,
      nbCommentaires: c.commentaires.length,
      creeLe: c._creationTime,
      fournisseurId: c.fournisseurId,
      fournisseur: c.fournisseurId ? fournisseursMap.get(c.fournisseurId) ?? null : null,
      litige: c.litige ?? null,
      proformaRef: c.proformaRef ?? null,
    }));
  },
});

// Détail + comparaison automatique avec la commande précédente du même type.
export const detail = query({
  args: { entiteId: v.optional(v.id("entites")), commandeId: v.id("commandes") },
  handler: async (ctx, { entiteId, commandeId }) => {
    await requireDroit(ctx, "/commandes");
    await requireEntiteSiFournie(ctx, entiteId);
    const c = await ctx.db.get(commandeId);
    if (!c) return null;
    if (entiteId && c.entiteId && String(c.entiteId) !== String(entiteId)) return null;
    if (c.entiteId) await requireEntite(ctx, c.entiteId);
    const entiteScope = entiteId ?? c.entiteId;
    const toutes = entiteScope
      ? (await ctx.db.query("commandes").withIndex("by_entite_date", (q) => q.eq("entiteId", entiteScope)).collect()).filter((x) => x.type === c.type)
      : await ctx.db.query("commandes").withIndex("by_type", (q) => q.eq("type", c.type)).collect();
    const prev = precedente(c, toutes);
    const validePar = c.validePar ? await ctx.db.get(c.validePar) : null;
    const fournisseur: any = c.fournisseurId ? await ctx.db.get(c.fournisseurId) : null;

    return {
      ...c,
      total: totalCommande(c.lignes),
      validateur: validePar?.nom ?? validePar?.email ?? null,
      fournisseur: fournisseur ? { _id: fournisseur._id, nom: fournisseur.nom, telephone: fournisseur.telephone, ville: fournisseur.ville } : null,
      precedente: prev ? { _id: prev._id, reference: prev.reference, date: prev.date, total: totalCommande(prev.lignes) } : null,
      comparaison: prev ? comparer(prev.lignes, c.lignes) : null,
    };
  },
});

// Récupère les derniers achats par produit pour alimenter le registre (Option 1).
// Si la base est vierge ou un produit n'a aucun antécédent, la liste retournée ne le contiendra pas (Option 3 : saisie libre initiale).
export const derniersAchats = query({
  args: {
    entiteId: v.optional(v.id("entites")),
    type: v.optional(TYPE),
    saufCommandeId: v.optional(v.id("commandes")),
    dateMax: v.optional(v.string()),
  },
  handler: async (ctx, { entiteId, type, saufCommandeId, dateMax }) => {
    await requireDroit(ctx, "/commandes");
    await requireEntiteSiFournie(ctx, entiteId);
    let orders: Doc<"commandes">[];
    if (entiteId) {
      orders = await ctx.db
        .query("commandes")
        .withIndex("by_entite_date", (q) => q.eq("entiteId", entiteId))
        .order("desc")
        .collect();
      if (type) orders = orders.filter((c) => c.type === type);
    } else if (type) {
      orders = await ctx.db
        .query("commandes")
        .withIndex("by_type_date", (q) => q.eq("type", type))
        .order("desc")
        .collect();
    } else {
      orders = await ctx.db
        .query("commandes")
        .withIndex("by_date")
        .order("desc")
        .collect();
    }

    const seen = new Set<string>();
    const result: {
      cle: string;
      produit: string;
      date: string;
      quantite: number;
      prixUnitaire: number;
      reference: string;
      commandeId: string;
    }[] = [];

    for (const c of orders) {
      if (saufCommandeId && c._id === saufCommandeId) continue;
      if (c.statut === "rejetee") continue;
      if (dateMax && c.date > dateMax) continue;

      for (const l of c.lignes) {
        if (!l.produit) continue;
        const cle = normaliserCleProduit(l.produit);
        if (!cle || seen.has(cle)) continue;

        seen.add(cle);
        result.push({
          cle,
          produit: l.produit,
          date: c.date,
          quantite: l.quantite,
          prixUnitaire: l.prixUnitaire,
          reference: c.reference,
          commandeId: c._id,
        });
      }
    }

    return result;
  },
});

export const creer = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    type: TYPE,
    fournisseurId: v.optional(v.id("fournisseurs")),
    libelle: v.optional(v.string()),
    date: v.string(),
    demandeur: v.string(),
    service: v.optional(v.string()),
    serviceId: v.optional(v.id("services")),
    statut: v.optional(STATUT),
    lignes: v.array(LIGNE),
    commentaire: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    await requireEntiteSiFournie(ctx, a.entiteId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date)) throw new ConvexError("Date au format AAAA-MM-JJ.");

    // Recherche des antécédents d'achats dans les commandes antérieures non rejetées
    const commandesPrecedentes = a.entiteId
      ? (await ctx.db.query("commandes").withIndex("by_entite_date", (q) => q.eq("entiteId", a.entiteId)).order("desc").collect()).filter((c) => c.type === a.type)
      : await ctx.db
          .query("commandes")
          .withIndex("by_type_date", (q) => q.eq("type", a.type))
          .order("desc")
          .collect();

    const antecedentsMap = new Map<string, { date: string; quantite: number; prixUnitaire: number; reference: string }>();
    for (const cp of commandesPrecedentes) {
      if (cp.statut === "rejetee") continue;
      for (const lp of cp.lignes) {
        if (!lp.produit) continue;
        const cle = normaliserCleProduit(lp.produit);
        if (cle && !antecedentsMap.has(cle)) {
          antecedentsMap.set(cle, {
            date: cp.date,
            quantite: lp.quantite,
            prixUnitaire: lp.prixUnitaire,
            reference: cp.reference,
          });
        }
      }
    }

    const lignes = a.lignes
      .map((l) => {
        const prod = l.produit.trim();
        const cle = normaliserCleProduit(prod);
        const ant = antecedentsMap.get(cle);

        // Si antécédent en base (Option 1) : verrouille sur la commande précédente
        // Si aucun antécédent (Option 3 / démarrage à froid) : conserve les saisies manuelles
        const ancDate = ant ? ant.date : (l.ancienneDate || undefined);
        const ancQte = ant ? ant.quantite : l.ancienneQuantite;

        let qUtil = l.quantiteUtilisee;
        let qRest = l.quantiteRestante;
        if (ancQte !== undefined && ancQte > 0) {
          if (qRest !== undefined) {
            qUtil = Math.max(0, ancQte - qRest);
          } else if (qUtil !== undefined) {
            qRest = Math.max(0, ancQte - qUtil);
          }
        }

        return {
          ...l,
          produit: prod,
          dci: l.dci?.trim() || undefined,
          ancienneDate: ancDate,
          ancienneQuantite: ancQte,
          quantiteUtilisee: qUtil,
          quantiteRestante: qRest,
        };
      })
      .filter((l) => l.produit);

    if (!lignes.length) throw new ConvexError("Au moins une ligne de produit est requise.");
    if (lignes.some((l) => !(l.quantite > 0) || l.prixUnitaire < 0)) throw new ConvexError("Quantités > 0 et prix ≥ 0 requis.");
    const annee = +a.date.slice(0, 4);
    const existantes = a.entiteId
      ? await ctx.db
          .query("commandes")
          .withIndex("by_entite_date", (q) => q.eq("entiteId", a.entiteId).gte("date", `${annee}-01-01`).lte("date", `${annee}-12-31`))
          .collect()
      : await ctx.db
          .query("commandes")
          .withIndex("by_date", (q) => q.gte("date", `${annee}-01-01`).lte("date", `${annee}-12-31`))
          .collect();
    // Numérotation par société et par année (reprise sur la plus haute séquence existante).
    const ref = prochaineReference(existantes.map((c) => c.reference), "CMD", annee);
    const auteur = user.nom ?? user.email;
    const initialStatut = a.statut ?? "preparation";

    const id = await ctx.db.insert("commandes", {
      entiteId: a.entiteId,
      reference: ref,
      type: a.type,
      fournisseurId: a.fournisseurId,
      libelle: a.libelle?.trim() || undefined,
      date: a.date,
      demandeur: a.demandeur.trim() || auteur,
      service: a.service?.trim() || (a.serviceId ? (await ctx.db.get(a.serviceId))?.nom : undefined),
      serviceId: a.serviceId,
      statut: initialStatut,
      lignes,
      creePar: user._id,
      commentaires: a.commentaire?.trim() ? [{ auteur, texte: a.commentaire.trim(), date: new Date().toISOString() }] : [],
    });
    return { id, reference: ref, total: totalCommande(lignes) };
  },
});

export const modifier = mutation({
  args: {
    commandeId: v.id("commandes"),
    type: v.optional(TYPE),
    fournisseurId: v.optional(v.id("fournisseurs")),
    libelle: v.optional(v.string()),
    date: v.string(),
    demandeur: v.string(),
    service: v.optional(v.string()),
    lignes: v.array(LIGNE),
    commentaire: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    const c = await ctx.db.get(a.commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    if (a.fournisseurId) {
      const f = await ctx.db.get(a.fournisseurId);
      if (!f) throw new ConvexError("Fournisseur introuvable.");
      if (c.entiteId && f.entiteId && String(f.entiteId) !== String(c.entiteId)) {
        throw new ConvexError(`Le fournisseur « ${f.nom} » appartient à une autre société.`);
      }
    }
    if (c.statut !== "preparation" && c.statut !== "rejetee") {
      throw new ConvexError(`Seul un bon au statut "Préparation" (ou "Rejeté") peut être modifié. Ce bon est actuellement "${c.statut}".`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date)) throw new ConvexError("Date au format AAAA-MM-JJ.");

    const typeFinal = a.type ?? c.type;
    const commandesPrecedentes = c.entiteId
      ? (await ctx.db
          .query("commandes")
          .withIndex("by_entite_date", (q) => q.eq("entiteId", c.entiteId))
          .order("desc")
          .collect()).filter((cp) => cp.type === typeFinal)
      : await ctx.db
          .query("commandes")
          .withIndex("by_type_date", (q) => q.eq("type", typeFinal))
          .order("desc")
          .collect();

    const antecedentsMap = new Map<string, { date: string; quantite: number; prixUnitaire: number; reference: string }>();
    for (const cp of commandesPrecedentes) {
      if (cp._id === a.commandeId) continue; // Exclure ce bon en cours de modification
      if (cp.statut === "rejetee") continue;
      for (const lp of cp.lignes) {
        if (!lp.produit) continue;
        const cle = normaliserCleProduit(lp.produit);
        if (cle && !antecedentsMap.has(cle)) {
          antecedentsMap.set(cle, {
            date: cp.date,
            quantite: lp.quantite,
            prixUnitaire: lp.prixUnitaire,
            reference: cp.reference,
          });
        }
      }
    }

    const lignes = a.lignes
      .map((l) => {
        const prod = l.produit.trim();
        const cle = normaliserCleProduit(prod);
        const ant = antecedentsMap.get(cle);

        // Si antécédent en base (Option 1) : verrouille sur la commande précédente
        // Si aucun antécédent (Option 3 / démarrage à froid) : conserve les saisies manuelles
        const ancDate = ant ? ant.date : (l.ancienneDate || undefined);
        const ancQte = ant ? ant.quantite : l.ancienneQuantite;

        let qUtil = l.quantiteUtilisee;
        let qRest = l.quantiteRestante;
        if (ancQte !== undefined && ancQte > 0) {
          if (qRest !== undefined) {
            qUtil = Math.max(0, ancQte - qRest);
          } else if (qUtil !== undefined) {
            qRest = Math.max(0, ancQte - qUtil);
          }
        }

        return {
          ...l,
          produit: prod,
          dci: l.dci?.trim() || undefined,
          ancienneDate: ancDate,
          ancienneQuantite: ancQte,
          quantiteUtilisee: qUtil,
          quantiteRestante: qRest,
        };
      })
      .filter((l) => l.produit);

    if (!lignes.length) throw new ConvexError("Au moins une ligne de produit est requise.");
    if (lignes.some((l) => !(l.quantite > 0) || l.prixUnitaire < 0)) {
      throw new ConvexError("Quantités > 0 et prix ≥ 0 requis.");
    }
    const maintenant = new Date().toISOString();
    const auteur = user.nom ?? user.email;
    const commentaires = a.commentaire?.trim()
      ? [...c.commentaires, { auteur, texte: a.commentaire.trim(), date: maintenant }]
      : c.commentaires;

    await ctx.db.patch(a.commandeId, {
      ...(a.type ? { type: a.type } : {}),
      fournisseurId: a.fournisseurId,
      libelle: a.libelle?.trim() || undefined,
      date: a.date,
      demandeur: a.demandeur.trim() || auteur,
      service: a.service?.trim() || undefined,
      lignes,
      commentaires,
    });
    return { id: c._id, reference: c.reference, total: totalCommande(lignes) };
  },
});

export const supprimer = mutation({
  args: { commandeId: v.id("commandes") },
  handler: async (ctx, { commandeId }) => {
    await requireDroit(ctx, "/commandes", "faire");
    const c = await ctx.db.get(commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    if (c.statut !== "preparation" && c.statut !== "rejetee") {
      throw new ConvexError(`Seul un bon au statut "Préparation" (ou "Rejeté") peut être supprimé.`);
    }
    await ctx.db.delete(commandeId);
  },
});

export const changerStatut = mutation({
  args: {
    commandeId: v.id("commandes"),
    statut: STATUT,
    commentaire: v.optional(v.string()),
    proformaRef: v.optional(v.string()),
  },
  handler: async (ctx, { commandeId, statut, commentaire, proformaRef }) => {
    const user = await (statut === "validee" || statut === "rejetee"
      ? requireDroit(ctx, "/commandes/validation", "faire")
      : requireDroit(ctx, "/commandes", "faire"));
    const c = await ctx.db.get(commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    const transitionsPossibles = TRANSITIONS[c.statut] ?? [];
    if (!transitionsPossibles.includes(statut)) {
      throw new ConvexError(`Transition ${c.statut} → ${statut} non autorisée.`);
    }
    if (statut === "rejetee" && !commentaire?.trim()) throw new ConvexError("Un motif de rejet est requis.");
    const maintenant = new Date().toISOString();
    const auteur = user.nom ?? user.email;
    const commentaires = commentaire?.trim()
      ? [...c.commentaires, { auteur, texte: commentaire.trim(), date: maintenant }]
      : c.commentaires;

    await ctx.db.patch(commandeId, {
      statut,
      commentaires,
      ...(statut === "validee" || statut === "rejetee"
        ? { validePar: user._id, valideLe: maintenant, proformaRef: proformaRef || `PRO-${c.reference}` }
        : {}),
      ...(statut === "livree" || statut === "cloturee" ? { livreLe: maintenant } : {}),
    });

    const typeNotif =
      statut === "en_attente" ? "commande_soumise" :
      statut === "validee"    ? "commande_validee" :
      statut === "rejetee"    ? "commande_rejetee" : null;
    if (typeNotif) {
      await notifier(ctx, {
        entiteId: c.entiteId,
        type: typeNotif,
        acteurId: user._id,
        acteurNom: auteur,
        proprietaireId: c.creePar,
        serviceId: c.serviceId,
        serviceNom: c.service,
        objet: { table: "commandes", id: commandeId, reference: c.reference },
        lien: `/commandes?ref=${c.reference}`,
        rendu: { reference: c.reference, acteurNom: auteur, libelle: c.libelle, motif: commentaire?.trim() },
      });
    }
  },
});

export const commenter = mutation({
  args: { commandeId: v.id("commandes"), texte: v.string() },
  handler: async (ctx, { commandeId, texte }) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    const c = await ctx.db.get(commandeId);
    if (!c || !texte.trim()) return;
    await verifierAppartenanceEntite(ctx, c.entiteId);
    const auteur = user.nom ?? user.email;
    await ctx.db.patch(commandeId, { commentaires: [...c.commentaires, { auteur, texte: texte.trim(), date: new Date().toISOString() }] });
    await notifier(ctx, {
      entiteId: c.entiteId,
      type: "commande_commentaire",
      acteurId: user._id,
      acteurNom: auteur,
      proprietaireId: c.creePar,
      objet: { table: "commandes", id: commandeId, reference: c.reference },
      lien: `/commandes?ref=${c.reference}`,
      rendu: { reference: c.reference, acteurNom: auteur, extrait: texte.trim().slice(0, 120) },
    });
  },
});

export const signalerLitige = mutation({
  args: {
    commandeId: v.id("commandes"),
    motif: v.union(
      v.literal("peremption"),
      v.literal("quantite_insuffisante"),
      v.literal("manquant"),
      v.literal("avarie"),
      v.literal("autre")
    ),
    description: v.string(),
  },
  handler: async (ctx, { commandeId, motif, description }) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    const c = await ctx.db.get(commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    if (c.statut !== "en_reception" && c.statut !== "livree") {
      throw new ConvexError("Un litige ne peut être signalé que sur une commande en cours de réception.");
    }
    const maintenant = new Date().toISOString();
    const auteur = user.nom ?? user.email;
    const motifLabels: Record<string, string> = {
      peremption: "Date de péremption courte ou dépassée",
      quantite_insuffisante: "Quantité insuffisante",
      manquant: "Article(s) manquant(s)",
      avarie: "Avarie / Casse / Non-conformité emballage",
      autre: "Autre litige",
    };
    const tag = motifLabels[motif] ?? motif;
    const commentaireLitige = `⚠️ LITIGE SIGNALÉ [${tag}] : ${description.trim()}`;

    await ctx.db.patch(commandeId, {
      statut: "en_litige",
      litige: {
        type: motif,
        description: description.trim(),
        resolu: false,
        dateSignalement: maintenant,
      },
      commentaires: [
        ...c.commentaires,
        { auteur, texte: commentaireLitige, date: maintenant },
      ],
    });
    await notifier(ctx, {
      entiteId: c.entiteId,
      type: "commande_litige",
      acteurId: user._id,
      acteurNom: auteur,
      proprietaireId: c.creePar,
      serviceId: c.serviceId,
      serviceNom: c.service,
      objet: { table: "commandes", id: commandeId, reference: c.reference },
      lien: `/commandes?ref=${c.reference}`,
      rendu: { reference: c.reference, acteurNom: auteur, motif: description.trim() },
    });
  },
});

export const resoudreLitigeEtCloturer = mutation({
  args: {
    commandeId: v.id("commandes"),
    commentaire: v.optional(v.string()),
  },
  handler: async (ctx, { commandeId, commentaire }) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    const c = await ctx.db.get(commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    if (c.statut !== "en_litige") {
      throw new ConvexError("Cette commande n'est pas en litige.");
    }
    const maintenant = new Date().toISOString();
    const auteur = user.nom ?? user.email;
    const noteResolution = commentaire?.trim()
      ? `✅ LITIGE RÉSOLU & COMMANDE CLÔTURÉE : ${commentaire.trim()}`
      : `✅ LITIGE RÉSOLU & COMMANDE CLÔTURÉE par ${auteur}`;

    await ctx.db.patch(commandeId, {
      statut: "cloturee",
      livreLe: maintenant,
      litige: c.litige
        ? {
            ...c.litige,
            resolu: true,
            dateResolution: maintenant,
          }
        : undefined,
      commentaires: [
        ...c.commentaires,
        { auteur, texte: noteResolution, date: maintenant },
      ],
    });
  },
});

export const confirmerReceptionConforme = mutation({
  args: {
    commandeId: v.id("commandes"),
    commentaire: v.optional(v.string()),
  },
  handler: async (ctx, { commandeId, commentaire }) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    const c = await ctx.db.get(commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    const maintenant = new Date().toISOString();
    const auteur = user.nom ?? user.email;
    const note = commentaire?.trim()
      ? `📦 RÉCEPTION CONFORME (Sans litige) : ${commentaire.trim()}`
      : `📦 RÉCEPTION CONFORME (Sans litige) pointée par ${auteur}`;

    await ctx.db.patch(commandeId, {
      statut: "cloturee",
      livreLe: maintenant,
      commentaires: [
        ...c.commentaires,
        { auteur, texte: note, date: maintenant },
      ],
    });
  },
});


// ─────────────────────────────────────────────────────────────────────────────
// Changer le fournisseur d'un bon encore en préparation, d'un seul clic
//
// Demande du propriétaire du 02/12/2026. Jusqu'ici, corriger un fournisseur
// imposait d'ouvrir le mode édition du bon entier, qui repasse par `modifier` —
// et `modifier` RECALCULE les antécédents du registre. Sur un bon dont les
// anciennes quantités ont été saisies à la main (démarrage à froid), cela peut
// les remplacer par celles d'un antécédent en base. Changer un fournisseur ne
// doit rien coûter d'autre que le fournisseur : d'où cette mutation étroite,
// qui ne touche QUE `fournisseurId`.
//
// Le changement laisse une ligne dans le fil du bon : une réaffectation
// silencieuse d'un bon d'achat ne doit pas être possible.
// ─────────────────────────────────────────────────────────────────────────────
export const changerFournisseur = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    commandeId: v.id("commandes"),
    fournisseurId: v.optional(v.id("fournisseurs")),
  },
  handler: async (ctx, { entiteId, commandeId, fournisseurId }) => {
    const user = await requireDroit(ctx, "/commandes", "faire");
    await requireEntiteSiFournie(ctx, entiteId);

    const c = await ctx.db.get(commandeId);
    if (!c) throw new ConvexError("Commande introuvable.");
    if (entiteId && c.entiteId && c.entiteId !== entiteId) {
      throw new ConvexError("Ce bon n'appartient pas à la société sélectionnée.");
    }
    // Même règle, et même phrase, que `modifier` : un bon transmis ne se retouche plus.
    if (c.statut !== "preparation" && c.statut !== "rejetee") {
      throw new ConvexError(
        `Seul un bon au statut "Préparation" (ou "Rejeté") peut changer de fournisseur. Ce bon est actuellement "${c.statut}".`
      );
    }

    let nouveau: Doc<"fournisseurs"> | null = null;
    if (fournisseurId) {
      nouveau = await ctx.db.get(fournisseurId);
      if (!nouveau) throw new ConvexError("Fournisseur introuvable.");
      if (!nouveau.actif) throw new ConvexError(`Le fournisseur « ${nouveau.nom} » est désactivé.`);
      if (c.entiteId && nouveau.entiteId && nouveau.entiteId !== c.entiteId) {
        throw new ConvexError(`Le fournisseur « ${nouveau.nom} » appartient à une autre société.`);
      }
    }

    const ancien = c.fournisseurId ? await ctx.db.get(c.fournisseurId) : null;
    const memeFournisseur = (c.fournisseurId ?? null) === (fournisseurId ?? null);
    if (memeFournisseur) {
      return { reference: c.reference, ancien: ancien?.nom ?? null, nouveau: nouveau?.nom ?? null, inchange: true };
    }

    const nomAncien = ancien?.nom ?? "non spécifié";
    const nomNouveau = nouveau?.nom ?? "non spécifié";
    await ctx.db.patch(commandeId, {
      fournisseurId,
      commentaires: [
        ...c.commentaires,
        {
          auteur: user.nom ?? user.email ?? "—",
          texte: `Fournisseur : ${nomAncien} → ${nomNouveau}`,
          date: new Date().toISOString(),
        },
      ],
    });

    return { reference: c.reference, ancien: ancien?.nom ?? null, nouveau: nouveau?.nom ?? null, inchange: false };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Correction ponctuelle — trois bons de médicaments saisis en « Fournitures générales »
//
// Constat du propriétaire le 02/12/2026 : CMD-2026-038, 039 et 040 portent du
// glucose, de la ceftriaxone, de la gentamicine, du paracétamol et de la
// vitamine B, mais ont été créés dans la famille `fourniture`.
//
// Patron de `financier.corrigerImputationVisa` : on vérifie la valeur ATTENDUE
// avant d'écrire, et tout refus est motivé dans le compte rendu. Si quelqu'un a
// touché à un bon entre-temps, la mutation s'arrête sur ce bon au lieu
// d'écraser. Elle est donc rejouable sans risque.
//
// Seul `type` est touché. Ni le statut, ni les lignes, ni les antécédents saisis
// à la main : vérifié le 02/12, aucun des cinq produits n'existe dans la famille
// `medicale`, donc la bascule n'hérite d'aucun antécédent et pas un chiffre ne
// bouge. La référence `CMD-2026-NNN` est séquentielle par ANNÉE, pas par type :
// la numérotation reste intacte.
// ─────────────────────────────────────────────────────────────────────────────
const RECATEGORISATIONS = [
  { reference: "CMD-2026-038", typeAttendu: "fourniture", typeCible: "medicale" },
  { reference: "CMD-2026-039", typeAttendu: "fourniture", typeCible: "medicale" },
  { reference: "CMD-2026-040", typeAttendu: "fourniture", typeCible: "medicale" },
] as const;

export const recategoriserBonsMalClasses = internalMutation({
  args: {},
  handler: async (ctx) => {
    const faites: { reference: string; de: string; vers: string; produits: string[] }[] = [];
    const ignorees: { reference: string; raison: string }[] = [];

    for (const r of RECATEGORISATIONS) {
      // `.unique()` est écarté exprès : depuis le multi-société, la séquence de
      // référence est propre à chaque société, donc deux sociétés peuvent porter
      // la même référence. Un doublon doit être signalé, pas levé en exception.
      const trouves = await ctx.db
        .query("commandes")
        .withIndex("by_reference", (q) => q.eq("reference", r.reference))
        .collect();

      if (trouves.length === 0) {
        ignorees.push({ reference: r.reference, raison: "bon introuvable" });
        continue;
      }
      if (trouves.length > 1) {
        ignorees.push({
          reference: r.reference,
          raison: `${trouves.length} bons portent cette référence (sociétés distinctes) — correction refusée, à désigner par identifiant`,
        });
        continue;
      }

      const c = trouves[0];
      if (c.type === r.typeCible) {
        ignorees.push({ reference: r.reference, raison: `déjà en « ${r.typeCible} » — correction sans objet` });
        continue;
      }
      if (c.type !== r.typeAttendu) {
        ignorees.push({
          reference: r.reference,
          raison: `type « ${c.type} », attendu « ${r.typeAttendu} » — modifié depuis le constat, correction refusée`,
        });
        continue;
      }
      if (c.statut !== "preparation") {
        ignorees.push({
          reference: r.reference,
          raison: `statut « ${c.statut} », attendu « preparation » — le bon a avancé, correction refusée`,
        });
        continue;
      }

      await ctx.db.patch(c._id, {
        type: r.typeCible,
        commentaires: [
          ...c.commentaires,
          {
            auteur: "Correction technique",
            texte: `Catégorie corrigée : Fournitures générales → Pharmacie & Médicaments (demande du propriétaire du 02/12/2026).`,
            date: new Date().toISOString(),
          },
        ],
      });
      faites.push({
        reference: r.reference,
        de: r.typeAttendu,
        vers: r.typeCible,
        produits: c.lignes.map((l) => l.produit),
      });
    }

    return { faites, ignorees };
  },
});

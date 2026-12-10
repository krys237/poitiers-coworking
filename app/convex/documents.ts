import { query, mutation, internalQuery, internalMutation, QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { getCurrentUser, requireDroit, requireEntite, requireEntiteSiFournie, droitsDuMembre, lireConfidentiel } from "./lib/authz";
import { atteintEntite, type AccesEntite } from "./lib/perimetre";
import { canView, canDownload, NIVEAU, LIBELLE, Role } from "./rbac";
import { Doc, Id } from "./_generated/dataModel";
import { notifier } from "./notifications";

const MODE = v.union(v.literal("ia"), v.literal("heuristique"), v.literal("manuel"));

// Accès à un document : nominatif s'il a des destinataires (eux + le déposant, niveau ignoré), sinon par
// niveau / confidentialité (rbac.canView, canDownload).
type DocAcces = Doc<"documents">;
const estNominatif = (d: DocAcces) => (d.destinataires?.length ?? 0) > 0;
const estDestinataire = (d: DocAcces, moi: Id<"users">) => String(d.uploadedBy) === String(moi) || (d.destinataires ?? []).some((x) => String(x) === String(moi));
const peutVoir = (d: DocAcces, me: Doc<"users">, conf: boolean) => (estNominatif(d) ? estDestinataire(d, me._id) : canView(me.role as Role, d, conf));
const peutTelecharger = (d: DocAcces, me: Doc<"users">, conf: boolean) => (estNominatif(d) ? estDestinataire(d, me._id) : canDownload(me.role as Role, d, conf));

/**
 * Le périmètre d'un document est celui qu'il PORTE, jamais celui que le client annonce.
 *
 * Posé le 07/12/2026, quand une seconde entité est apparue en production. `liste` et `deposer`
 * étaient cloisonnées, mais `obtenirUrl`, `apercuUrl` et `supprimer` recevaient un identifiant de
 * document et ne regardaient que le NIVEAU du membre. L'exposition était indirecte — il faut
 * connaître l'identifiant, normalement obtenu par `liste`, elle-même cloisonnée — mais un contrôle
 * d'accès ne doit pas reposer sur la difficulté de devinner une clé.
 *
 * Un document sans `entiteId` (tout l'historique d'avant le chantier) reste accessible comme avant :
 * la tolérance disparaîtra le jour où `entiteId` deviendra obligatoire au schéma.
 */
async function requirePerimetreDuDocument(ctx: QueryCtx | any, d: DocAcces) {
  if (d.entiteId) await requireEntite(ctx, d.entiteId);
}

export const genererUploadUrl = mutation({
  args: {},
  handler: async (ctx) => { await requireDroit(ctx, "/documents", "faire"); return await ctx.storage.generateUploadUrl(); },
});

export const deposer = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    fichierId: v.id("_storage"), nomFichier: v.string(), taille: v.number(), typeMime: v.string(),
    titre: v.string(), description: v.optional(v.string()), categorie: v.optional(v.string()),
    niveauVisible: v.number(), niveauTelechargement: v.number(), confidentiel: v.boolean(),
    codeAcces: v.optional(v.string()), modeMeta: MODE,
    destinataires: v.optional(v.array(v.id("users"))),
  },
  handler: async (ctx, a) => {
    const me = await requireDroit(ctx, "/documents", "faire");
    await requireEntiteSiFournie(ctx, a.entiteId);
    for (const id of a.destinataires ?? []) {
      const u = await ctx.db.get(id);
      if (!u || !u.isActive || u.enAttente) throw new ConvexError("Un destinataire choisi n'est pas un membre actif.");
    }
    if (a.destinataires && !a.destinataires.length) a.destinataires = undefined;
    if (!a.titre.trim()) throw new ConvexError("Titre requis.");
    if (a.confidentiel && !(await droitsDuMembre(ctx, me))["/documents/confidentiels"].faire) throw new ConvexError("Vous n'avez pas le droit de déposer un document confidentiel.");
    const id = await ctx.db.insert("documents", {
      ...a, titre: a.titre.trim(), codeAcces: a.codeAcces?.trim() || undefined,
      uploadedBy: me._id, deposeLe: new Date().toISOString(),
    });
    if (a.destinataires?.length) {
      const auteur = me.nom ?? me.email;
      await notifier(ctx, {
        entiteId: a.entiteId,
        type: "document_adresse",
        acteurId: me._id,
        acteurNom: auteur,
        destinatairesExplicites: a.destinataires,
        objet: { table: "documents", id },
        lien: "/documents",
        rendu: { acteurNom: auteur, libelle: a.titre.trim() },
      });
    }
    return id;
  },
});

// Liste filtrée par l'ACCÈS PAR OBJET du membre courant (niveau, confidentiel). Jamais d'URL ici.
export const liste = query({
  args: { entiteId: v.optional(v.id("entites")), recherche: v.optional(v.string()), categorie: v.optional(v.string()) },
  handler: async (ctx, { entiteId, recherche, categorie }) => {
    const me = await requireDroit(ctx, "/documents");
    await requireEntiteSiFournie(ctx, entiteId);
    const role = me.role as Role;
    const conf = await lireConfidentiel(ctx, me);
    const tous = entiteId
      ? await ctx.db
          .query("documents")
          .withIndex("by_entite_deposeLe", (q) => q.eq("entiteId", entiteId))
          .order("desc")
          .collect()
      : await ctx.db.query("documents").collect();
    const q = (recherche ?? "").trim().toLowerCase();
    const visibles = tous.filter((d) => peutVoir(d, me, conf));
    const users = new Map<string, string>();
    const out = [];
    for (const d of visibles.sort((a, b) => b.deposeLe.localeCompare(a.deposeLe))) {
      if (categorie && (d.categorie ?? "Divers") !== categorie) continue;
      if (q && !`${d.titre} ${d.description ?? ""} ${d.categorie ?? ""} ${d.nomFichier}`.toLowerCase().includes(q)) continue;
      if (!users.has(String(d.uploadedBy))) { const u = await ctx.db.get(d.uploadedBy); users.set(String(d.uploadedBy), u?.nom ?? u?.email ?? "?"); }
      out.push({
        _id: d._id, titre: d.titre, description: d.description, categorie: d.categorie ?? "Divers", nomFichier: d.nomFichier,
        taille: d.taille, typeMime: d.typeMime, deposeLe: d.deposeLe, deposePar: users.get(String(d.uploadedBy)),
        niveauVisible: d.niveauVisible, niveauTelechargement: d.niveauTelechargement, confidentiel: d.confidentiel,
        codeRequis: !!d.codeAcces, telechargeable: peutTelecharger(d, me, conf), modeMeta: d.modeMeta,
        destinataires: estNominatif(d) ? await nomsDe(ctx, d.destinataires!) : null,
        pourMoi: estNominatif(d) && String(d.uploadedBy) !== String(me._id),
      });
    }
    return { documents: out, categories: [...new Set(visibles.map((d) => d.categorie ?? "Divers"))].sort(), monNiveau: NIVEAU[role], deposeConfidentiel: (await droitsDuMembre(ctx, me))["/documents/confidentiels"].faire };
  },
});

// L'URL n'est délivrée qu'après contrôle du niveau de téléchargement ET du code d'accès (s'il existe).
export const obtenirUrl = mutation({
  args: { documentId: v.id("documents"), code: v.optional(v.string()) },
  handler: async (ctx, { documentId, code }) => {
    const me = await requireDroit(ctx, "/documents");
    const d = await ctx.db.get(documentId);
    if (!d) throw new ConvexError("Document introuvable.");
    await requirePerimetreDuDocument(ctx, d);
    const conf = await lireConfidentiel(ctx, me);
    if (!peutVoir(d, me, conf)) throw new ConvexError("Document introuvable.");
    if (!peutTelecharger(d, me, conf)) throw new ConvexError("Téléchargement réservé à un niveau supérieur.");
    if (d.codeAcces && d.codeAcces !== (code ?? "").trim()) throw new ConvexError("Code d'accès incorrect.");
    const url = await ctx.storage.getUrl(d.fichierId);
    if (!url) throw new ConvexError("Fichier indisponible.");
    return { url, nomFichier: d.nomFichier };
  },
});

// Aperçu en lecture seule : dès qu'on a le droit de VOIR le document (le téléchargement, lui, peut
// rester réservé à un niveau supérieur). Le code d'accès s'applique de la même façon.
export const apercuUrl = mutation({
  args: { documentId: v.id("documents"), code: v.optional(v.string()) },
  handler: async (ctx, { documentId, code }) => {
    const me = await requireDroit(ctx, "/documents");
    const d = await ctx.db.get(documentId);
    if (!d) throw new ConvexError("Document introuvable.");
    await requirePerimetreDuDocument(ctx, d);
    if (!peutVoir(d, me, await lireConfidentiel(ctx, me))) throw new ConvexError("Document introuvable.");
    if (d.codeAcces && d.codeAcces !== (code ?? "").trim()) throw new ConvexError("Code d'accès incorrect.");
    const url = await ctx.storage.getUrl(d.fichierId);
    if (!url) throw new ConvexError("Fichier indisponible.");
    return { url, nomFichier: d.nomFichier, typeMime: d.typeMime, titre: d.titre };
  },
});

export const supprimer = mutation({
  args: { documentId: v.id("documents") },
  handler: async (ctx, { documentId }) => {
    const me = await requireDroit(ctx, "/documents", "faire");
    const d = await ctx.db.get(documentId);
    if (!d) return;
    await requirePerimetreDuDocument(ctx, d);
    if (d.uploadedBy !== me._id && NIVEAU[me.role as Role] < 7) throw new ConvexError("Seul le déposant ou le DG peut supprimer.");
    await ctx.storage.delete(d.fichierId);
    await ctx.db.delete(documentId);
  },
});

// Utilisé par le seed.
export const deposerInterne = internalMutation({
  args: {
    fichierId: v.id("_storage"), nomFichier: v.string(), taille: v.number(), typeMime: v.string(),
    titre: v.string(), description: v.optional(v.string()), categorie: v.optional(v.string()),
    niveauVisible: v.number(), niveauTelechargement: v.number(), confidentiel: v.boolean(),
    codeAcces: v.optional(v.string()), uploadedBy: v.id("users"),
  },
  handler: async (ctx, a) => {
    const existe = (await ctx.db.query("documents").collect()).find((d) => d.titre === a.titre);
    if (existe) { await ctx.storage.delete(a.fichierId); return { cree: false }; }
    await ctx.db.insert("documents", { ...a, modeMeta: "manuel", deposeLe: new Date().toISOString() });
    return { cree: true };
  },
});

// Garde-fou pour l'extraction IA (action Node) : exige un membre actif, et refuse qu'un fichier
// DÉJÀ rattaché à un document soit relu par quelqu'un qui n'a pas le droit de voir ce document
// (sans ce contrôle, un `_storage` id suffirait à extraire le texte d'une pièce confidentielle).
// Un fichier tout juste téléversé n'a pas encore de ligne `documents` : l'accès est alors accordé.
export const controleAccesFichier = internalQuery({
  args: { fichierId: v.id("_storage") },
  handler: async (ctx, { fichierId }) => {
    const me = await requireDroit(ctx, "/documents");
    const doc = await ctx.db.query("documents").withIndex("by_fichier", (q) => q.eq("fichierId", fichierId)).first();
    if (doc) {
      await requirePerimetreDuDocument(ctx, doc);
      if (!peutVoir(doc, me, await lireConfidentiel(ctx, me))) throw new ConvexError("Accès refusé : ce document ne vous est pas visible.");
    }
    return { userId: me._id };
  },
});

export const utilisateurDev = query({
  args: {},
  handler: async (ctx) => (await getCurrentUser(ctx))?._id ?? null,
});

async function nomsDe(ctx: QueryCtx, ids: Id<"users">[]) {
  const out: string[] = [];
  for (const id of ids) { const u = await ctx.db.get(id); out.push(u?.nom ?? u?.email ?? "?"); }
  return out;
}

// Destinataires possibles d'un dépôt : les membres actifs (nom et rôle, rien d'autre).
// Les destinataires proposés sont bornés à la société fournie : sans ce filtre, l'écran de dépôt
// révélait la LISTE DES MEMBRES d'une autre société — le plus direct des quatre trous relevés le
// 07/12/2026. Sans société (écran pas encore câblé), comportement d'avant, comme partout ailleurs.
export const destinatairesPossibles = query({
  args: { entiteId: v.optional(v.id("entites")) },
  handler: async (ctx, { entiteId }) => {
    const me = await requireDroit(ctx, "/documents", "faire");
    await requireEntiteSiFournie(ctx, entiteId);

    const tous = await ctx.db.query("users").collect();
    let candidats = tous.filter(
      (u) => u.isActive && !u.enAttente && String(u._id) !== String(me._id) && u.role !== "super_admin",
    );

    if (entiteId) {
      const entites = (await ctx.db.query("entites").collect()).map((e) => ({
        entiteId: String(e._id), nom: e.nom, actif: e.actif, ordre: e.ordre,
      }));
      const parMembre = new Map<string, AccesEntite[]>();
      for (const a of await ctx.db.query("accesEntites").collect()) {
        const k = String(a.membreId);
        if (!parMembre.has(k)) parMembre.set(k, []);
        parMembre.get(k)!.push({ entiteId: String(a.entiteId), role: a.role, droitsPerso: a.droitsPerso, actif: a.actif });
      }
      // `atteintEntite` couvre les deux implicites : le DG et le super administrateur atteignent
      // toute entité sans ligne d'accès, et restent donc proposables partout.
      candidats = candidats.filter((u) =>
        atteintEntite(
          { role: u.role as Role, entitePrincipaleId: u.entitePrincipaleId ? String(u.entitePrincipaleId) : undefined },
          parMembre.get(String(u._id)) ?? [],
          entites,
          String(entiteId),
        ),
      );
    }

    return candidats
      .map((u) => ({ _id: u._id, nom: u.nom ?? u.email, role: LIBELLE[u.role as Role] }))
      .sort((a, b) => a.nom.localeCompare(b.nom));
  },
});

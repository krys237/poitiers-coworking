import { query, mutation, internalQuery, internalMutation, type MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, requireLevel, requireEntite, requireEntiteSiFournie, PENDING_PREFIX, DEV_BYPASS, requireDroit, droitsDuMembre } from "./lib/authz";
import { droitsEffectifsDansEntite, resoudreContexteEntite } from "./lib/tenant";
import { journaliser } from "./lib/journal";
import { LIBELLE, NIVEAU, Role, peutAttribuer, peutModifierMembre, MODULE_PAR_CLE, estVerrouille, normaliser, type Action } from "./rbac";
import { normaliserTelephone, erreurTelephone } from "./lib/telephone";
import { emailTechnique } from "./lib/motDePasse";

const ROLE = v.union(
  v.literal("employe"), v.literal("chef_equipe"), v.literal("comptable"), v.literal("gestionnaire_rh"),
  v.literal("da1"), v.literal("dg"), v.literal("super_admin"), v.literal("auditeur_externe")
);
const SOCIETE = v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"));

// Le membre courant, enrichi de son libellé de rôle et de son niveau.
// `enAttente` distingue un compte créé mais pas encore autorisé (l'interface doit afficher
// un écran d'attente, pas le menu) ; `modeDev` signale que le bypass de développement est
// actif sur ce déploiement — à faire remonter visuellement, c'est un mode non sécurisé.
export const me = query({
  args: { entiteId: v.optional(v.id("entites")) },
  handler: async (ctx, { entiteId }) => {
    const u = await getCurrentUser(ctx);
    if (!u) return null;
    const roleGlobal = u.role as Role;
    const niveauGlobal = NIVEAU[roleGlobal];
    if (entiteId) {
      const res = await droitsEffectifsDansEntite(ctx, u, entiteId);
      if (res) {
        return {
          ...u,
          role: res.roleEntite,
          roleLibelle: LIBELLE[res.roleEntite],
          niveau: NIVEAU[res.roleEntite],
          roleGlobal,
          niveauGlobal,
          enAttente: u.enAttente === true,
          doitChangerMotDePasse: u.doitChangerMotDePasse === true,
          modeDev: DEV_BYPASS && u.tokenIdentifier === "dev:dg",
          droits: res.droits,
        };
      }
    }
    return {
      ...u,
      roleLibelle: LIBELLE[roleGlobal],
      niveau: niveauGlobal,
      roleGlobal,
      niveauGlobal,
      enAttente: u.enAttente === true,
      doitChangerMotDePasse: u.doitChangerMotDePasse === true,
      modeDev: DEV_BYPASS && u.tokenIdentifier === "dev:dg",
      // Droits effectifs VOIR / FAIRE par module : l'interface masque ce que le serveur refuserait.
      droits: await droitsDuMembre(ctx, u),
    };
  },
});

// Liste (DG) : rôle lisible, niveau, origine du compte (dev / démo / en attente de rattachement / OIDC).
export const liste = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/membres");
    const rows = await ctx.db.query("users").collect();
    return rows.map((u) => ({
      ...u, roleLibelle: LIBELLE[u.role as Role], niveau: NIVEAU[u.role as Role],
      enAttente: u.enAttente === true,
      // Un compte sans `tokenIdentifier` a été créé par Convex Auth : c'est le cas nominal.
      // Les jetons restants sont hérités (pré-provisionnement, jeux de démo, bypass dev).
      origine: u.enAttente ? "attente"
        : !u.tokenIdentifier ? "compte"
        : u.tokenIdentifier.startsWith(PENDING_PREFIX) ? "pending"
        : u.tokenIdentifier.startsWith("demo:") ? "demo"
        : u.tokenIdentifier.startsWith("dev:") ? "dev"
        : "autre",
    })).sort((a, b) => (a.nom ?? a.email).localeCompare(b.nom ?? b.email));
  },
});

// Téléphone : indicatif obligatoire (journal des décisions, 21/09/2026), format compact, unique.
async function telephoneValide(ctx: Parameters<typeof requireLevel>[0], brut: string | undefined, saufId?: any): Promise<string | undefined> {
  if (!brut || !brut.trim()) return undefined;
  const err = erreurTelephone(brut);
  if (err) throw new ConvexError(err);
  const phone = normaliserTelephone(brut)!;
  const autre = await ctx.db.query("users").withIndex("phone", (q) => q.eq("phone", phone)).first();
  if (autre && String(autre._id) !== String(saufId)) throw new ConvexError(`Ce numéro est déjà attribué à ${autre.nom ?? autre.email}.`);
  return phone;
}

// Connexion par téléphone : le compte Convex Auth est indexé par e-mail, l'écran de connexion
// traduit donc le numéro saisi en e-mail avant d'appeler `signIn`. Requête publique : elle ne
// renvoie l'e-mail que pour un numéro EXACT d'un compte actif — compromis accepté pour un outil
// interne aux comptes pré-provisionnés (journal des décisions, 21/09/2026).
export const emailPourIdentifiant = query({
  args: { identifiant: v.string() },
  handler: async (ctx, { identifiant }) => {
    const s = identifiant.trim().toLowerCase();
    if (s.includes("@")) return s;
    const phone = normaliserTelephone(s);
    if (!phone) return null;
    const u = await ctx.db.query("users").withIndex("phone", (q) => q.eq("phone", phone)).first();
    return u && u.isActive ? u.email : null;
  },
});

// Garde-fou : on ne peut ni désactiver ni rétrograder le dernier DG actif.
async function verifierDernierDg(ctx: Parameters<typeof requireLevel>[0], cible: { _id: any; role: string; isActive: boolean }, patch: { role?: string; isActive?: boolean }) {
  const perdDg = cible.role === "dg" && cible.isActive && ((patch.role !== undefined && patch.role !== "dg") || patch.isActive === false);
  if (!perdDg) return;
  const autres = (await ctx.db.query("users").collect()).filter((u) => u.role === "dg" && u.isActive && u._id !== cible._id);
  if (autres.length === 0) throw new ConvexError("Impossible : ce membre est le dernier Directeur Général actif.");
}

/** Résout la société principale d'un nouveau membre : demandée (vérifiée) → celle de l'auteur → 1ère entité active. */
async function resoudreEntitePrincipale(
  ctx: MutationCtx,
  auteur: Doc<"users">,
  demandee?: Id<"entites">,
): Promise<Id<"entites"> | undefined> {
  if (demandee) {
    const ent = await ctx.db.get(demandee);
    if (!ent) throw new ConvexError("Société principale introuvable.");
    await requireEntite(ctx, demandee);
    return demandee;
  }
  if (auteur.entitePrincipaleId) return auteur.entitePrincipaleId;
  const premiere = await ctx.db
    .query("entites")
    .withIndex("by_actif_ordre", (q) => q.eq("actif", true))
    .first();
  return premiere?._id;
}

export const modifier = mutation({
  args: {
    userId: v.id("users"), role: v.optional(ROLE), poste: v.optional(v.string()), departement: v.optional(v.string()),
    societe: v.optional(SOCIETE), codeAcces: v.optional(v.string()), nom: v.optional(v.string()), isActive: v.optional(v.boolean()),
    phone: v.optional(v.string()),
    entitePrincipaleId: v.optional(v.id("entites")),
    // Fiche employé liée (« Mes bulletins ») ; null = retirer le lien.
    employeId: v.optional(v.union(v.id("employes"), v.null())),
    // Service du membre, pour router son compte rendu ; null = retirer le rattachement et
    // retomber sur celui de sa fiche employé s'il en a une (services.serviceDuMembre).
    serviceId: v.optional(v.union(v.id("services"), v.null())),
  },
  handler: async (ctx, { userId, employeId, serviceId, entitePrincipaleId, ...patch }) => {
    const me = await requireDroit(ctx, "/membres", "faire");
    const cible = await ctx.db.get(userId);
    if (!cible) throw new ConvexError("Membre introuvable.");
    if (patch.phone !== undefined) patch.phone = await telephoneValide(ctx, patch.phone, userId);
    // Nul ne touche à un membre placé au-dessus de lui, ni n'attribue un rôle au-dessus du sien :
    // un Directeur Général ne fabrique pas de super administrateur.
    if (!peutModifierMembre(me.role as Role, cible.role as Role)) throw new ConvexError(`Accès refusé : ${LIBELLE[cible.role as Role]} est au-dessus de votre niveau.`);
    if (patch.role !== undefined && !peutAttribuer(me.role as Role, patch.role as Role)) throw new ConvexError(`Accès refusé : vous ne pouvez pas attribuer le rôle ${LIBELLE[patch.role as Role]}.`);
    await verifierDernierDg(ctx, cible, patch);
    const propre = Object.fromEntries(Object.entries(patch).filter(([, val]) => val !== undefined));
    await ctx.db.patch(userId, propre);
    if (entitePrincipaleId !== undefined && String(entitePrincipaleId) !== String(cible.entitePrincipaleId ?? "")) {
      await requireLevel(ctx, 7);
      const ent = await ctx.db.get(entitePrincipaleId);
      if (!ent) throw new ConvexError("Société principale introuvable.");
      await ctx.db.patch(userId, { entitePrincipaleId });
      await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_modification", cible: cible.nom ?? cible.email, detail: `société principale : ${ent.nom}` });
    }
    if (serviceId !== undefined && String(serviceId ?? "") !== String(cible.serviceId ?? "")) {
      if (serviceId && !(await ctx.db.get(serviceId))) throw new ConvexError("Service introuvable.");
      await ctx.db.patch(userId, { serviceId: serviceId ?? undefined });
      const svc = serviceId ? await ctx.db.get(serviceId) : null;
      await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_modification", cible: cible.nom ?? cible.email, detail: svc ? `service : ${svc.nom}` : "service retiré" });
    }
    if (employeId !== undefined && String(employeId ?? "") !== String(cible.employeId ?? "")) {
      if (employeId && !(await ctx.db.get(employeId))) throw new ConvexError("Fiche employé introuvable.");
      await ctx.db.patch(userId, { employeId: employeId ?? undefined });
      const emp = employeId ? await ctx.db.get(employeId) : null;
      await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_modification", cible: cible.nom ?? cible.email, detail: emp ? `fiche employé liée : ${emp.nom} (${emp.matricule})` : "fiche employé déliée" });
    }
    const qui = cible.nom ?? cible.email;
    // Autorisation d'une inscription spontanée : l'activation lève le drapeau d'attente et
    // donne réellement accès (jusque-là, le compte avait une session mais aucun droit).
    if (patch.isActive === true && cible.enAttente) {
      await ctx.db.patch(userId, { enAttente: undefined });
      await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_autorisation", cible: qui, detail: `accès accordé · ${LIBELLE[(patch.role ?? cible.role) as Role]}` });
    }
    if (patch.role !== undefined && patch.role !== cible.role)
      await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_role", cible: qui, detail: `${LIBELLE[cible.role as Role]} → ${LIBELLE[patch.role as Role]}` });
    if (patch.isActive !== undefined && patch.isActive !== cible.isActive)
      await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_activation", cible: qui, detail: patch.isActive ? "activé" : "désactivé" });
    const autres = Object.keys(propre).filter((k) => k !== "role" && k !== "isActive");
    if (autres.length) await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_modification", cible: qui, detail: autres.join(", ") });
  },
});

// Création d'un membre (décision du 13/10/2026) : la ligne est créée avec son rôle, puis l'action
// `compte.creerMembre` lui ouvre aussitôt un compte au mot de passe provisoire (lib/motDePasse.ts), à
// changer à la première connexion. L'identifiant de connexion est le téléphone ou l'e-mail ; sans e-mail,
// une adresse technique dérivée du numéro indexe le compte. (L'ancien jeton "pending:<email>" ne sert
// plus qu'aux lignes créées avant cette date — auth.ts les rattache toujours.)
export const creer = mutation({
  args: { email: v.optional(v.string()), nom: v.optional(v.string()), role: ROLE, poste: v.optional(v.string()), departement: v.optional(v.string()), societe: v.optional(SOCIETE), codeAcces: v.optional(v.string()), phone: v.optional(v.string()), employeId: v.optional(v.id("employes")), entitePrincipaleId: v.optional(v.id("entites")) },
  handler: async (ctx, a): Promise<{ id: Id<"users">; email: string }> => {
    const me = await requireDroit(ctx, "/membres", "faire");
    if (!peutAttribuer(me.role as Role, a.role as Role)) throw new ConvexError(`Accès refusé : vous ne pouvez pas attribuer le rôle ${LIBELLE[a.role as Role]}.`);
    const phone = await telephoneValide(ctx, a.phone);
    const saisi = (a.email ?? "").trim().toLowerCase();
    if (!saisi && !phone) throw new ConvexError("Un e-mail ou un numéro de téléphone est requis : c'est l'identifiant de connexion.");
    const email = saisi || emailTechnique(phone!);
    if (saisi && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(saisi)) throw new ConvexError("Adresse e-mail invalide.");
    if (await ctx.db.query("users").withIndex("email", (q) => q.eq("email", email)).first()) throw new ConvexError(saisi ? "Un membre existe déjà avec cet e-mail." : "Un membre existe déjà avec ce numéro.");
    const entitePrincipaleId = await resoudreEntitePrincipale(ctx, me, a.entitePrincipaleId);
    const id = await ctx.db.insert("users", { email, nom: a.nom?.trim() || undefined, role: a.role, poste: a.poste || undefined, departement: a.departement || undefined, societe: a.societe, codeAcces: a.codeAcces || undefined, phone, employeId: a.employeId, entitePrincipaleId, isActive: true, doitChangerMotDePasse: true });
    await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_creation", cible: a.nom?.trim() || email, detail: `${LIBELLE[a.role as Role]} · mot de passe provisoire${saisi ? "" : " · identifiant : téléphone"}` });
    return { id, email };
  },
});

// Comptes de connexion rattachés aux fiches employés (écran Employés : colonne « Compte »).
export const comptesParEmploye = query({
  args: { entiteId: v.optional(v.id("entites")) },
  handler: async (ctx, { entiteId }) => {
    await requireDroit(ctx, "/membres");
    await requireEntiteSiFournie(ctx, entiteId);
    let employesEntite: Set<string> | null = null;
    if (entiteId) {
      const emps = await ctx.db
        .query("employes")
        .withIndex("by_entite_matricule", (q) => q.eq("entiteId", entiteId))
        .collect();
      employesEntite = new Set(emps.map((e) => String(e._id)));
    }
    const rows = await ctx.db.query("users").collect();
    const out: Record<string, { userId: Id<"users">; nom: string; phone?: string; isActive: boolean; provisoire: boolean }> = {};
    for (const u of rows) {
      if (!u.employeId) continue;
      if (employesEntite && !employesEntite.has(String(u.employeId))) continue;
      out[String(u.employeId)] = {
        userId: u._id,
        nom: u.nom ?? u.email,
        phone: u.phone,
        isActive: u.isActive,
        provisoire: u.doitChangerMotDePasse === true,
      };
    }
    return out;
  },
});

// Ce qu'il faut pour ouvrir un compte à une fiche employé (action compte.creerCompteEmploye).
export const pourCompteEmploye = internalQuery({
  args: { employeId: v.id("employes") },
  handler: async (ctx, { employeId }) => {
    await requireDroit(ctx, "/membres", "faire");
    const e = await ctx.db.get(employeId);
    if (!e) throw new ConvexError("Fiche employé introuvable.");
    const deja = (await ctx.db.query("users").collect()).find((u) => String(u.employeId) === String(employeId));
    if (deja) throw new ConvexError(`${e.nom} a déjà un compte (${deja.nom ?? deja.email}).`);
    if (!e.whatsapp && !e.email) throw new ConvexError("Renseignez d'abord un numéro WhatsApp ou un e-mail sur la fiche : c'est l'identifiant de connexion.");
    return { nom: e.nom, email: e.email?.trim() || undefined, phone: e.whatsapp, societe: e.societe, poste: e.fonction, entitePrincipaleId: e.entiteId };
  },
});

// Réinitialisation d'un mot de passe (action compte.reinitialiser) : droit dédié, borné au niveau de l'auteur.
export const pourReinitialisation = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const me = await requireDroit(ctx, "/membres/mot-de-passe", "faire");
    const cible = await ctx.db.get(userId);
    if (!cible) throw new ConvexError("Membre introuvable.");
    if (String(cible._id) === String(me._id)) throw new ConvexError("Changez votre propre mot de passe depuis « Mon compte ».");
    if (!peutModifierMembre(me.role as Role, cible.role as Role)) throw new ConvexError(`Accès refusé : ${LIBELLE[cible.role as Role]} est au-dessus de votre niveau.`);
    return { email: cible.email, nom: cible.nom ?? cible.email, auteurId: me._id };
  },
});

// Pose ou lève le drapeau « mot de passe provisoire » et journalise (appelé par compte.ts).
export const marquerMotDePasse = internalMutation({
  args: { userId: v.id("users"), provisoire: v.boolean(), auteurId: v.optional(v.id("users")) },
  handler: async (ctx, { userId, provisoire, auteurId }) => {
    const cible = await ctx.db.get(userId);
    if (!cible) throw new ConvexError("Membre introuvable.");
    await ctx.db.patch(userId, { doitChangerMotDePasse: provisoire ? true : undefined });
    const auteur = auteurId ? await ctx.db.get(auteurId) : cible;
    await journaliser(ctx, {
      auteurId: auteur?._id, auteurNom: auteur?.nom ?? auteur?.email, cible: cible.nom ?? cible.email,
      action: provisoire ? "membre_mot_de_passe" : "mot_de_passe_modifie",
      detail: provisoire ? "mot de passe provisoire remis · sessions fermées · à changer à la connexion" : "nouveau mot de passe choisi par le membre",
    });
  },
});

// Contrôle d'accès pour les ACTIONS (qui n'ont pas `ctx.db`) : l'identité est propagée
// par `ctx.runQuery`, donc `requireLevel` s'applique normalement ici.
// Usage : `await ctx.runQuery(internal.users.verifierNiveau, { min: 7 })`.
export const verifierNiveau = internalQuery({
  args: { min: v.number() },
  handler: async (ctx, { min }) => {
    const u = await requireLevel(ctx, min);
    return { userId: u._id, nom: u.nom ?? u.email, role: u.role };
  },
});

// Même chose, par droit de module (rbac.MODULES) plutôt que par niveau.
export const verifierDroit = internalQuery({
  args: {
    module: v.string(),
    action: v.union(v.literal("voir"), v.literal("faire")),
    entiteId: v.optional(v.id("entites")),
  },
  handler: async (ctx, { module, action, entiteId }) => {
    if (entiteId) {
      const tenant = await resoudreContexteEntite(ctx, entiteId);
      const u = tenant.requireDroit(module, action as Action);
      return { userId: u._id, nom: u.nom ?? u.email, role: tenant.roleEntite };
    }
    const u = await requireDroit(ctx, module, action as Action);
    return { userId: u._id, nom: u.nom ?? u.email, role: u.role };
  },
});

// Exceptions individuelles aux droits du rôle (Paramètres → Rôles & accès). `droits` remplace
// toutes les exceptions du membre ; une liste vide le ramène aux droits de son rôle.
export const modifierDroitsPerso = mutation({
  args: { userId: v.id("users"), droits: v.array(v.object({ module: v.string(), voir: v.boolean(), faire: v.boolean() })) },
  handler: async (ctx, { userId, droits }) => {
    const me = await requireDroit(ctx, "/parametres", "faire");
    const cible = await ctx.db.get(userId);
    if (!cible) throw new ConvexError("Membre introuvable.");
    if (!peutModifierMembre(me.role as Role, cible.role as Role)) throw new ConvexError(`Accès refusé : ${LIBELLE[cible.role as Role]} est au-dessus de votre niveau.`);
    const propres = droits.flatMap((d) => {
      const m = MODULE_PAR_CLE[d.module];
      if (!m) throw new ConvexError(`Module inconnu : ${d.module}`);
      return estVerrouille(cible.role as Role, d.module) ? [] : [{ module: d.module, ...normaliser(m, d) }];
    });
    await ctx.db.patch(userId, { droitsPerso: propres.length ? propres : undefined });
    await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_droits", cible: cible.nom ?? cible.email,
      detail: propres.length ? propres.map((d) => `${MODULE_PAR_CLE[d.module].libelle} : ${d.faire ? "voir + faire" : d.voir ? "voir" : "aucun"}`).join(" · ") : "retour aux droits du rôle" });
  },
});

// Porte de secours (interne, CLI admin uniquement : `npx convex run users:restaurerRole '{"tokenIdentifier":"dev:dg","role":"dg"}'`).
// Sert si plus aucun DG actif ne peut se connecter (rétrogradation par erreur, compte désactivé…).
export const restaurerRole = internalMutation({
  args: { tokenIdentifier: v.string(), role: ROLE, isActive: v.optional(v.boolean()) },
  handler: async (ctx, { tokenIdentifier, role, isActive }) => {
    const u = await ctx.db.query("users").withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier)).unique();
    if (!u) throw new ConvexError("Membre introuvable.");
    await ctx.db.patch(u._id, { role, isActive: isActive ?? true });
    await journaliser(ctx, { action: "membre_role", cible: u.nom ?? u.email, detail: `${LIBELLE[u.role as Role]} → ${LIBELLE[role as Role]} (restauration CLI)` });
    return { nom: u.nom ?? u.email, role };
  },
});

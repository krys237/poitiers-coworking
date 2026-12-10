import { ConvexError } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { QueryCtx, MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import { atteintEntite } from "./perimetre";
import { NIVEAU, Role, droitsEffectifs, type Action, type Droits } from "../rbac";

// Mode développement : si AUTH_DEV_BYPASS=true (variable d'env Convex) et qu'aucune session
// Convex Auth n'est ouverte, on agit comme le membre DG marqué "dev".
// ⚠️ À RETIRER EN PRODUCTION : tant qu'elle est active, toute personne ayant le lien est DG.
// `users.me` expose `modeDev` pour que l'interface puisse l'afficher en évidence.
export const DEV_BYPASS = process.env.AUTH_DEV_BYPASS === "true";
export const DEV_TOKEN = "dev:dg";
// Membres pré-provisionnés par e-mail (Gestion des membres) : le jeton "pending:<email>" est
// retiré à la première connexion, quand `auth.createOrUpdateUser` rattache la ligne au compte.
export const PENDING_PREFIX = "pending:";

type Ctx = QueryCtx | MutationCtx;

async function parToken(ctx: Ctx, token: string) {
  return await ctx.db.query("users").withIndex("by_token", (q) => q.eq("tokenIdentifier", token)).unique();
}

// Récupère le membre courant. Depuis P1, l'identité vient de Convex Auth : l'_id de la session
// EST l'_id de la ligne `users` (la table métier sert de table d'identité — voir schema.ts),
// donc plus aucune résolution par jeton n'est nécessaire pour un compte réel.
// Le rattachement des membres pré-provisionnés a migré dans `auth.ts` (createOrUpdateUser).
export async function getCurrentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const userId = await getAuthUserId(ctx);
  if (userId) return await ctx.db.get(userId);
  if (!DEV_BYPASS) return null;
  return await parToken(ctx, DEV_TOKEN);
}

// Messages distincts : l'interface doit pouvoir différencier « pas connecté », « en attente
// de validation » et « désactivé » — trois situations qui appellent trois réponses différentes.
function verifierCompte(user: Doc<"users"> | null) {
  if (!user) throw new ConvexError("Non authentifié.");
  if (user.enAttente) throw new ConvexError("Compte en attente d'autorisation : un Directeur Général doit valider votre accès.");
  if (!user.isActive) throw new ConvexError("Compte désactivé. Contactez le Directeur Général.");
  return user;
}

// Exige un niveau minimum ; lève une erreur sinon.
export async function requireLevel(ctx: Ctx, min: number) {
  const user = verifierCompte(await getCurrentUser(ctx));
  if (NIVEAU[user.role as Role] < min) throw new ConvexError("Accès refusé : niveau insuffisant.");
  return user;
}

// Droits effectifs d'un membre : défaut de son rôle, surcharges du directeur, exceptions personnelles.
export async function droitsDuMembre(ctx: Ctx, user: Doc<"users">): Promise<Droits> {
  const p = await ctx.db.query("parametresEntreprise").first();
  return droitsEffectifs(user.role as Role, p?.droitsRoles ?? [], user.droitsPerso ?? []);
}

// Le membre lit-il les documents confidentiels ? (droit « Documents confidentiels », VOIR)
export async function lireConfidentiel(ctx: Ctx, user: Doc<"users">): Promise<boolean> {
  return (await droitsDuMembre(ctx, user))["/documents/confidentiels"].voir;
}

// Exige le droit VOIR ou FAIRE sur un module (clé de rbac.MODULES) ; lève une erreur sinon.
export async function requireDroit(ctx: Ctx, module: string, action: Action = "voir") {
  return await requireUnDesDroits(ctx, [module], action);
}

// Variante pour une donnée partagée par plusieurs écrans : un seul des modules suffit.
export async function requireUnDesDroits(ctx: Ctx, modules: string[], action: Action = "voir") {
  const user = verifierCompte(await getCurrentUser(ctx));
  const d = await droitsDuMembre(ctx, user);
  if (!modules.some((m) => d[m]?.[action])) throw new ConvexError(action === "voir" ? "Accès refusé : ce module ne vous est pas ouvert." : "Accès refusé : vous pouvez consulter ce module, pas y agir.");
  return user;
}

// Amorçage d'un déploiement neuf : tant que PERSONNE ne peut se connecter, la fonction est ouverte
// (c'est elle qui crée le premier compte) ; dès qu'un identifiant de connexion existe, le niveau est
// exigé normalement. Réservé aux fonctions d'initialisation (seed) — jamais sur une fonction métier.
//
// Le test porte sur `authAccounts` et non sur `users`, et ce n'est pas un détail : `seed:initialiser`
// crée un membre « dev » identifié par un jeton, SANS identifiant de connexion. Tester l'existence
// d'un membre concluait donc que l'amorçage était terminé sur un déploiement où aucune porte d'entrée
// n'existait, et exigeait un DG authentifié que personne ne pouvait être. C'est ce qui a verrouillé
// la recette le 22/10/2026, après la fermeture de `seed:initialiserAdmin`. La garde se referme
// maintenant dès la première connexion possible, ce qui est le vrai signal de fin d'amorçage.
export async function requireLevelOuAmorcage(ctx: Ctx, min: number) {
  const compte = await ctx.db.query("authAccounts").first();
  if (!compte) return null;
  return await requireLevel(ctx, min);
}

// Module Audit : cloisonné par défaut (auditeur externe, DG), ajustable comme tout module.
export async function requireAudit(ctx: Ctx, action: Action = "voir") {
  return await requireDroit(ctx, "/audit", action);
}

// ---------------------------------------------------------------------------
// Périmètre multi-société
// ---------------------------------------------------------------------------

/**
 * Vérifie que le membre courant **atteint réellement** cette entité, et la rend.
 *
 * C'est LA primitive de sécurité du multi-société, et le seul endroit où cette vérification
 * vit. Toute requête ou mutation qui reçoit un `entiteId` du client doit l'appeler : le client
 * PROPOSE une société, le serveur la VÉRIFIE. Un sélecteur d'écran n'est qu'une préférence
 * d'affichage, et `localStorage` se modifie à la main dans n'importe quel navigateur.
 *
 * Ne pas la contourner, ne pas la recopier, ne pas « optimiser » en lisant `accesEntites`
 * directement : la règle de périmètre vit dans `lib/perimetre.ts` et a ses tests.
 */
export async function requireEntite(ctx: Ctx, entiteId: Id<"entites">) {
  const user = verifierCompte(await getCurrentUser(ctx));
  const entites = await ctx.db.query("entites").collect();
  const acces = await ctx.db
    .query("accesEntites")
    .withIndex("by_membre", (q) => q.eq("membreId", user._id))
    .collect();
  const atteint = atteintEntite(
    { role: user.role as Role, entitePrincipaleId: user.entitePrincipaleId ? String(user.entitePrincipaleId) : undefined },
    acces.map((a) => ({ entiteId: String(a.entiteId), role: a.role, droitsPerso: a.droitsPerso, actif: a.actif })),
    entites.map((e) => ({ entiteId: String(e._id), nom: e.nom, actif: e.actif, ordre: e.ordre })),
    String(entiteId),
  );
  if (!atteint) {
    const e = entites.find((x) => String(x._id) === String(entiteId));
    throw new ConvexError(`Accès refusé : vous n'avez pas accès à « ${e?.nom ?? "cette société"} ».`);
  }
  return user;
}

/**
 * Le même contrôle, mais sur une entité OPTIONNELLE — la forme de la transition.
 *
 * Tant que les écrans ne passent pas tous leur société, une requête peut en recevoir aucune :
 * elle se comporte alors comme avant le chantier, sans filtrer. Dès qu'une société est fournie,
 * elle est vérifiée. **Cette tolérance est temporaire** : elle disparaît le jour où `entiteId`
 * devient obligatoire au schéma, et ce jour-là une requête sans société sera refusée.
 */
export async function requireEntiteSiFournie(ctx: Ctx, entiteId: Id<"entites"> | undefined) {
  if (!entiteId) return null;
  return await requireEntite(ctx, entiteId);
}

export async function verifierAppartenanceEntite(
  ctx: Ctx,
  docEntiteId: Id<"entites"> | undefined,
  entiteAttendue?: Id<"entites">,
) {
  if (entiteAttendue && docEntiteId && String(docEntiteId) !== String(entiteAttendue)) {
    throw new ConvexError("Cet enregistrement appartient à une autre société.");
  }
  if (docEntiteId) {
    return await requireEntite(ctx, docEntiteId);
  }
  if (entiteAttendue) {
    return await requireEntite(ctx, entiteAttendue);
  }
  return null;
}

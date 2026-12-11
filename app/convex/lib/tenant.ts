// Socle d'isolation multi-société (Option A) : middleware + Row-Level Security (convex-helpers).
//
// Équivalent Convex du `TenantMiddleware` + `TenantAwareManager` + `TenantViewMixin` :
//  1. Exige `entiteId: v.id("entites")` sur chaque query/mutation scopée ;
//  2. Vérifie l'utilisateur actif, son accès réel à l'entité (`atteintEntite`),
//     son rôle effectif dans CETTE entité (`roleDansEntite`) et ses droits croisés avec
//     `entites.modulesActifs` (`droitsDansEntite`) ;
//  3. Enveloppe `ctx.db` avec `wrapDatabaseReader` / `wrapDatabaseWriter` pour garantir
//     mécaniquement qu'aucune lecture, insertion, modification ou suppression sur les 30 tables
//     scopées ne peut franchir la frontière d'`entiteId` (anti-IDOR).

import { ConvexError, v } from "convex/values";
import { customQuery, customMutation } from "convex-helpers/server/customFunctions";
import { wrapDatabaseReader, wrapDatabaseWriter, type Rules } from "convex-helpers/server/rowLevelSecurity";
import { query, mutation, type QueryCtx, type MutationCtx } from "../_generated/server";
import type { DataModel, Doc, Id } from "../_generated/dataModel";
import { getCurrentUser } from "./authz";
import {
  atteintEntite,
  droitsDansEntite as droitsDansEntitePerimetre,
  roleDansEntite,
  type AccesEntite,
  type EntiteBrute,
  type MembrePerimetre,
} from "./perimetre";
import { droitsDansEntite as droitsDansEntiteModules } from "./modulesEntite";
import type { Action, Droits, Role } from "../rbac";

export const TABLES_SCOPEES_TENANT = [
  "employes",
  "rattachements",
  "saisiesMensuelles",
  "primesCharges",
  "bulletins",
  "envois",
  "cloturesPaie",
  "absences",
  "rubriquesPaie",
  "journeesFinancieres",
  "cloturesFinancieres",
  "verrousFinanciers",
  "documents",
  "commandes",
  "fournisseurs",
  "interventions",
  "comptesRendus",
  "statsCaisse",
  "primesMedecins",
  "rapportsAudit",
  "tickets",
  "actes",
  "retenuesMedecins", "medecins", "honorairesMois", "cloturesHonoraires",
  "services",
  "fonctions",
  "journalActivite",
  "notifications",
  "envoisNotifications",
  "rappelsEmis",
  "penseBetes",
] as const;

type RlsRuleCtx = { entiteId: Id<"entites"> };

const rlsRules: Rules<RlsRuleCtx, DataModel> = Object.fromEntries(
  TABLES_SCOPEES_TENANT.map((table) => [
    table,
    {
      read: async ({ entiteId }: RlsRuleCtx, doc: { entiteId?: Id<"entites"> }) =>
        doc.entiteId !== undefined && String(doc.entiteId) === String(entiteId),
      insert: async ({ entiteId }: RlsRuleCtx, doc: { entiteId?: Id<"entites"> }) =>
        doc.entiteId !== undefined && String(doc.entiteId) === String(entiteId),
      modify: async ({ entiteId }: RlsRuleCtx, doc: { entiteId?: Id<"entites"> }) =>
        doc.entiteId !== undefined && String(doc.entiteId) === String(entiteId),
    },
  ]),
) as Rules<RlsRuleCtx, DataModel>;

function verifierCompteActif(user: Doc<"users"> | null): Doc<"users"> {
  if (!user) throw new ConvexError("Non authentifié.");
  if (user.enAttente) {
    throw new ConvexError("Compte en attente d'autorisation : un Directeur Général doit valider votre accès.");
  }
  if (!user.isActive) throw new ConvexError("Compte désactivé. Contactez le Directeur Général.");
  return user;
}

export async function droitsEffectifsDansEntite(
  ctx: QueryCtx | MutationCtx,
  user: Doc<"users">,
  entiteId: Id<"entites">,
): Promise<{
  entite: Doc<"entites">;
  roleEntite: Role;
  droits: Droits;
} | null> {
  const [entites, accesRows, params] = await Promise.all([
    ctx.db.query("entites").collect(),
    ctx.db
      .query("accesEntites")
      .withIndex("by_membre", (q) => q.eq("membreId", user._id))
      .collect(),
    ctx.db.query("parametresEntreprise").first(),
  ]);

  const entite = entites.find((e) => String(e._id) === String(entiteId));
  if (!entite) return null;

  const membre: MembrePerimetre = {
    role: user.role as Role,
    entitePrincipaleId: user.entitePrincipaleId ? String(user.entitePrincipaleId) : undefined,
  };
  const acces: AccesEntite[] = accesRows.map((a) => ({
    entiteId: String(a.entiteId),
    role: a.role,
    droitsPerso: a.droitsPerso,
    actif: a.actif,
  }));
  const entitesBrutes: EntiteBrute[] = entites.map((e) => ({
    entiteId: String(e._id),
    nom: e.nom,
    actif: e.actif,
    ordre: e.ordre,
  }));

  if (!atteintEntite(membre, acces, entitesBrutes, String(entiteId))) return null;

  const roleEntite =
    roleDansEntite(membre, acces, entitesBrutes, String(entiteId)) ?? (user.role as Role);
  const droitsPerimetre = droitsDansEntitePerimetre(
    membre,
    acces,
    entitesBrutes,
    String(entiteId),
    params?.droitsRoles ?? [],
    user.droitsPerso ?? [],
  );
  if (!droitsPerimetre) return null;

  const droits = droitsDansEntiteModules(droitsPerimetre, entite.modulesActifs) as Droits;
  if (user.role === "super_admin" && droitsPerimetre["/api-readme"]) {
    droits["/api-readme"] = droitsPerimetre["/api-readme"];
  }
  return { entite, roleEntite, droits };
}

export async function resoudreContexteEntite(
  ctx: QueryCtx | MutationCtx,
  entiteId: Id<"entites">,
) {
  const user = verifierCompteActif(await getCurrentUser(ctx));
  const res = await droitsEffectifsDansEntite(ctx, user, entiteId);
  if (!res) {
    const ent = await ctx.db.get(entiteId);
    throw new ConvexError(`Accès refusé : vous n'avez pas accès à « ${ent?.nom ?? "cette société"} ».`);
  }

  const { entite, roleEntite, droits } = res;

  const requireUnDesDroits = (modules: string[], action: Action = "voir") => {
    if (!modules.some((m) => droits[m]?.[action])) {
      throw new ConvexError(
        action === "voir"
          ? "Accès refusé : ce module ne vous est pas ouvert dans cette société."
          : "Accès refusé : vous pouvez consulter ce module, pas y agir.",
      );
    }
    return user;
  };

  const requireDroit = (module: string, action: Action = "voir") =>
    requireUnDesDroits([module], action);

  return {
    user,
    entite,
    entiteId,
    roleEntite,
    droits,
    requireDroit,
    requireUnDesDroits,
  };
}

export const entiteQuery = customQuery(query, {
  args: { entiteId: v.id("entites") },
  input: async (ctx, { entiteId }) => {
    const tenant = await resoudreContexteEntite(ctx, entiteId);
    const db = wrapDatabaseReader({ entiteId }, ctx.db, rlsRules, { defaultPolicy: "allow" });
    return {
      ctx: { ...tenant, db },
      args: {},
    };
  },
});

export const entiteMutation = customMutation(mutation, {
  args: { entiteId: v.id("entites") },
  input: async (ctx, { entiteId }) => {
    const tenant = await resoudreContexteEntite(ctx, entiteId);
    const db = wrapDatabaseWriter({ entiteId }, ctx.db, rlsRules, { defaultPolicy: "allow" });
    return {
      ctx: { ...tenant, db },
      args: {},
    };
  },
});

export async function identiteEntite(
  ctx: QueryCtx | MutationCtx,
  entiteId?: Id<"entites">,
) {
  const [params, ent] = await Promise.all([
    ctx.db.query("parametresEntreprise").first(),
    entiteId ? ctx.db.get(entiteId) : Promise.resolve(null),
  ]);
  const estPoitiers = !ent || ent.code.trim().toLowerCase() === "poitiers";
  const telParam = (params as { telephone?: string } | null)?.telephone;
  return {
    nom: ent?.raisonSociale || ent?.nom || (estPoitiers ? params?.nom : undefined) || "",
    nomCourt: ent?.nom || (estPoitiers ? params?.nom : undefined) || "",
    code: ent?.code,
    adresse: ent?.adresse ?? (estPoitiers ? params?.adresse : undefined),
    telephone: ent?.telephone ?? (estPoitiers ? telParam : undefined),
    niu: ent?.niu ?? (estPoitiers ? params?.niu : undefined),
    numeroCnps: ent?.numeroCnps ?? (estPoitiers ? params?.numeroCnps : undefined),
    registreCommerce: ent?.registreCommerce ?? (estPoitiers ? params?.registreCommerce : undefined),
    dirigeant: ent?.dirigeant ?? (estPoitiers ? params?.dirigeant : undefined),
    emailExpediteur: ent?.emailExpediteur ?? params?.emailExpediteur,
    couleurEntete: params?.couleurEntete,
    filigrane: params?.filigrane,
    responsableRH: params?.responsableRH,
    modeleCourrier: params?.modeleCourrier,
    societes: params?.societes,
  };
}

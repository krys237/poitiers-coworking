import { query, internalQuery, QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Doc } from "./_generated/dataModel";
import { requireDroit } from "./lib/authz";
import { identiteEntite } from "./lib/tenant";
import { statutDocument } from "./lib/immatriculation";
import { bulletinsPourPeriode } from "./lib/calculBulletins";
import { rattachementsEffectifs, type Societe } from "./lib/societes";

// Société demandée quand le salarié relève de plusieurs employeurs (lot R2 bis).
const SOCIETE_OPT = v.optional(v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC")));

// « Mes bulletins » (demande de M. GAMBOU, 28/09/2026) : un membre consulte et télécharge SES bulletins.
// Seuls les mois clôturés sont montrés : un bulletin provisoire peut encore changer.
// Le membre est relié à sa fiche employé par `users.employeId` (écran Membres) ; à défaut, par l'e-mail
// de la fiche employé identique à celui du compte.

async function employeDuMembre(ctx: QueryCtx, user: Doc<"users">): Promise<Doc<"employes"> | null> {
  if (user.employeId) return await ctx.db.get(user.employeId);
  const email = user.email.trim().toLowerCase();
  const tous = await ctx.db.query("employes").collect();
  return tous.find((e) => (e.email ?? "").trim().toLowerCase() === email) ?? null;
}

async function monBulletin(ctx: QueryCtx, periode: string, societe?: Societe) {
  const me = await requireDroit(ctx, "/mes-bulletins");
  const emp = await employeDuMembre(ctx, me);
  if (!emp) throw new ConvexError("Votre compte n'est relié à aucune fiche employé. Demandez à la Direction de faire le lien (écran Membres).");
  const figes = await ctx.db.query("bulletins").withIndex("by_employe_periode", (q) => q.eq("employeId", emp._id).eq("periode", periode)).collect();
  if (!figes.length) throw new ConvexError("Aucun bulletin validé pour ce mois.");
  const r = await bulletinsPourPeriode(ctx, periode, emp.entiteId);
  const miens = r.bulletins.filter((b) => String(b.employeId) === String(emp._id));
  const bulletin = (societe ? miens.find((b) => b.societe === societe) : undefined) ?? miens[0];
  if (!bulletin) throw new ConvexError("Aucun bulletin validé pour ce mois.");
  // Le refus est posé ICI et pas seulement à l'écran : masquer un bouton n'est pas une sécurité.
  // `monBulletin` sert la consultation ET le PDF — d'où le drapeau rendu au lieu d'un rejet sec,
  // la consultation restant autorisée.
  const statut = statutDocument(emp.immatriculeImpots);
  return { bulletin, entreprise: await identiteEntite(ctx, emp.entiteId), nom: emp.nom,
    societes: miens.map((b) => b.societe), statut };
}

/** Mes mois clôturés, du plus récent au plus ancien. */
export const liste = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireDroit(ctx, "/mes-bulletins");
    const emp = await employeDuMembre(ctx, me);
    if (!emp) return { employe: null, bulletins: [] };
    const figes = await ctx.db.query("bulletins").withIndex("by_employe_periode", (q) => q.eq("employeId", emp._id)).collect();
    const lignes = await ctx.db.query("rattachements").withIndex("by_employe", (q) => q.eq("employeId", emp._id)).collect();
    const societes = rattachementsEffectifs(emp, lignes).map((r) => r.societe);
    return {
      employe: { nom: emp.nom, matricule: emp.matricule, societe: emp.societe, societes,
        statut: statutDocument(emp.immatriculeImpots) },
      // Un bulletin par mois ET PAR SOCIÉTÉ : la clé de la liste est le couple, pas la période.
      bulletins: figes
        .map((b) => ({ cle: `${b.periode}:${b.societe}`, periode: b.periode, societe: b.societe, brut: b.brut, retenues: b.totalRetenues, net: b.net, genereLe: b.genereLe }))
        .sort((a, b) => b.periode.localeCompare(a.periode) || a.societe.localeCompare(b.societe)),
    };
  },
});

/** Un de mes bulletins, pour l'afficher. `societe` désigne l'employeur quand il y en a plusieurs. */
export const detail = query({
  args: { periode: v.string(), societe: SOCIETE_OPT },
  handler: async (ctx, { periode, societe }) => await monBulletin(ctx, periode, societe),
});

/** Même chose pour l'action PDF (l'identité est propagée par ctx.runQuery). */
export const pourPdf = internalQuery({
  args: { periode: v.string(), societe: SOCIETE_OPT },
  handler: async (ctx, { periode, societe }) => await monBulletin(ctx, periode, societe),
});

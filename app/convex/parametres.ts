import { query, mutation, internalQuery, QueryCtx, MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { requireLevel, DEV_BYPASS, requireDroit } from "./lib/authz";
import { journaliser } from "./lib/journal";
import { reglagesDe, validerReglages, type Reglages } from "./lib/reglages";
import { normaliserPoste, regleApplicable } from "./lib/fenetre";
import { serviceDuMembre } from "./services";
import { LIBELLE, MODULE_PAR_CLE, NIVEAU, celluleParDefaut, droitsEffectifs, estVerrouille, normaliser, type Role, type SurchargeRole } from "./rbac";
import { erreurIdentiteSociete } from "./lib/societes";
import { regleFenetrePosteV } from "./schema";

// Même convention que les autres modules : un validateur local, aligné sur `lib/societes.SOCIETES`.
const SOCIETE = v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"));

// Paramètres entreprise : singleton (première ligne). Apparaissent en en-tête/filigrane des PDF.
export const get = query({
  args: {},
  handler: async (ctx) => (await ctx.db.query("parametresEntreprise").first()) ?? null,
});

export const enregistrer = mutation({
  args: {
    nom: v.string(), adresse: v.string(), logoUrl: v.optional(v.string()),
    filigrane: v.optional(v.string()), couleurEntete: v.optional(v.string()),
    modeleCourrier: v.optional(v.string()), emailExpediteur: v.optional(v.string()),
    congesParMois: v.optional(v.number()),
    niu: v.optional(v.string()), numeroCnps: v.optional(v.string()), dirigeant: v.optional(v.string()), registreCommerce: v.optional(v.string()), responsableRH: v.optional(v.string()), jourPaiement: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const me = await requireDroit(ctx, "/parametres", "faire");
    const existant = await ctx.db.query("parametresEntreprise").first();
    if (existant) await ctx.db.patch(existant._id, args);
    else await ctx.db.insert("parametresEntreprise", args);
    await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "parametres_modification", cible: "entreprise", detail: Object.keys(args).join(", ") });
  },
});

/**
 * Identités juridiques par société (lot R11).
 *
 * SESAME, SOFINA et SGC sont des personnes morales distinctes : chacune a sa raison sociale, son
 * NIU, son N° CNPS, son dirigeant et son numéro de registre du commerce. Le DIPE lisait déjà ce
 * bloc (`dipe.declarantPourSociete`) mais RIEN ne l'écrivait — il restait vide, et toutes les
 * déclarations retombaient sur l'identité de l'entreprise. Cette mutation le rend renseignable.
 *
 * Un champ laissé vide n'est pas une valeur vide : il **reprend** celui de l'entreprise, ce que
 * `identitePourSociete` signale explicitement.
 */
export const enregistrerSocietes = mutation({
  args: {
    societes: v.array(v.object({
      societe: SOCIETE,
      raisonSociale: v.optional(v.string()),
      adresse: v.optional(v.string()),
      niu: v.optional(v.string()),
      numeroCnps: v.optional(v.string()),
      dirigeant: v.optional(v.string()),
      registreCommerce: v.optional(v.string()),
    })),
  },
  handler: async (ctx, { societes }) => {
    const me = await requireDroit(ctx, "/parametres", "faire");
    // Une société en double ferait dépendre l'identité de l'ordre du tableau.
    const retenues: typeof societes = [];
    for (const s of societes) {
      const erreur = erreurIdentiteSociete(s, retenues);
      if (erreur) throw new ConvexError(erreur);
      retenues.push(s);
    }
    // On ne garde que les lignes qui portent au moins une valeur : une ligne entièrement vide
    // équivaut à l'absence de ligne, et encombrerait le repli sur l'entreprise.
    const nettoyees = retenues
      .map((s) => ({
        societe: s.societe,
        ...Object.fromEntries(
          (["raisonSociale", "adresse", "niu", "numeroCnps", "dirigeant", "registreCommerce"] as const)
            .map((c) => [c, s[c]?.trim() || undefined]),
        ),
      }))
      .filter((s) => Object.entries(s).some(([c, v]) => c !== "societe" && v));

    const existant = await ctx.db.query("parametresEntreprise").first();
    if (!existant) throw new ConvexError("Renseignez d'abord les informations de l'entreprise.");
    await ctx.db.patch(existant._id, { societes: nettoyees as any });
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "parametres_modification",
      cible: "societes", detail: nettoyees.map((s) => s.societe).join(", ") || "aucune",
    });
  },
});

// Modèle de lettre + expéditeur (accessible dès le niveau RH, sans toucher aux autres paramètres).
export const modifierCourrier = mutation({
  args: { modeleCourrier: v.optional(v.string()), emailExpediteur: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireDroit(ctx, "/paie/courrier", "faire");
    const existant = await ctx.db.query("parametresEntreprise").first();
    if (!existant) throw new ConvexError("Paramètres entreprise non initialisés.");
    await ctx.db.patch(existant._id, args);
  },
});

// --- Réglages de fonctionnement (lib/reglages.ts) ---------------------------------------

/** Réglages effectifs, pour les fonctions serveur (défauts appliqués). */
export async function lireReglages(ctx: QueryCtx | MutationCtx): Promise<Reglages> {
  const p = await ctx.db.query("parametresEntreprise").first();
  return reglagesDe(p?.reglages);
}

// Version interne pour les actions ("use node"), qui n'ont pas ctx.db.
export const reglagesInternes = internalQuery({
  args: {},
  handler: async (ctx): Promise<Reglages> => await lireReglages(ctx),
});

// Postes réellement utilisés par les membres (écran Paramètres → Fonctionnement, Lot C2) : le
// champ « poste » d'une règle de fenêtre précharge CETTE liste plutôt qu'un référentiel écrit en
// dur — `users.poste` est un texte libre (voir lib/fenetre.normaliserPoste), il n'existe aucune
// liste fermée de postes à proposer à sa place.
/**
 * Tout ce qu'une fenêtre de dépôt peut viser (09/12/2026) : les membres actifs, les services, les
 * postes saisis et les rôles. Le propriétaire cherchait « Chef d'équipe » et ne le trouvait pas :
 * c'est un rôle, et la plupart des membres n'ont pas de poste renseigné.
 */
export const ciblesFenetres = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/parametres");
    const membres = (await ctx.db.query("users").collect()).filter((m) => m.isActive && !m.enAttente);
    const services = (await ctx.db.query("services").collect()).filter((x) => x.actif);
    return {
      membres: membres
        .map((m) => ({ id: String(m._id), nom: m.nom ?? m.name ?? m.email ?? "?", poste: m.poste ?? null, role: m.role }))
        .sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
      services: services.map((x) => ({ id: String(x._id), nom: x.nom })).sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
    };
  },
});

/**
 * Combien de membres actifs chaque règle touche RÉELLEMENT, avec la précédence du moteur
 * (`lib/fenetre.regleApplicable`). Calculé sur les règles en cours d'édition, avant
 * l'enregistrement : une règle à 0 membre se voit, au lieu de ne rien faire en silence — en
 * production le 09/12/2026, aucun membre n'était relié à un service.
 */
export const couvertureFenetres = query({
  args: { regles: v.array(regleFenetrePosteV) },
  handler: async (ctx, { regles }) => {
    await requireDroit(ctx, "/parametres");
    const membres = (await ctx.db.query("users").collect()).filter((m) => m.isActive && !m.enAttente);
    const parRegle = regles.map(() => 0);
    for (const m of membres) {
      const serviceId = await serviceDuMembre(ctx, m);
      const i = regleApplicable({ poste: m.poste, role: m.role, membreId: String(m._id), serviceId: serviceId ? String(serviceId) : null }, regles);
      if (i >= 0) parRegle[i]++;
    }
    return { parRegle, membres: membres.length };
  },
});

export const postesUtilises = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/parametres");
    const membres = await ctx.db.query("users").collect();
    // Dédoublonné par poste NORMALISÉ (casse, accents, apostrophe) pour ne pas proposer deux fois
    // "Agent d'accueil" et "agent d’accueil" — mais on garde la première graphie rencontrée, plus
    // lisible qu'une forme normalisée (sans accents, tout en minuscules) dans la liste déroulante.
    const vus = new Set<string>();
    const postes: string[] = [];
    for (const m of membres) {
      const poste = (m.poste ?? "").trim();
      if (!poste) continue;
      const cle = normaliserPoste(poste);
      if (vus.has(cle)) continue;
      vus.add(cle);
      postes.push(poste);
    }
    return postes.sort((a, b) => a.localeCompare(b, "fr"));
  },
});

const reglagesV = v.object({
  crHeureOuverture: v.number(), crHeureFermeture: v.number(), crSamedi: v.boolean(),
  // Même validateur que le schéma, importé et non recopié : deux descriptions de la même donnée
  // finissent toujours par diverger, et Convex rejette alors l'écriture sans que rien ne l'annonce.
  crFenetresParPoste: v.array(regleFenetrePosteV),
  verrouFinancierMin: v.number(), verrouCaisseMin: v.number(),
  envoiReelActive: v.boolean(), whatsappReelActive: v.boolean(), iaDocumentsActive: v.boolean(), pdfAutoCloture: v.boolean(),
  joursBaseDefaut: v.number(), plafondSaisie: v.number(),
  // Rappels d'échéance de contrat (N2).
  rappelPremierAvisJours: v.number(), rappelHebdoDepuisJours: v.number(),
  rappelQuotidienDepuisJours: v.number(),
  whatsappNotifsActive: v.optional(v.boolean()),
  pushReelActive: v.optional(v.boolean()),
  relanceCommandeH: v.optional(v.number()),
  relanceInterventionH: v.optional(v.number()),
  relanceInterventionHauteH: v.optional(v.number()),
  relanceLitigeH: v.optional(v.number()),
  relanceCrH: v.optional(v.number()),
  escaladeH: v.optional(v.number()),
});

export const enregistrerReglages = mutation({
  args: { reglages: reglagesV },
  handler: async (ctx, { reglages }) => {
    const me = await requireDroit(ctx, "/parametres", "faire");
    const reglagesComplets = reglagesDe(reglages);
    const erreurs = validerReglages(reglagesComplets);
    if (erreurs.length) throw new ConvexError(erreurs.join(" "));
    const existant = await ctx.db.query("parametresEntreprise").first();
    if (!existant) throw new ConvexError("Paramètres entreprise non initialisés.");
    const avant = reglagesDe(existant.reglages);
    // Comparaison par VALEUR : depuis `crFenetresParPoste`, un réglage peut être un tableau, et
    // `!==` sur deux tableaux est toujours vrai. Sans ça, chaque enregistrement journaliserait une
    // modification fictive, avec « [object Object] → [object Object] » pour tout détail — le
    // journal d'activité est une piste d'audit, il ne doit pas se remplir de faux positifs.
    const lisible = (x: unknown) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x));
    const changes = (Object.keys(reglages) as (keyof Reglages)[]).filter((k) => lisible(avant[k]) !== lisible(reglages[k]));
    await ctx.db.patch(existant._id, { reglages });
    if (changes.length) await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "parametres_modification", cible: "réglages", detail: changes.map((k) => `${k} : ${lisible(avant[k])} → ${lisible(reglages[k])}`).join(" · ") });
  },
});

// --- Droits des rôles (Paramètres → Rôles & accès) -----------------------------------------
// La matrice envoyée est COMPLÈTE (rôle × module) ; on ne stocke que ce qui diffère du défaut,
// pour qu'un défaut corrigé plus tard dans rbac.ts profite aux cases jamais touchées.
export const enregistrerDroitsRoles = mutation({
  args: { droits: v.array(v.object({ role: v.string(), module: v.string(), voir: v.boolean(), faire: v.boolean() })) },
  handler: async (ctx, { droits }) => {
    const me = await requireDroit(ctx, "/parametres", "faire");
    const existant = await ctx.db.query("parametresEntreprise").first();
    if (!existant) throw new ConvexError("Paramètres entreprise non initialisés.");
    const avant = existant.droitsRoles ?? [];
    const surcharges: SurchargeRole[] = [];
    const changes: string[] = [];
    for (const d of droits) {
      const role = d.role as Role;
      const m = MODULE_PAR_CLE[d.module];
      if (!m || !(role in NIVEAU)) throw new ConvexError(`Case inconnue : ${d.role} × ${d.module}`);
      if (estVerrouille(role, d.module)) continue;
      const c = normaliser(m, d);
      const defaut = normaliser(m, celluleParDefaut(role, m));
      if (c.voir !== defaut.voir || c.faire !== defaut.faire) surcharges.push({ role, module: d.module, ...c });
      const ancien = droitsEffectifs(role, avant)[d.module];
      if (ancien.voir !== c.voir || ancien.faire !== c.faire)
        changes.push(`${LIBELLE[role]} · ${m.libelle} : ${c.faire ? "voir + faire" : c.voir ? "voir" : "aucun"}`);
    }
    await ctx.db.patch(existant._id, { droitsRoles: surcharges.length ? surcharges : undefined });
    if (changes.length) await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "droits_roles", cible: "rôles & accès", detail: changes.join(" · ") });
    return { modifiees: changes.length };
  },
});

// --- État du déploiement (super administrateur) ----------------------------------------
// Dit QUELLES variables sont définies et ce que leur absence implique — jamais leur valeur.
export const etatDeploiement = query({
  args: {},
  handler: async (ctx) => {
    await requireLevel(ctx, 8);
    const definie = (k: string) => !!process.env[k];
    return {
      deploiement: process.env.CONVEX_CLOUD_URL ?? null,
      site: process.env.CONVEX_SITE_URL ?? null,
      bypassDev: DEV_BYPASS,
      variables: [
        { cle: "AUTH_DEV_BYPASS", definie: DEV_BYPASS, role: "Mode développement : toute personne ayant le lien agit comme le membre « dev ».", absence: "Connexion obligatoire (Convex Auth).", sensible: true },
        { cle: "JWT_PRIVATE_KEY", definie: definie("JWT_PRIVATE_KEY"), role: "Signature des jetons de session (Convex Auth).", absence: "Aucune session ne peut s'ouvrir : application déconnectée en silence." },
        { cle: "JWKS", definie: definie("JWKS"), role: "Clés publiques de vérification des jetons.", absence: "Idem : sessions impossibles." },
        { cle: "SITE_URL", definie: definie("SITE_URL"), role: "URL du frontend, pour les liens des e-mails d'authentification.", absence: "Liens de connexion cassés." },
        { cle: "RESEND_API_KEY", definie: definie("RESEND_API_KEY"), role: "Envoi des e-mails : courrier de paie et codes à usage unique.", absence: "Courrier simulé (journal seul) ; code OTP écrit dans les logs en mode dev, refusé en production." },
        { cle: "ULTRAMSG_INSTANCE_ID", definie: definie("ULTRAMSG_INSTANCE_ID"), role: "Instance UltraMsg : courrier de paie par WhatsApp.", absence: "Courrier WhatsApp simulé (journal seul)." },
        { cle: "ULTRAMSG_TOKEN", definie: definie("ULTRAMSG_TOKEN"), role: "Jeton de l'instance UltraMsg.", absence: "Courrier WhatsApp simulé (journal seul)." },
        { cle: "FINANCIAL_API_KEY", definie: definie("FINANCIAL_API_KEY"), role: "Clé de l'API d'export financier (re-validée à chaque appel).", absence: "Tout appel de l'API répond 503." },
        { cle: "BAREME_SOURCE_URL", definie: definie("BAREME_SOURCE_URL"), role: "Source officielle du barème, contrôlée chaque jour à 06:00 UTC.", absence: "Le contrôle journalise « source non configurée » et conserve le barème actif." },
        { cle: "ANTHROPIC_API_KEY", definie: definie("ANTHROPIC_API_KEY"), role: "Extraction des métadonnées des documents par IA (claude-opus-5).", absence: "Repli heuristique : titre = nom du fichier, catégorie par mots-clés." },
        { cle: "NOTIFICATION_HUB_URL", definie: definie("NOTIFICATION_HUB_URL"), role: "URL de base du hub interne WhatsApp (lot S3).", absence: "URL par défaut utilisée ; mode simulation tant que la clé est absente." },
        { cle: "NOTIFICATION_HUB_API_KEY", definie: definie("NOTIFICATION_HUB_API_KEY"), role: "Clé API du hub interne WhatsApp (lot S3).", absence: "Notifications WhatsApp simulées (journal seul)." },
        { cle: "NOTIFICATION_HUB_CALLBACK_SECRET", definie: definie("NOTIFICATION_HUB_CALLBACK_SECRET"), role: "Secret HMAC-SHA256 des webhooks retour du hub WhatsApp (lot S3).", absence: "Les webhooks retour de statut répondent 401 ; les envois restent au statut accepte." },
        { cle: "FIREBASE_SERVICE_ACCOUNT", definie: definie("FIREBASE_SERVICE_ACCOUNT"), role: "Compte de service JSON pour l'envoi FCM HTTP v1 (lot S4).", absence: "Notifications push simulées (journal seul)." },
      ],
    };
  },
});

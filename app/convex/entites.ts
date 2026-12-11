// Entités (personnes morales) et accès par entité — lot M1 du chantier multi-société.
//
// Une ENTITÉ est l'espace de travail : POLYCLINIQUE DE POITIERS, EDR-TIM, LES LILAS. Elle n'est
// PAS le déclarant de paie (`SESAME | SOFINA | SGC`, champ `societe`), qui reste transversal.
// Modèle complet : `docs/multi-societe/MODELE.md`.
//
// ⚠️ Ce module est volontairement **additif** : il crée les entités et les accès, et ne change
// encore le périmètre d'AUCUNE requête existante. Le scoping de `requireDroit` et le passage
// d'`entiteId` aux requêtes métier viennent ensuite, écran par écran, pour qu'un push de schéma ne
// modifie jamais le comportement de la paie le même jour.

import { query, mutation, internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, requireLevel, requireDroit } from "./lib/authz";
import { journaliser } from "./lib/journal";
import { NIVEAU, MODULES, type Role } from "./rbac";
import {
  entitesAccessibles, roleDansEntite, peutAccorderRole,
  type AccesEntite, type EntiteBrute, type MembrePerimetre,
} from "./lib/perimetre";
import { normaliserModules, MODULES_INCOMPRESSIBLES } from "./lib/modulesEntite";

/** Niveau requis pour administrer les entités et distribuer les accès. */
const NIVEAU_ADMIN_ENTITES = 7;

const brute = (e: Doc<"entites">): EntiteBrute => ({
  entiteId: String(e._id), nom: e.nom, actif: e.actif, ordre: e.ordre,
});
const accesBrut = (a: Doc<"accesEntites">): AccesEntite => ({
  entiteId: String(a.entiteId), role: a.role, droitsPerso: a.droitsPerso, actif: a.actif,
});
const membreBrut = (u: Doc<"users">): MembrePerimetre => ({
  role: u.role as Role,
  entitePrincipaleId: u.entitePrincipaleId ? String(u.entitePrincipaleId) : undefined,
});

/** Les entités d'un membre, résolues côté serveur — la seule source du périmètre. */
async function perimetreDe(ctx: Parameters<typeof getCurrentUser>[0], u: Doc<"users">) {
  const entites = await ctx.db.query("entites").collect();
  const acces = await ctx.db.query("accesEntites").withIndex("by_membre", (q) => q.eq("membreId", u._id)).collect();
  return {
    entites, acces,
    accessibles: entitesAccessibles(membreBrut(u), acces.map(accesBrut), entites.map(brute)),
  };
}

/**
 * Les entités que le membre courant atteint, dans l'ordre d'affichage du sélecteur.
 *
 * C'est la seule porte du frontend vers son périmètre : il PROPOSE ensuite une entité à chaque
 * requête, et le serveur la revérifie. Un sélecteur n'est qu'une préférence d'affichage.
 */
export const mesEntites = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me || !me.isActive || me.enAttente) return [];
    const { entites, acces, accessibles } = await perimetreDe(ctx, me);
    const parId = new Map(entites.map((e) => [String(e._id), e]));
    // Le SÉLECTEUR ne propose que des sociétés ACTIVES, y compris au super administrateur.
    //
    // `entitesAccessibles` lui laisse voir les sociétés désactivées — c'est voulu, sans lui nul ne
    // pourrait en rouvrir une. Mais ce périmètre-là sert l'ADMINISTRATION, pas le travail
    // quotidien : désactiver une société et la voir rester sélectionnable n'a aucun sens, et le
    // propriétaire l'a constaté le 27/11. Les sociétés désactivées restent listées dans
    // `entites.liste`, l'écran Paramètres → Sociétés, qui est l'endroit où on les réactive.
    return await Promise.all(
      accessibles
        .filter((e) => parId.get(e.entiteId)?.actif)
        .map(async (e) => {
          const doc = parId.get(e.entiteId)!;
          return {
            entiteId: e.entiteId,
            nom: doc.nom,
            code: doc.code,
            principale: String(me.entitePrincipaleId ?? "") === e.entiteId,
            role: roleDansEntite(membreBrut(me), acces.map(accesBrut), entites.map(brute), e.entiteId) ?? me.role,
            modulesActifs: doc.modulesActifs,
            raisonSociale: doc.raisonSociale,
            adresse: doc.adresse,
            telephone: doc.telephone,
            niu: doc.niu,
            numeroCnps: doc.numeroCnps,
            registreCommerce: doc.registreCommerce,
            dirigeant: doc.dirigeant,
            emailExpediteur: doc.emailExpediteur,
            logoId: doc.logoId,
            logoUrl: doc.logoId ? await ctx.storage.getUrl(doc.logoId) : null,
          };
        }),
    );
  },
});

/** Toutes les entités, pour l'administration. */
export const liste = query({
  args: {},
  handler: async (ctx) => {
    await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const rows = await ctx.db.query("entites").collect();
    return await Promise.all(
      rows
        .sort((a, b) => a.ordre - b.ordre || a.nom.localeCompare(b.nom))
        .map(async (e) => ({
          entiteId: String(e._id), nom: e.nom, code: e.code, actif: e.actif, ordre: e.ordre,
          raisonSociale: e.raisonSociale, adresse: e.adresse, telephone: e.telephone,
          niu: e.niu, numeroCnps: e.numeroCnps, registreCommerce: e.registreCommerce,
          dirigeant: e.dirigeant, emailExpediteur: e.emailExpediteur,
          logoId: e.logoId,
          logoUrl: e.logoId ? await ctx.storage.getUrl(e.logoId) : null,
          // `undefined` = non configurée (tous les modules, voir `lib/modulesEntite.ts`) ;
          // c'est l'écran « Sociétés » qui doit distinguer ce cas de la liste vide.
          modulesActifs: e.modulesActifs,
        })),
    );
  },
});

const CODE = /^[a-z0-9][a-z0-9-]{1,30}$/;

export const creer = mutation({
  args: {
    nom: v.string(), code: v.string(),
    raisonSociale: v.optional(v.string()), adresse: v.optional(v.string()), telephone: v.optional(v.string()),
    niu: v.optional(v.string()), numeroCnps: v.optional(v.string()),
    registreCommerce: v.optional(v.string()), dirigeant: v.optional(v.string()),
    emailExpediteur: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const me = await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const nom = a.nom.trim();
    const code = a.code.trim().toLowerCase();
    if (!nom) throw new ConvexError("Le nom de la société est requis.");
    if (!CODE.test(code)) throw new ConvexError("Code : minuscules, chiffres et tirets, de 2 à 31 caractères.");
    const existe = await ctx.db.query("entites").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (existe) throw new ConvexError(`Le code « ${code} » est déjà pris par « ${existe.nom} ».`);
    const toutes = await ctx.db.query("entites").collect();
    const id = await ctx.db.insert("entites", {
      ...a, nom, code, actif: true,
      ordre: toutes.reduce((m, e) => Math.max(m, e.ordre), 0) + 1,
      // Décision du propriétaire du 07/12/2026 : « aucun [module] par défaut, à cocher
      // ensuite. » Une liste VIDE annonce que la société attend sa configuration, à la
      // différence des sociétés d'avant ce champ, où `modulesActifs` reste ABSENT (tout
      // ouvert) — voir `lib/modulesEntite.ts`. Ne JAMAIS poser cette ligne sur une société
      // déjà existante : ce serait fermer tous ses écrans d'un coup.
      modulesActifs: [],
    });
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "parametres_modification",
      cible: `entite ${code}`, detail: `société « ${nom} » créée`,
    });
    return id;
  },
});

export const genererUploadUrlLogo = mutation({
  args: {},
  handler: async (ctx) => {
    await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    return await ctx.storage.generateUploadUrl();
  },
});

export const modifier = mutation({
  args: {
    entiteId: v.id("entites"), nom: v.optional(v.string()), actif: v.optional(v.boolean()),
    ordre: v.optional(v.number()),
    raisonSociale: v.optional(v.string()), adresse: v.optional(v.string()), telephone: v.optional(v.string()),
    niu: v.optional(v.string()), numeroCnps: v.optional(v.string()),
    registreCommerce: v.optional(v.string()), dirigeant: v.optional(v.string()),
    emailExpediteur: v.optional(v.string()),
    logoId: v.optional(v.union(v.id("_storage"), v.null())),
  },
  handler: async (ctx, { entiteId, logoId, ...patch }) => {
    const me = await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const e = await ctx.db.get(entiteId);
    if (!e) throw new ConvexError("Société introuvable.");
    if (patch.nom !== undefined && !patch.nom.trim()) throw new ConvexError("Le nom de la société est requis.");
    // Le `code` n'est PAS modifiable : il sert de clé stable dans les exports et les journaux.
    // Le changer rendrait illisible tout ce qui le cite déjà.
    const propre: Record<string, unknown> = Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined));
    if (logoId !== undefined) {
      if (e.logoId && String(e.logoId) !== String(logoId ?? "")) {
        await ctx.storage.delete(e.logoId);
      }
      propre.logoId = logoId === null ? undefined : logoId;
    }
    await ctx.db.patch(entiteId, propre);
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "parametres_modification",
      cible: `entite ${e.code}`, detail: `société modifiée : ${Object.keys(propre).join(", ") || "rien"}`,
    });
  },
});

// Les clés acceptées dans `modulesActifs` : celles de `rbac.MODULES`, plus les incompressibles
// qui n'y figurent pas toutes (« / », le tableau de bord, n'est pas une case de la matrice des
// droits — elle est ouverte à tout membre autorisé, voir `rbac.droitsEffectifs`). Une clé hors de
// cet ensemble serait une faute de frappe ou une invention indétectable autrement : on la refuse.
const CLES_MODULES_VALIDES = new Set<string>([...MODULES.map((m) => m.cle), ...MODULES_INCOMPRESSIBLES]);

/**
 * Pose les modules ouverts sur une société — l'écran « Sociétés » coche les cases, ceci les
 * enregistre. Garde : DG et super administrateur uniquement (décision du propriétaire du
 * 07/12/2026), la même que `creer` / `modifier` : c'est une bascule de configuration, pas une
 * opération métier courante.
 */
export const enregistrerModules = mutation({
  args: { entiteId: v.id("entites"), modules: v.array(v.string()) },
  handler: async (ctx, { entiteId, modules }) => {
    const me = await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const e = await ctx.db.get(entiteId);
    if (!e) throw new ConvexError("Société introuvable.");
    const inconnu = modules.find((m) => !CLES_MODULES_VALIDES.has(m));
    if (inconnu) throw new ConvexError(`Module inconnu : « ${inconnu} ».`);
    // Les incompressibles ne peuvent pas être fermés, sinon la société devient une impasse :
    // plus aucun écran pour la configurer (voir `lib/modulesEntite.ts`).
    const normalises = normaliserModules(modules);
    await ctx.db.patch(entiteId, { modulesActifs: normalises });
    const avant = e.modulesActifs === undefined
      ? "(non configurée — tous les modules)"
      : `[${e.modulesActifs.join(", ") || "aucun"}]`;
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "parametres_modification",
      cible: `entite ${e.code}`,
      detail: `modules de « ${e.nom} » : ${avant} → [${normalises.join(", ")}]`,
    });
  },
});

/** Les accès d'un membre, noms déjà résolus pour l'affichage. */
export const accesDuMembre = query({
  args: { membreId: v.id("users") },
  handler: async (ctx, { membreId }) => {
    await requireDroit(ctx, "/membres");
    const membre = await ctx.db.get(membreId);
    if (!membre) return [];
    const rows = await ctx.db.query("accesEntites").withIndex("by_membre", (q) => q.eq("membreId", membreId)).collect();
    const out: {
      accesId: string; entiteId: string; entiteNom: string; role?: string;
      principale: boolean; actif: boolean; accordeParNom?: string; accordeLe?: string;
    }[] = [];
    for (const a of rows) {
      const e = await ctx.db.get(a.entiteId);
      const par = a.accordePar ? await ctx.db.get(a.accordePar) : null;
      out.push({
        accesId: String(a._id), entiteId: String(a.entiteId), entiteNom: e?.nom ?? "(société supprimée)",
        role: a.role, principale: String(membre.entitePrincipaleId ?? "") === String(a.entiteId),
        actif: a.actif, accordeParNom: par?.nom ?? par?.email ?? undefined, accordeLe: a.accordeLe,
      });
    }
    // L'entité principale figure en tête, même sans ligne d'accès : elle fait partie du périmètre.
    if (membre.entitePrincipaleId && !rows.some((a) => String(a.entiteId) === String(membre.entitePrincipaleId))) {
      const e = await ctx.db.get(membre.entitePrincipaleId);
      if (e) out.unshift({
        accesId: "", entiteId: String(e._id), entiteNom: e.nom, role: membre.role,
        principale: true, actif: true,
      });
    }
    return out.sort((a, b) => Number(b.principale) - Number(a.principale) || a.entiteNom.localeCompare(b.entiteNom));
  },
});

export const accorderAcces = mutation({
  args: { membreId: v.id("users"), entiteId: v.id("entites"), role: v.optional(v.string()) },
  handler: async (ctx, { membreId, entiteId, role }) => {
    const me = await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const membre = await ctx.db.get(membreId);
    if (!membre) throw new ConvexError("Membre introuvable.");
    const entite = await ctx.db.get(entiteId);
    if (!entite) throw new ConvexError("Société introuvable.");
    if (!entite.actif) throw new ConvexError(`« ${entite.nom} » est désactivée : réactivez-la d'abord.`);
    // Nul n'accorde un rôle au-dessus du sien — même règle que `users.modifier`.
    if (role !== undefined) {
      if (NIVEAU[role as Role] === undefined) throw new ConvexError("Rôle inconnu.");
      if (!peutAccorderRole(me.role as Role, role as Role)) {
        throw new ConvexError("Vous ne pouvez pas accorder un rôle supérieur au vôtre.");
      }
    }
    const deja = await ctx.db.query("accesEntites")
      .withIndex("by_membre_entite", (q) => q.eq("membreId", membreId).eq("entiteId", entiteId)).unique();
    if (deja) throw new ConvexError(`${membre.nom ?? "Ce membre"} a déjà un accès à « ${entite.nom} » : modifiez-le.`);
    await ctx.db.insert("accesEntites", {
      membreId, entiteId, role, actif: true,
      accordePar: me._id, accordeLe: new Date().toISOString(),
    });
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_droits",
      cible: membre.nom ?? membre.email, detail: `accès accordé à « ${entite.nom} »${role ? ` au rôle ${role}` : ""}`,
    });
  },
});

export const modifierAcces = mutation({
  args: {
    accesId: v.id("accesEntites"),
    /**
     * Le rôle porté dans cette entité. Trois valeurs distinctes, et la distinction compte :
     * **absent** = ne pas y toucher · une **chaîne** = poser ce rôle · **`null`** = REVENIR au rôle
     * global du membre.
     *
     * Le `null` a été ajouté le 26/11/2026 : l'exécutant du lot 3 a signalé qu'un rôle déjà posé
     * sur un accès ne pouvait plus être réinitialisé, les propriétés `undefined` étant filtrées
     * avant le `patch`. « Ne pas toucher » et « remettre au défaut » se disaient donc de la même
     * façon, et le second était impossible. C'est exactement le genre de défaut qu'un exécutant
     * trouve et qu'on ne voit pas en écrivant la mutation.
     */
    role: v.optional(v.union(v.string(), v.null())),
    actif: v.optional(v.boolean()),
  },
  handler: async (ctx, { accesId, role, actif }) => {
    const me = await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const a = await ctx.db.get(accesId);
    if (!a) throw new ConvexError("Accès introuvable.");
    if (role !== undefined && role !== null) {
      if (NIVEAU[role as Role] === undefined) throw new ConvexError("Rôle inconnu.");
      if (!peutAccorderRole(me.role as Role, role as Role)) {
        throw new ConvexError("Vous ne pouvez pas accorder un rôle supérieur au vôtre.");
      }
    }
    const propre: Record<string, unknown> = {};
    // `null` arrive jusqu'au patch sous la forme `undefined`, qui RETIRE le champ dans Convex.
    if (role !== undefined) propre.role = role === null ? undefined : role;
    if (actif !== undefined) propre.actif = actif;
    await ctx.db.patch(accesId, propre);
    const membre = await ctx.db.get(a.membreId);
    const entite = await ctx.db.get(a.entiteId);
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_droits",
      cible: membre?.nom ?? membre?.email,
      detail: `accès à « ${entite?.nom ?? "?"} » modifié : ${Object.keys(propre).join(", ")}`,
    });
  },
});

/**
 * Révoquer un accès : on le passe à `actif: false`, on ne le supprime pas.
 * La trace de qui l'avait accordé et quand doit rester lisible — c'est ce qui permet de répondre
 * à « qui a ouvert cette société à cette personne ».
 */
export const revoquerAcces = mutation({
  args: { accesId: v.id("accesEntites") },
  handler: async (ctx, { accesId }) => {
    const me = await requireLevel(ctx, NIVEAU_ADMIN_ENTITES);
    const a = await ctx.db.get(accesId);
    if (!a) return;
    await ctx.db.patch(accesId, { actif: false });
    const membre = await ctx.db.get(a.membreId);
    const entite = await ctx.db.get(a.entiteId);
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "membre_droits",
      cible: membre?.nom ?? membre?.email, detail: `accès à « ${entite?.nom ?? "?"} » révoqué`,
    });
  },
});

// ---------------------------------------------------------------------------
// La migration.
//
// Réponse du propriétaire à la question de cadrage n° 6 : « les éléments des journées et du grand
// livre actuels ne concernent que la société existante (POLYCLINIQUE DE POITIERS), les autres n'en
// ont pas besoin. » Toute donnée existante est donc estampillée POITIERS.
//
// Déroulé, et l'ordre n'est pas une préférence :
//   1. pousser le schéma avec `entiteId` OPTIONNEL partout — fait, et sans changement de
//      comportement : chaque lecture ignore encore le champ ;
//   2. lancer `migrerEntites` — crée l'entité POITIERS si elle manque, puis estampille ;
//   3. scoper les requêtes, écran par écran ;
//   4. SEULEMENT ensuite, rendre `entiteId` obligatoire.
// Inverser 1 et 4 fait rejeter par Convex toutes les lignes déjà en base — c'est exactement le
// déroulé en trois temps du renommage `salaireBrut` → `salaireBase`, et il a déjà été payé.
//
// Idempotente, et prudente : elle n'écrit que sur les lignes SANS `entiteId`, refuse d'agir s'il
// existe plus d'une entité (l'ambiguïté se tranche à la main), et rend le compte rendu de ce
// qu'elle a touché table par table.
// ---------------------------------------------------------------------------
const TABLES_SCOPEES = [
  "employes", "rattachements", "saisiesMensuelles", "primesCharges", "bulletins", "envois",
  "cloturesPaie", "absences", "rubriquesPaie", "journeesFinancieres", "cloturesFinancieres",
  "verrousFinanciers", "documents", "commandes", "fournisseurs", "interventions", "comptesRendus",
  "statsCaisse", "primesMedecins", "rapportsAudit", "tickets", "actes", "retenuesMedecins", "medecins", "honorairesMois", "cloturesHonoraires",
  "services", "fonctions", "journalActivite", "notifications", "envoisNotifications",
  "rappelsEmis", "penseBetes",
] as const;

export const migrerEntites = internalMutation({
  args: { nom: v.optional(v.string()), code: v.optional(v.string()) },
  handler: async (ctx, { nom, code }) => {
    const entites = await ctx.db.query("entites").collect();
    if (entites.length > 1) {
      return {
        refus: `${entites.length} sociétés existent déjà (${entites.map((e) => e.code).join(", ")}) : ` +
          `l'estampillage automatique serait arbitraire. À faire société par société, à la main.`,
      };
    }

    let cible = entites[0];
    if (!cible) {
      const params = await ctx.db.query("parametresEntreprise").first();
      const id = await ctx.db.insert("entites", {
        nom: nom ?? params?.nom ?? "POLYCLINIQUE DE POITIERS",
        code: code ?? "poitiers",
        actif: true, ordre: 1,
        // L'identité juridique est reprise de `parametresEntreprise`, qui la portait pour
        // l'entreprise unique. Elle y reste : rien n'est retiré par cette migration.
        raisonSociale: params?.nom, adresse: params?.adresse,
        niu: params?.niu, numeroCnps: params?.numeroCnps,
        registreCommerce: params?.registreCommerce, dirigeant: params?.dirigeant,
        emailExpediteur: params?.emailExpediteur,
      });
      cible = (await ctx.db.get(id))!;
    }

    const estampillees: Record<string, number> = {};
    const dejaFaites: Record<string, number> = {};
    for (const table of TABLES_SCOPEES) {
      const rows = await ctx.db.query(table).collect();
      let n = 0, deja = 0;
      for (const r of rows) {
        if ((r as { entiteId?: Id<"entites"> }).entiteId) { deja++; continue; }
        await ctx.db.patch(r._id, { entiteId: cible._id } as never);
        n++;
      }
      if (n) estampillees[table] = n;
      if (deja) dejaFaites[table] = deja;
    }

    // Les membres aussi : leur entité d'appartenance est celle-là, faute de mieux.
    const membres = await ctx.db.query("users").collect();
    let membresEstampilles = 0;
    for (const u of membres) {
      if (u.entitePrincipaleId) continue;
      await ctx.db.patch(u._id, { entitePrincipaleId: cible._id });
      membresEstampilles++;
    }

    // Le total est figé ICI, avant que la trace de la migration n'entre en jeu.
    const total = Object.values(estampillees).reduce((t, n) => t + n, 0);
    await journaliser(ctx, {
      action: "parametres_modification", cible: `entite ${cible.code}`,
      detail: `migration multi-société : ${total} ligne(s) et ${membresEstampilles} membre(s) ` +
        `rattachés à « ${cible.nom} »`,
    });

    // Une seconde passe sur le JOURNAL, et seulement sur lui : la ligne que `journaliser` vient
    // d'écrire n'a pas d'entité, et sans ce rattrapage elle resterait orpheline.
    //
    // Elle n'est volontairement PAS comptée dans `estampillees` : ce n'est pas de la donnée migrée,
    // c'est la trace de la migration elle-même. La compter ferait annoncer « 1 ligne » à toute
    // exécution, y compris celle qui n'a rien à faire — et un compte rendu qui ne dit pas vrai est
    // pire qu'un compte rendu absent, surtout sur une migration lancée contre de la paie.
    // C'est pour ça que `total` est figé AVANT cette passe.
    let traceRattrapee = 0;
    for (const r of await ctx.db.query("journalActivite").collect()) {
      if (r.entiteId) continue;
      await ctx.db.patch(r._id, { entiteId: cible._id });
      traceRattrapee++;
    }

    return {
      entite: { nom: cible.nom, code: cible.code },
      estampillees, dejaFaites, membresEstampilles,
      total, traceRattrapee,
    };
  },
});

/**
 * Configuration INITIALE des modules des sociétés existantes — opération ponctuelle du 08/12/2026.
 *
 * Pourquoi elle est nécessaire. `estGrandLivreConfigure` porte un repli TRANSITOIRE : tant qu'une
 * société n'a pas de liste, il rend la décision d'avant le chantier (`code === "poitiers"`). Ce
 * repli existe pour qu'aucun garde-fou ne soit desserré au déploiement — mais il doit disparaître,
 * et il ne peut disparaître que lorsque chaque société de production porte sa liste.
 *
 * Patron de `financier.corrigerImputationVisa` : on vérifie la valeur ATTENDUE avant d'écrire.
 *
 * ⚠️ **Elle n'écrase JAMAIS une liste existante.** Une société déjà configurée est ignorée avec
 * son motif : la configuration est une décision de la direction, pas quelque chose qu'une
 * opération technique réécrit. Elle est donc rejouable sans risque.
 *
 * Ce que chaque société reçoit :
 * - **POITIERS** : tous les modules de `rbac.MODULES`. Ce n'est pas un choix, c'est la
 *   reproduction EXACTE de son comportement actuel — aujourd'hui l'absence de liste lui ouvre
 *   tout. La matrice des droits continue de borner chaque personne.
 * - **toute autre** : les seuls incompressibles. Elle devient « configurée à vide », donc ses
 *   écrans sur mesure refusent poliment au lieu de présenter un formulaire de clinique — et la
 *   direction coche ce dont elle a besoin. C'est la décision du propriétaire du 07/12.
 */
export const configurerModulesInitiaux = internalMutation({
  args: {},
  handler: async (ctx) => {
    // La liste vient de `rbac.MODULES`, jamais d'une énumération recopiée ici : un module ajouté
    // demain y entre tout seul.
    const tous = normaliserModules(MODULES.map((m) => m.cle));
    const minimal = normaliserModules([]);

    const faites: { societe: string; modules: number; raison: string }[] = [];
    const ignorees: { societe: string; raison: string }[] = [];

    for (const e of await ctx.db.query("entites").collect()) {
      if (e.modulesActifs !== undefined) {
        ignorees.push({
          societe: e.code,
          raison: `déjà configurée (${e.modulesActifs.length} module(s)) — une décision de la direction ne se réécrit pas`,
        });
        continue;
      }
      const estPoitiers = e.code.trim().toLowerCase() === "poitiers";
      const liste = estPoitiers ? tous : minimal;
      await ctx.db.patch(e._id, { modulesActifs: liste });
      faites.push({
        societe: e.code,
        modules: liste.length,
        raison: estPoitiers
          ? "tous les modules — reproduit à l'identique son comportement actuel"
          : "incompressibles seuls — ses écrans sur mesure refuseront poliment jusqu'à configuration",
      });
    }

    return { faites, ignorees, totalModulesDisponibles: tous.length };
  },
});

/**
 * Rattrapage idempotent et reprenable par lots des lignes orphelines (sans `entiteId` ou sans
 * `users.entitePrincipaleId`). Évite le plafond de lectures/écritures de `migrerEntites` sur une
 * base déjà peuplée et ne réécrit JAMAIS un rattachement existant.
 */
export const rattacherOrphelins = internalMutation({
  args: { codeEntite: v.string(), table: v.string(), limite: v.optional(v.number()) },
  handler: async (ctx, { codeEntite, table, limite }) => {
    const code = codeEntite.trim().toLowerCase();
    const cible = await ctx.db
      .query("entites")
      .withIndex("by_code", (q) => q.eq("code", code))
      .unique();
    if (!cible) throw new ConvexError(`Société introuvable : « ${code} ».`);

    const max = Math.max(1, Math.min(limite ?? 200, 300));

    if (table === "users") {
      const rattaches: { id: string; nom: string; role: string }[] = [];
      for await (const u of ctx.db.query("users")) {
        if (u.entitePrincipaleId || !u.isActive) continue;
        await ctx.db.patch(u._id, { entitePrincipaleId: cible._id });
        rattaches.push({ id: String(u._id), nom: u.nom ?? u.email, role: u.role });
        if (rattaches.length >= max) break;
      }
      return {
        table: "users",
        entite: cible.code,
        modifies: rattaches.length,
        rattaches,
        restePossible: rattaches.length === max,
      };
    }

    const tableScope = TABLES_SCOPEES.find((t) => t === table);
    if (!tableScope) {
      throw new ConvexError(`Table non éligible au rattachement : « ${table} ».`);
    }

    let modifies = 0;
    for await (const r of ctx.db.query(tableScope)) {
      if ((r as { entiteId?: Id<"entites"> }).entiteId) continue;
      await ctx.db.patch(r._id, { entiteId: cible._id } as never);
      modifies++;
      if (modifies >= max) break;
    }

    return {
      table: tableScope,
      entite: cible.code,
      modifies,
      restePossible: modifies === max,
    };
  },
});

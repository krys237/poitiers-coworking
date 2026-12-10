import { query, mutation, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import { requireDroit } from "./lib/authz";
import { journaliser } from "./lib/journal";
import { BAREME_DEFAUT, CORRECTIONS_R2, correctionsR2Manquantes, validerTranches } from "./lib/paie";
import { vueRH as vueRHPure } from "./lib/vueRH";
import { baremeFromDoc, baremePourPeriode } from "./lib/calculBulletins";
import { rubriquesPourPeriode } from "./rubriques";

// "YYYY-MM" -> "YYYY-MM-01"
const debutMois = (periode: string) => `${periode}-01`;

// Barème applicable à une période : dernière version active dont effectiveFrom <= début du mois.
/**
 * Le barème applicable à une période, **catalogue de rubriques inclus**.
 *
 * Les rubriques sont jointes ici et non laissées à l'appelant : `computeBulletin` fait
 * `b.rubriques ?? RUBRIQUES_DEFAUT`, donc un barème servi sans elles fait calculer l'écran avec
 * les valeurs par DÉFAUT pendant que le serveur, lui, utilise le catalogue de la période
 * (`lib/calculBulletins.ts` les joint depuis toujours). Deux assiettes, deux bruts, et une
 * divergence invisible tant que personne ne personnalise une rubrique. Écart É2 de
 * `docs/coherence/ECARTS-CHIFFRES-DERIVES.md`.
 */
export const pourPeriode = query({
  args: { periode: v.string() },
  handler: async (ctx, { periode }) => {
    const debut = debutMois(periode);
    const candidats = await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect();
    const doc = candidats.find((b) => b.statut === "actif" && b.effectiveFrom <= debut) ?? null;
    if (!doc) return null;
    return { ...doc, rubriques: await rubriquesPourPeriode(ctx, periode) };
  },
});

export const liste = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/bareme");
    return await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect();
  },
});

const valeursV = v.object({
  plafondCnps: v.number(), tauxPvidSal: v.number(), tauxPvidPat: v.number(), tauxPf: v.number(), tauxAtmp: v.number(),
  tauxCfcSal: v.number(), tauxCfcPat: v.number(), tauxFne: v.number(), abattementIrppPct: v.number(), tauxCac: v.number(),
  irppBrackets: v.array(v.object({ jusqua: v.union(v.number(), v.null()), taux: v.number() })),
  abattementIrppAnnuel: v.optional(v.number()), tdlActif: v.optional(v.boolean()), ravActif: v.optional(v.boolean()),
  // Corrections du lot R2 : absentes = comportement d'avant la correction.
  transportTaxable: v.optional(v.boolean()), atmpPlafonne: v.optional(v.boolean()),
  cfcPatronalEtFneSurBrut: v.optional(v.boolean()), seuilExoneration: v.optional(v.number()),
  primesProratisees: v.optional(v.boolean()), primesReportees: v.optional(v.boolean()),
  mutuelleSurSalaireBase: v.optional(v.boolean()),
  groupeRisqueAtmp: v.optional(v.union(v.literal("A"), v.literal("B"), v.literal("C"))),
  tdlBareme: v.optional(v.array(v.object({ jusqua: v.union(v.number(), v.null()), montant: v.number() }))), ravBareme: v.optional(v.array(v.object({ jusqua: v.union(v.number(), v.null()), montant: v.number() }))),
  // Allocation de congé (lot R4) : absentes = les valeurs arbitrées du 05/11/2026.
  allocationPlafondMois: v.optional(v.number()),
  allocationMoisAvantPremierConge: v.optional(v.number()),
  allocationConventionFraction: v.optional(v.union(
    v.literal("jours_du_mois"), v.literal("trente"), v.literal("trente_virgule_44"),
  )),
});

// Nouvelle version datée (DG). Sans `valeurs` : BAREME_DEFAUT (amorçage).
export const upsert = mutation({
  args: { effectiveFrom: v.string(), valeurs: v.optional(valeursV), source: v.string() },
  handler: async (ctx, { effectiveFrom, valeurs, source }) => {
    const me = await requireDroit(ctx, "/bareme", "faire");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) throw new ConvexError("Date d'effet au format AAAA-MM-JJ.");
    const b = valeurs ?? BAREME_DEFAUT;
    const tranches = [...b.irppBrackets];
    if (!tranches.length || tranches[tranches.length - 1].jusqua !== null) throw new ConvexError("La dernière tranche IRPP doit être ouverte (plafond vide).");
    // Les forfaits sont lus par `baremeInf`, qui renvoie la PREMIÈRE tranche satisfaite : un
    // seuil mal ordonné masquerait silencieusement les suivantes.
    const erreurs = [
      ...(b.tdlBareme?.length ? validerTranches(b.tdlBareme, "TDL") : []),
      ...(b.ravBareme?.length ? validerTranches(b.ravBareme, "RAV") : []),
    ];
    if (erreurs.length) throw new ConvexError(erreurs.join(" "));
    const id = await ctx.db.insert("baremes", {
      effectiveFrom, plafondCnps: b.plafondCnps, tauxPvidSal: b.tauxPvidSal, tauxPvidPat: b.tauxPvidPat, tauxPf: b.tauxPf, tauxAtmp: b.tauxAtmp,
      tauxCfcSal: b.tauxCfcSal, tauxCfcPat: b.tauxCfcPat, tauxFne: b.tauxFne, abattementIrppPct: b.abattementIrppPct, tauxCac: b.tauxCac,
      irppBrackets: tranches, abattementIrppAnnuel: b.abattementIrppAnnuel ?? 500000, tdlActif: b.tdlActif ?? true, ravActif: b.ravActif ?? true,
      transportTaxable: b.transportTaxable, atmpPlafonne: b.atmpPlafonne,
      cfcPatronalEtFneSurBrut: b.cfcPatronalEtFneSurBrut, seuilExoneration: b.seuilExoneration,
      primesProratisees: b.primesProratisees, primesReportees: b.primesReportees,
      mutuelleSurSalaireBase: b.mutuelleSurSalaireBase,
      groupeRisqueAtmp: b.groupeRisqueAtmp,
      tdlBareme: b.tdlBareme, ravBareme: b.ravBareme,
      allocationPlafondMois: b.allocationPlafondMois,
      allocationMoisAvantPremierConge: b.allocationMoisAvantPremierConge,
      allocationConventionFraction: b.allocationConventionFraction,
      source, controleLe: new Date().toISOString(), statut: "actif",
    });
    await journaliser(ctx, { auteurId: me._id, auteurNom: me.nom ?? me.email, action: "bareme_version", cible: effectiveFrom, detail: source });
    return id;
  },
});

// Version active la plus récente (pour le job de contrôle).
export const actifInterne = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect()).find((b) => b.statut === "actif") ?? null,
});

// Journalise le résultat d'un contrôle de la source officielle (appelé par le job).
export const marquerControle = internalMutation({
  args: { baremeId: v.id("baremes"), controleLe: v.string(), detail: v.optional(v.string()) },
  handler: async (ctx, { baremeId, controleLe, detail }) => {
    await ctx.db.patch(baremeId, { controleLe });
    await journaliser(ctx, { action: "bareme_controle", cible: "barème actif", detail: detail ?? "contrôle effectué" });
  },
});

// Dernier contrôle (journal) + version active, pour l'écran Barème et le tableau de bord.
export const dernierControle = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/bareme");
    const ev = await ctx.db.query("journalActivite").withIndex("by_action", (q) => q.eq("action", "bareme_controle")).order("desc").first();
    const actif = (await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect()).find((b) => b.statut === "actif") ?? null;
    return { dernier: ev ? { date: ev.date, detail: ev.detail ?? "" } : null, sourceConfiguree: !!process.env.BAREME_SOURCE_URL, actif: actif ? { effectiveFrom: actif.effectiveFrom, controleLe: actif.controleLe ?? null, source: actif.source } : null };
  },
});

// « Vérifier maintenant » (niveau 4+) : planifie le contrôle ; le résultat arrive dans le journal et sur `controleLe`.
export const verifierMaintenant = mutation({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/bareme");
    await ctx.scheduler.runAfter(0, internal.bareme.controlerBaremeOfficiel, {});
    return { planifie: true };
  },
});

// Job planifié (cron quotidien) : lit la source officielle CNPS/CGI si BAREME_SOURCE_URL est configurée ;
// sinon journalise « source non configurée ». En cas d'échec, le barème existant est conservé (repli manuel).
export const controlerBaremeOfficiel = internalAction({
  args: {},
  handler: async (ctx): Promise<{ resultat: string }> => {
    const actif: { _id: any } | null = await ctx.runQuery(internal.bareme.actifInterne, {});
    const source = process.env.BAREME_SOURCE_URL;
    let resultat: string;
    if (!source) resultat = "source officielle non configurée (BAREME_SOURCE_URL) — barème actif conservé";
    else {
      try {
        const res = await fetch(source, { headers: { Accept: "application/json,text/html" } });
        resultat = res.ok ? `source joignable (HTTP ${res.status}) — comparaison à implémenter, barème actif conservé` : `source injoignable (HTTP ${res.status}) — barème actif conservé`;
      } catch (e) { resultat = `source injoignable (${(e as Error).message}) — barème actif conservé`; }
    }
    if (actif) await ctx.runMutation(internal.bareme.marquerControle, { baremeId: actif._id, controleLe: new Date().toISOString(), detail: resultat });
    else await ctx.runMutation(internal.journal.ecrire, { action: "bareme_controle", detail: `aucun barème actif — ${resultat}` });
    return { resultat };
  },
});

/**
 * « Vue RH » du barème (lot R9) — tout le détail des règles de calcul, pour que la responsable RH
 * puisse vérifier nos chiffres SANS nous. Chaque valeur est lue dans le barème applicable à la
 * période et chaque étape de l'exemple est calculée par le moteur réel : la vue ne peut pas
 * dériver du calcul.
 *
 * Visible dès le niveau 4 comme le reste de l'écran Barème — c'est une aide à la lecture, pas une
 * action.
 */
export const vueRH = query({
  args: { periode: v.string(), exemple: v.optional(v.object({
    salaireBase: v.number(), anciennete: v.number(), transport: v.number(),
    primeAssiduite: v.number(), indemniteLogement: v.number(),
  })) },
  handler: async (ctx, { periode, exemple }) => {
    await requireDroit(ctx, "/bareme");
    const doc = await baremePourPeriode(ctx, periode);
    if (!doc) return { periode, trouve: false as const };

    const bareme = baremeFromDoc(doc);
    const rubriques = await rubriquesPourPeriode(ctx, periode);
    return {
      periode,
      trouve: true as const,
      effectiveFrom: doc.effectiveFrom,
      source: doc.source,
      // Un barème antérieur au lot R2 ne porte pas les interrupteurs de correction : la vue le
      // dit, sinon la RH lirait des règles qui ne sont pas celles appliquées à sa période.
      correctionsActives: {
        transportTaxable: doc.transportTaxable ?? false,
        atmpPlafonne: doc.atmpPlafonne ?? true,
        cfcPatronalEtFneSurBrut: doc.cfcPatronalEtFneSurBrut ?? false,
        seuilExoneration: doc.seuilExoneration ?? 0,
      },
      ...vueRHPure(bareme, rubriques, exemple),
    };
  },
});

/**
 * Ouvre une NOUVELLE version de barème qui applique les corrections du lot R2, avec les taux de la
 * version en vigueur à cette date. Créé le 08/12/2026 : la production calculait encore sans ces
 * corrections, le transport notamment hors de l'assiette taxable.
 *
 * Une version nouvelle plutôt qu'une correction de l'existante : c'est la règle du barème daté.
 * Les mois antérieurs à `effectiveFrom` se recalculent exactement comme avant — comme ils ont été
 * payés. Date d'effet retenue par le propriétaire : 01/12/2026.
 *
 * Refuse et motive : date mal formée ou hors début de mois, aucune version en vigueur, version
 * déjà ouverte à cette date. Ne fait rien si la version en vigueur applique déjà les quatre
 * corrections (cas de la recette). Les taux ne sont pas touchés : ils sont recopiés.
 *   npx convex run --prod bareme:ouvrirVersionCorrectionsR2 '{"effectiveFrom":"2026-12-01"}'
 */
export const ouvrirVersionCorrectionsR2 = internalMutation({
  args: { effectiveFrom: v.string() },
  handler: async (ctx, { effectiveFrom }) => {
    if (!/^\d{4}-\d{2}-01$/.test(effectiveFrom))
      return { fait: false, motif: "Date d'effet attendue au premier du mois, au format AAAA-MM-01." };
    const versions = await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect();
    if (versions.some((b) => b.effectiveFrom === effectiveFrom))
      return { fait: false, motif: `Une version existe déjà au ${effectiveFrom} : rien n'est écrasé.` };
    const enVigueur = versions.find((b) => b.statut === "actif" && b.effectiveFrom <= effectiveFrom);
    if (!enVigueur) return { fait: false, motif: `Aucune version active en vigueur au ${effectiveFrom}.` };

    const manquantes = correctionsR2Manquantes(enVigueur);
    if (!manquantes.length)
      return { fait: false, motif: `La version du ${enVigueur.effectiveFrom} applique déjà les quatre corrections : rien à faire.` };

    const { _id, _creationTime, ...taux } = enVigueur;
    const source = `${enVigueur.source} — corrections R2 du 20/10/2026 (${manquantes.join(", ")}), taux repris de la version du ${enVigueur.effectiveFrom}`;
    const id = await ctx.db.insert("baremes", {
      ...taux, ...CORRECTIONS_R2,
      effectiveFrom, source, controleLe: new Date().toISOString(), statut: "actif",
    });
    await journaliser(ctx, { auteurNom: "Agent de déploiement (CLI)", action: "bareme_version", cible: effectiveFrom, detail: source });
    return { fait: true, id, effectiveFrom, tauxReprisDe: enVigueur.effectiveFrom, correctionsAppliquees: manquantes };
  },
});

/**
 * Active, à partir de `effectiveFrom`, les deux règles des primes demandées par la RH le
 * 08/12/2026 : prorata des primes de présence et report des primes d'un mois sur l'autre.
 *
 *  - une version existe à cette date → on y pose les deux drapeaux. Acceptable seulement parce
 *    qu'aucun mois n'est clôturé à partir de cette date : refusé sinon, motif à l'appui ;
 *  - sinon → nouvelle version, taux et corrections recopiés de la version en vigueur.
 *
 * Les mois antérieurs gardent leur calcul. Idempotente.
 *   npx convex run --prod bareme:activerReglesPrimes '{"effectiveFrom":"2026-12-01"}'
 */
export const activerReglesPrimes = internalMutation({
  args: { effectiveFrom: v.string() },
  handler: async (ctx, { effectiveFrom }) => {
    if (!/^\d{4}-\d{2}-01$/.test(effectiveFrom))
      return { fait: false, motif: "Date d'effet attendue au premier du mois, au format AAAA-MM-01." };
    const premierMois = effectiveFrom.slice(0, 7);
    const clotures = (await ctx.db.query("cloturesPaie").collect()).filter((c) => c.periode >= premierMois);
    if (clotures.length)
      return { fait: false, motif: `Mois déjà clôturé(s) à partir de ${premierMois} : ${[...new Set(clotures.map((c) => c.periode))].join(", ")}. Changer leurs règles fausserait des bulletins figés.` };

    const regles = { primesProratisees: true, primesReportees: true };
    const versions = await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect();
    const aLaDate = versions.find((b) => b.effectiveFrom === effectiveFrom);
    if (aLaDate) {
      if (aLaDate.primesProratisees && aLaDate.primesReportees)
        return { fait: false, motif: `La version du ${effectiveFrom} applique déjà les deux règles.` };
      await ctx.db.patch(aLaDate._id, regles);
      await journaliser(ctx, { auteurNom: "Agent de déploiement (CLI)", action: "bareme_version", cible: effectiveFrom, detail: "Règles des primes activées (prorata, report)" });
      return { fait: true, mode: "version existante complétée", effectiveFrom };
    }
    const enVigueur = versions.find((b) => b.statut === "actif" && b.effectiveFrom <= effectiveFrom);
    if (!enVigueur) return { fait: false, motif: `Aucune version active en vigueur au ${effectiveFrom}.` };
    const { _id, _creationTime, ...taux } = enVigueur;
    const source = `${enVigueur.source} — règles des primes du 08/12/2026 (prorata, report), taux repris de la version du ${enVigueur.effectiveFrom}`;
    const id = await ctx.db.insert("baremes", {
      ...taux, ...regles, effectiveFrom, source, controleLe: new Date().toISOString(), statut: "actif",
    });
    await journaliser(ctx, { auteurNom: "Agent de déploiement (CLI)", action: "bareme_version", cible: effectiveFrom, detail: source });
    return { fait: true, mode: "nouvelle version", id, effectiveFrom, tauxReprisDe: enVigueur.effectiveFrom };
  },
});

/**
 * Mutuelle calculée sur le SALAIRE DE BASE du mois à partir de `effectiveFrom` — arbitrage de la
 * RH du 08/12/2026 (option B). Même mécanique que `activerReglesPrimes` : version existante à la
 * date complétée si aucun mois n'est clôturé à partir de là, sinon nouvelle version aux taux
 * recopiés. Les mois antérieurs gardent la mutuelle sur le Total 1. Idempotente.
 *   npx convex run --prod bareme:activerMutuelleSurSalaireBase '{"effectiveFrom":"2026-12-01"}'
 */
export const activerMutuelleSurSalaireBase = internalMutation({
  args: { effectiveFrom: v.string() },
  handler: async (ctx, { effectiveFrom }) => {
    if (!/^\d{4}-\d{2}-01$/.test(effectiveFrom))
      return { fait: false, motif: "Date d'effet attendue au premier du mois, au format AAAA-MM-01." };
    const premierMois = effectiveFrom.slice(0, 7);
    const clotures = (await ctx.db.query("cloturesPaie").collect()).filter((c) => c.periode >= premierMois);
    if (clotures.length)
      return { fait: false, motif: `Mois déjà clôturé(s) à partir de ${premierMois} : ${[...new Set(clotures.map((c) => c.periode))].join(", ")}.` };
    const versions = await ctx.db.query("baremes").withIndex("by_effective").order("desc").collect();
    const aLaDate = versions.find((b) => b.effectiveFrom === effectiveFrom);
    if (aLaDate) {
      if (aLaDate.mutuelleSurSalaireBase) return { fait: false, motif: `La version du ${effectiveFrom} calcule déjà la mutuelle sur le salaire de base.` };
      await ctx.db.patch(aLaDate._id, { mutuelleSurSalaireBase: true });
      await journaliser(ctx, { auteurNom: "Agent de déploiement (CLI)", action: "bareme_version", cible: effectiveFrom, detail: "Mutuelle sur le salaire de base (arbitrage RH du 08/12/2026)" });
      return { fait: true, mode: "version existante complétée", effectiveFrom };
    }
    const enVigueur = versions.find((b) => b.statut === "actif" && b.effectiveFrom <= effectiveFrom);
    if (!enVigueur) return { fait: false, motif: `Aucune version active en vigueur au ${effectiveFrom}.` };
    const { _id, _creationTime, ...taux } = enVigueur;
    const source = `${enVigueur.source} — mutuelle sur le salaire de base (RH, 08/12/2026), taux repris de la version du ${enVigueur.effectiveFrom}`;
    const id = await ctx.db.insert("baremes", { ...taux, mutuelleSurSalaireBase: true, effectiveFrom, source, controleLe: new Date().toISOString(), statut: "actif" });
    await journaliser(ctx, { auteurNom: "Agent de déploiement (CLI)", action: "bareme_version", cible: effectiveFrom, detail: source });
    return { fait: true, mode: "nouvelle version", id, effectiveFrom };
  },
});

// Honoraires des médecins (11/12/2026) — remplace le classeur « TABLEAUX MEDECINS » de la RH.
//
// Le calcul vit dans `lib/honorairesMedecins.ts`, pur et testé. Ce module lit, écrit, journalise
// et FIGE : à la clôture, chaque ligne garde son calcul ET la fiche telle qu'elle était (taux,
// payeur, NIU), pour qu'une attestation déposée se relise à l'identique même si la fiche change.
//
// Droit : celui de l'ancien écran « Retenue médecins » (`/retenues-medecins`), que ce module
// absorbe — les rôles déjà réglés gardent leur accès.
import { query, mutation, internalMutation, type QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requireDroit, requireEntiteSiFournie, verifierAppartenanceEntite } from "./lib/authz";
import { journaliser } from "./lib/journal";
import {
  CAC_PCT, PART_ESPECES_IMPOSABLE_PCT, TAUX_HONORAIRES, calculerHonoraires, cleFactureParDefaut,
  controlerHonoraires, estTauxHonoraires, ligneAttestation, repartition, tauxEffectifHonoraires,
  totaliser, type CalculHonoraires, type FicheHonoraires, type LigneAttestation, type Repartition,
} from "./lib/honorairesMedecins";

const MODULE = "/retenues-medecins";
const PAYEUR = v.optional(v.union(v.literal("SESAME"), v.literal("SOFINA")));
const REGLEMENT = v.union(v.literal("societe"), v.literal("momo"));
const CHAMPS = ["assurance", "especes", "scanner", "labo", "commission", "dette"] as const;

const versFiche = (m: Doc<"medecins">): FicheHonoraires => ({
  nom: m.nom, niu: m.niu, tauxBase: m.tauxBase, reglement: m.reglement,
  payeur: m.payeur, chequeCcei: m.chequeCcei, cleFacture: m.cleFacture,
});

async function clotureDe(ctx: QueryCtx, entiteId: Id<"entites"> | undefined, periode: string) {
  return (await ctx.db.query("cloturesHonoraires")
    .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect())[0] ?? null;
}

async function fichesDe(ctx: QueryCtx, entiteId: Id<"entites"> | undefined) {
  const rows = await ctx.db.query("medecins").withIndex("by_entite", (q) => q.eq("entiteId", entiteId)).collect();
  return rows.sort((a, b) => (a.ordre ?? 9999) - (b.ordre ?? 9999) || a.nom.localeCompare(b.nom, "fr"));
}

/** Le référentiel des médecins de la société. */
export const fiches = query({
  args: { entiteId: v.optional(v.id("entites")) },
  handler: async (ctx, { entiteId }) => {
    await requireDroit(ctx, MODULE);
    await requireEntiteSiFournie(ctx, entiteId);
    return (await fichesDe(ctx, entiteId)).map((m) => ({ ...m, cleFactureCalculee: m.cleFacture || cleFactureParDefaut(m.nom) }));
  },
});

export const enregistrerFiche = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    medecinId: v.optional(v.id("medecins")),
    nom: v.string(), niu: v.optional(v.string()),
    tauxBase: v.number(), motifTaux: v.optional(v.string()),
    reglement: REGLEMENT, payeur: PAYEUR, chequeCcei: v.boolean(),
    cleFacture: v.optional(v.string()), categorie: v.optional(v.string()),
    actif: v.boolean(),
  },
  handler: async (ctx, { entiteId, medecinId, ...f }) => {
    const me = await requireDroit(ctx, MODULE, "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    const nom = f.nom.trim().replace(/\s+/g, " ");
    if (!nom) throw new ConvexError("Nom requis.");
    if (!estTauxHonoraires(f.tauxBase)) throw new ConvexError("Taux attendu : 0 (exonéré), 5 ou 10 %.");
    if (f.tauxBase === 0 && !f.motifTaux?.trim()) throw new ConvexError("Un médecin exonéré doit porter le motif de son exonération.");
    if (f.reglement === "societe" && !f.payeur) throw new ConvexError("Choisissez la société payeuse : SESAME ou SOFINA.");
    const autres = await fichesDe(ctx, entiteId);
    if (autres.some((m) => m._id !== medecinId && m.nom.toLowerCase() === nom.toLowerCase()))
      throw new ConvexError(`${nom} a déjà une fiche.`);
    const doc = {
      nom, niu: f.niu?.trim() || undefined, tauxBase: f.tauxBase, motifTaux: f.motifTaux?.trim() || undefined,
      reglement: f.reglement, payeur: f.reglement === "societe" ? f.payeur : undefined,
      chequeCcei: f.reglement === "societe" && f.chequeCcei,
      cleFacture: f.cleFacture?.trim().toUpperCase() || undefined, categorie: f.categorie?.trim() || undefined,
      actif: f.actif,
    };
    let id = medecinId;
    if (medecinId) {
      const avant = await ctx.db.get(medecinId);
      if (!avant) throw new ConvexError("Fiche introuvable.");
      await verifierAppartenanceEntite(ctx, avant.entiteId, entiteId);
      await ctx.db.patch(medecinId, doc);
    } else {
      id = await ctx.db.insert("medecins", { ...doc, entiteId, ordre: autres.length + 1 });
    }
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "honoraires_fiche", cible: nom,
      detail: `taux ${doc.tauxBase} %${doc.motifTaux ? ` (${doc.motifTaux})` : ""} · ${doc.reglement === "momo" ? "OM/MoMo" : `${doc.payeur}${doc.chequeCcei ? " + chèque CCEI" : ""}`}`,
    });
    return { id };
  },
});

/** Clé de rapprochement avec Primes médecins, où le nom est un texte libre. */
const cleNom = (s: string) => cleFactureParDefaut(s);

export interface LigneEtat {
  medecinId: Id<"medecins">;
  ligneId: Id<"honorairesMois"> | null;
  fiche: FicheHonoraires & { categorie?: string; motifTaux?: string };
  saisie: Record<(typeof CHAMPS)[number], number>;
  notes?: string;
  calcul: CalculHonoraires;
  repartition: Repartition;
  attestation: LigneAttestation;
  /** Montant « Interprètes scanner » trouvé dans Primes médecins pour ce nom, ce mois-ci. */
  scannerPrimes: number | null;
}

/**
 * L'état d'un mois : une ligne par médecin actif (et par médecin inactif qui a une saisie).
 * Mois clôturé : les lignes FIGÉES, et rien d'autre — une fiche modifiée depuis ne les touche pas.
 */
export const etat = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    await requireDroit(ctx, MODULE);
    await requireEntiteSiFournie(ctx, entiteId);
    const cloture = await clotureDe(ctx, entiteId, periode);
    const saisies = await ctx.db.query("honorairesMois")
      .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect();
    const parMedecin = new Map(saisies.map((s) => [String(s.medecinId), s]));

    const scanner = new Map<string, number>();
    const primes = await ctx.db.query("primesMedecins")
      .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect();
    for (const p of primes)
      if (p.contexte === "stats" && p.categorie === "interpretes_scanner")
        scanner.set(cleNom(p.designation), (scanner.get(cleNom(p.designation)) ?? 0) + p.montant);

    const lignes: LigneEtat[] = [];
    if (cloture) {
      for (const s of saisies) if (s.fige) lignes.push({ ...(s.fige as LigneEtat), ligneId: s._id });
    } else {
      for (const m of await fichesDe(ctx, entiteId)) {
        const s = parMedecin.get(String(m._id));
        if (!m.actif && !s) continue;
        const fiche = { ...versFiche(m), categorie: m.categorie, motifTaux: m.motifTaux };
        const saisie = Object.fromEntries(CHAMPS.map((c) => [c, s?.[c] ?? 0])) as LigneEtat["saisie"];
        const calcul = calculerHonoraires(fiche, saisie);
        lignes.push({
          medecinId: m._id, ligneId: s?._id ?? null, fiche, saisie, notes: s?.notes, calcul,
          repartition: repartition(fiche, calcul), attestation: ligneAttestation(periode, fiche, calcul),
          scannerPrimes: scanner.get(cleNom(m.cleFacture || m.nom)) ?? null,
        });
      }
    }
    const saisis = lignes.filter((l) => l.calcul.revenuTotal || l.calcul.dette);
    const entite = entiteId ? await ctx.db.get(entiteId) : null;
    return {
      periode,
      cloture: cloture ? { le: cloture.clotureLe, par: cloture.parNom } : null,
      lignes,
      totaux: totaliser(saisis),
      anomalies: controlerHonoraires(saisis),
      regles: { partEspecesPct: PART_ESPECES_IMPOSABLE_PCT, cacPct: CAC_PCT, taux: TAUX_HONORAIRES.map((t) => ({ t, effectif: tauxEffectifHonoraires(t) })) },
      societe: entite ? {
        nom: entite.raisonSociale || entite.nom, adresse: entite.adresse ?? "", niu: entite.niu ?? "",
        cnps: entite.numeroCnps ?? "", telephone: entite.telephone ?? "",
      } : null,
    };
  },
});

export const saisir = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    medecinId: v.id("medecins"), periode: v.string(),
    assurance: v.number(), especes: v.number(), scanner: v.number(),
    labo: v.number(), commission: v.number(), dette: v.number(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { entiteId, medecinId, periode, notes, ...montants }) => {
    const me = await requireDroit(ctx, MODULE, "faire");
    if (!/^\d{4}-\d{2}$/.test(periode)) throw new ConvexError("Période au format AAAA-MM.");
    const m = await ctx.db.get(medecinId);
    if (!m) throw new ConvexError("Médecin introuvable.");
    await verifierAppartenanceEntite(ctx, m.entiteId, entiteId);
    if (await clotureDe(ctx, m.entiteId, periode)) throw new ConvexError("Mois clôturé : les honoraires sont figés.");
    for (const c of CHAMPS) {
      const x = montants[c];
      if (!Number.isInteger(x) || x < 0) throw new ConvexError(`${c} : montant entier positif attendu (FCFA).`);
    }
    const existant = (await ctx.db.query("honorairesMois")
      .withIndex("by_medecin_periode", (q) => q.eq("medecinId", medecinId).eq("periode", periode)).collect())[0];
    const doc = { ...montants, notes: notes?.trim() || undefined };
    if (existant) await ctx.db.patch(existant._id, doc);
    else await ctx.db.insert("honorairesMois", { ...doc, entiteId: m.entiteId, medecinId, periode });
    const c = calculerHonoraires(versFiche(m), montants);
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "honoraires_saisie", cible: `${periode} · ${m.nom}`,
      detail: `revenu ${c.revenuTotal} · impôt ${c.impot} · dette ${c.dette} · net ${c.net} FCFA`,
    });
    return { net: c.net, impot: c.impot };
  },
});

/** Clôture : fige chaque ligne saisie (calcul + fiche du moment). Irréversible sans motif. */
export const cloturer = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }) => {
    const me = await requireDroit(ctx, MODULE, "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    if (await clotureDe(ctx, entiteId, periode)) throw new ConvexError("Mois déjà clôturé.");
    const saisies = await ctx.db.query("honorairesMois")
      .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect();
    const lignes = [];
    for (const s of saisies) {
      const m = await ctx.db.get(s.medecinId);
      if (!m) continue;
      const fiche = { ...versFiche(m), categorie: m.categorie, motifTaux: m.motifTaux };
      const saisie = Object.fromEntries(CHAMPS.map((c) => [c, s[c]])) as LigneEtat["saisie"];
      const calcul = calculerHonoraires(fiche, saisie);
      if (!calcul.revenuTotal && !calcul.dette) continue;
      const ligne = {
        medecinId: m._id, fiche, saisie, notes: s.notes, calcul,
        repartition: repartition(fiche, calcul), attestation: ligneAttestation(periode, fiche, calcul), scannerPrimes: null,
      };
      await ctx.db.patch(s._id, { fige: ligne });
      lignes.push(ligne);
    }
    if (!lignes.length) throw new ConvexError("Aucun honoraire saisi ce mois-ci : rien à clôturer.");
    const totaux = totaliser(lignes);
    await ctx.db.insert("cloturesHonoraires", { entiteId, periode, clotureLe: Date.now(), parNom: me.nom ?? me.email ?? "", totaux });
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "honoraires_cloture", cible: periode,
      detail: `${lignes.length} médecin(s) · impôt ${totaux.impot} · CCEI ${totaux.ccei} · SESAME ${totaux.sesame} · SOFINA ${totaux.sofina} · MoMo ${totaux.momo} FCFA`,
    });
    return { medecins: lignes.length, impot: totaux.impot };
  },
});

/** Réouverture d'un mois clôturé : motif obligatoire, journalisée. Les lignes redeviennent calculées. */
export const rouvrir = mutation({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), motif: v.string() },
  handler: async (ctx, { entiteId, periode, motif }) => {
    const me = await requireDroit(ctx, MODULE, "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    if (!motif.trim()) throw new ConvexError("Motif de la réouverture requis.");
    const c = await clotureDe(ctx, entiteId, periode);
    if (!c) throw new ConvexError("Ce mois n'est pas clôturé.");
    for (const s of await ctx.db.query("honorairesMois")
      .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect())
      if (s.fige) await ctx.db.patch(s._id, { fige: undefined });
    await ctx.db.delete(c._id);
    await journaliser(ctx, {
      auteurId: me._id, auteurNom: me.nom ?? me.email, action: "honoraires_reouverture", cible: periode, detail: motif.trim(),
    });
    return { ok: true };
  },
});

/**
 * Reprise du référentiel depuis le classeur de la RH — idempotente, simulation par défaut.
 * Une fiche existante (même nom) n'est jamais écrasée : la RH a pu la corriger depuis.
 */
export const importerReferentiel = internalMutation({
  args: {
    entiteId: v.id("entites"), appliquer: v.optional(v.boolean()),
    medecins: v.array(v.object({
      nom: v.string(), niu: v.optional(v.string()), tauxBase: v.number(), motifTaux: v.optional(v.string()),
      reglement: REGLEMENT, payeur: PAYEUR, chequeCcei: v.boolean(),
      cleFacture: v.optional(v.string()), categorie: v.optional(v.string()),
    })),
  },
  handler: async (ctx, { entiteId, appliquer, medecins }) => {
    const existants = new Set((await fichesDe(ctx, entiteId)).map((m) => m.nom.toLowerCase()));
    const crees: string[] = [], ignores: string[] = [];
    let ordre = existants.size;
    for (const m of medecins) {
      const nom = m.nom.trim().replace(/\s+/g, " ");
      if (existants.has(nom.toLowerCase())) { ignores.push(nom); continue; }
      if (!estTauxHonoraires(m.tauxBase)) throw new ConvexError(`${nom} : taux ${m.tauxBase} inattendu.`);
      existants.add(nom.toLowerCase());
      crees.push(nom);
      if (appliquer) await ctx.db.insert("medecins", { ...m, nom, entiteId, actif: true, ordre: ++ordre });
    }
    return { applique: !!appliquer, crees: crees.length, ignores, apercu: crees.slice(0, 5) };
  },
});

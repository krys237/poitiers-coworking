// Honoraires des médecins (11/12/2026) — remplace le classeur « TABLEAUX MEDECINS » de la RH.
//
// Le calcul vit dans `lib/honorairesMedecins.ts`, pur et testé. Ce module lit, écrit, journalise
// et FIGE : à la clôture, chaque ligne garde son calcul ET la fiche telle qu'elle était (taux,
// payeur, NIU), pour qu'une attestation déposée se relise à l'identique même si la fiche change.
//
// Droit : celui de l'ancien écran « Retenue médecins » (`/retenues-medecins`), que ce module
// absorbe — les rôles déjà réglés gardent leur accès.
import { query, mutation, internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, requireDroit, requireEntiteSiFournie, verifierAppartenanceEntite } from "./lib/authz";
import { journaliser } from "./lib/journal";
import { identiteEntite } from "./lib/tenant";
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
    telephone: v.optional(v.string()), email: v.optional(v.string()),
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
    if (f.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) throw new ConvexError("Adresse e-mail invalide.");
    if (autres.some((m) => m._id !== medecinId && m.nom.toLowerCase() === nom.toLowerCase()))
      throw new ConvexError(`${nom} a déjà une fiche.`);
    const doc = {
      nom, niu: f.niu?.trim() || undefined, tauxBase: f.tauxBase, motifTaux: f.motifTaux?.trim() || undefined,
      reglement: f.reglement, payeur: f.reglement === "societe" ? f.payeur : undefined,
      chequeCcei: f.reglement === "societe" && f.chequeCcei,
      cleFacture: f.cleFacture?.trim().toUpperCase() || undefined, categorie: f.categorie?.trim() || undefined,
      telephone: f.telephone?.replace(/[^\d+]/g, "") || undefined, email: f.email?.trim().toLowerCase() || undefined,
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
  /** Coordonnées ACTUELLES de la fiche — jamais figées : un numéro corrigé sert aussi aux mois clos. */
  contact?: { telephone?: string; email?: string };
  dernierEnvoi?: Doc<"honorairesMois">["envois"] extends (infer E)[] | undefined ? E : never;
}

/** Les lignes d'un mois : figées si le mois est clos, calculées sinon. Partagé par l'écran et l'envoi. */
async function lignesDuMois(ctx: QueryCtx, entiteId: Id<"entites"> | undefined, periode: string) {
  const cloture = await clotureDe(ctx, entiteId, periode);
  const saisies = await ctx.db.query("honorairesMois")
    .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect();
  const parMedecin = new Map(saisies.map((s) => [String(s.medecinId), s]));
  const fiches = await fichesDe(ctx, entiteId);
  const ficheDe = new Map(fiches.map((m) => [String(m._id), m]));

  const scanner = new Map<string, number>();
  const primes = await ctx.db.query("primesMedecins")
    .withIndex("by_entite_periode", (q) => q.eq("entiteId", entiteId).eq("periode", periode)).collect();
  for (const p of primes)
    if (p.contexte === "stats" && p.categorie === "interpretes_scanner")
      scanner.set(cleNom(p.designation), (scanner.get(cleNom(p.designation)) ?? 0) + p.montant);

  const contactDe = (id: string) => { const m = ficheDe.get(id); return { telephone: m?.telephone, email: m?.email }; };
  const lignes: LigneEtat[] = [];
  if (cloture) {
    for (const s of saisies) if (s.fige) lignes.push({
      ...(s.fige as LigneEtat), ligneId: s._id, contact: contactDe(String(s.medecinId)), dernierEnvoi: s.envois?.at(-1),
    });
  } else {
    for (const m of fiches) {
      const s = parMedecin.get(String(m._id));
      if (!m.actif && !s) continue;
      const fiche = { ...versFiche(m), categorie: m.categorie, motifTaux: m.motifTaux };
      const saisie = Object.fromEntries(CHAMPS.map((c) => [c, s?.[c] ?? 0])) as LigneEtat["saisie"];
      const calcul = calculerHonoraires(fiche, saisie);
      lignes.push({
        medecinId: m._id, ligneId: s?._id ?? null, fiche, saisie, notes: s?.notes, calcul,
        repartition: repartition(fiche, calcul), attestation: ligneAttestation(periode, fiche, calcul),
        scannerPrimes: scanner.get(cleNom(m.cleFacture || m.nom)) ?? null,
        contact: { telephone: m.telephone, email: m.email }, dernierEnvoi: s?.envois?.at(-1),
      });
    }
  }
  return { cloture, lignes };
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
    const { cloture, lignes } = await lignesDuMois(ctx, entiteId, periode);
    const saisis = lignes.filter((l) => l.calcul.revenuTotal || l.calcul.dette);
    const id = await identiteEntite(ctx, entiteId);
    return {
      periode,
      cloture: cloture ? { le: cloture.clotureLe, par: cloture.parNom } : null,
      lignes,
      totaux: totaliser(saisis),
      anomalies: controlerHonoraires(saisis),
      regles: { partEspecesPct: PART_ESPECES_IMPOSABLE_PCT, cacPct: CAC_PCT, taux: TAUX_HONORAIRES.map((t) => ({ t, effectif: tauxEffectifHonoraires(t) })) },
      societe: { nom: id.nom, adresse: id.adresse ?? "", niu: id.niu ?? "", cnps: id.numeroCnps ?? "", telephone: id.telephone ?? "" },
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

// --- Coupons : PDF et envoi (actions Node dans `honorairesPdf.ts`) ---------------------------

/** Ce qu'il faut pour fabriquer et envoyer des coupons. Droit vérifié ici : l'action n'a pas de base. */
export const couponsPourEnvoi = internalQuery({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), medecinIds: v.optional(v.array(v.id("medecins"))), envoi: v.optional(v.boolean()) },
  handler: async (ctx, { entiteId, periode, medecinIds, envoi }) => {
    await requireDroit(ctx, MODULE, envoi ? "faire" : "voir");
    await requireEntiteSiFournie(ctx, entiteId);
    const { cloture, lignes } = await lignesDuMois(ctx, entiteId, periode);
    const voulus = medecinIds ? new Set(medecinIds.map(String)) : null;
    const id = await identiteEntite(ctx, entiteId);
    return {
      valide: !!cloture,
      societe: { nom: id.nom, adresse: id.adresse ?? "", niu: id.niu ?? "", telephone: id.telephone ?? "", emailExpediteur: id.emailExpediteur },
      lignes: lignes.filter((l) => (l.calcul.revenuTotal || l.calcul.dette) && (!voulus || voulus.has(String(l.medecinId)))),
    };
  },
});

/** Trace un envoi sur la ligne du mois (la crée au besoin) et au journal. */
export const noterEnvoi = internalMutation({
  args: {
    entiteId: v.optional(v.id("entites")), periode: v.string(), medecinId: v.id("medecins"),
    canal: v.union(v.literal("whatsapp"), v.literal("email")),
    statut: v.union(v.literal("envoye"), v.literal("simule"), v.literal("echec")),
    mode: v.union(v.literal("reel"), v.literal("simulation")),
    destinataire: v.optional(v.string()), erreur: v.optional(v.string()),
  },
  handler: async (ctx, { entiteId, periode, medecinId, ...e }) => {
    const ligne = (await ctx.db.query("honorairesMois")
      .withIndex("by_medecin_periode", (q) => q.eq("medecinId", medecinId).eq("periode", periode)).collect())[0];
    const envoi = { ...e, le: Date.now() };
    if (ligne) await ctx.db.patch(ligne._id, { envois: [...(ligne.envois ?? []), envoi].slice(-20) });
    const m = await ctx.db.get(medecinId);
    const auteur = await getCurrentUser(ctx);
    await ctx.db.insert("journalActivite", {
      date: new Date().toISOString(), action: "honoraires_envoi", entiteId,
      auteurId: auteur?._id, auteurNom: auteur?.nom ?? auteur?.email,
      cible: `${periode} · ${m?.nom ?? ""}`,
      detail: `coupon ${e.canal} · ${e.statut} (${e.mode})${e.erreur ? ` · ${e.erreur}` : ""}`,
    });
  },
});

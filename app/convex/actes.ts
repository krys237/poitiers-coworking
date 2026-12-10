// Actes RH (lot R11) — attestations, notifications, stages et contrats.
//
// Ce que ça remplace : aujourd'hui la RH ouvre un fichier Word, remplace les pointillés à la
// main, et pour une attestation de salaire recopie SEIZE montants depuis le bulletin. Ici elle
// choisit le salarié, la période, et tout ce que le système sait est déjà en place.
//
// Les modèles vivent en BASE et non dans le code : elle doit pouvoir corriger une formulation
// sans nous. `lib/actes.MODELES_DEFAUT` ne sert qu'à l'amorçage.

import { query, mutation, internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { requireDroit, requireEntiteSiFournie, verifierAppartenanceEntite } from "./lib/authz";
import { identiteEntite } from "./lib/tenant";
import { bulletinsPourPeriode } from "./lib/calculBulletins";
import { salaireDeBase } from "./lib/paie";
import { identitePourSociete, societePrincipale } from "./lib/societes";
import {
  MODELES_DEFAUT, champsManquants, construireReference, normaliserReference, prochaineSequence,
  referenceDejaPrise, rendreActe, validerModele, type ChampActe, type ModeleActe,
} from "./lib/actes";

// Même convention que les autres modules Convex du projet.
const SOCIETE = v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"));

const aujourdHui = () => new Date().toISOString().slice(0, 10);
const fmtDate = (iso?: string) =>
  iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) : "";
const fmtMontant = (n: unknown) =>
  typeof n === "number" ? Math.round(n).toLocaleString("fr-FR").replace(/ /g, " ") : "";

/** Les modèles disponibles, amorcés par défaut tant que la table est vide. */
export const modeles = query({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/employes");
    const enBase = (await ctx.db.query("modelesActes").collect()).filter((m) => m.actif);
    if (enBase.length) {
      enBase.sort((a, b) => a.ordre - b.ordre);
      return { source: "base" as const, modeles: enBase as unknown as ModeleActe[] };
    }
    // Tant qu'elle n'a rien personnalisé, le catalogue du code fait foi — l'écran marche
    // immédiatement, sans attendre un amorçage.
    return { source: "defaut" as const, modeles: MODELES_DEFAUT };
  },
});

/** Charge les modèles par défaut en base, pour qu'ils deviennent modifiables. Idempotent. */
export const initialiserModeles = mutation({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/employes", "faire");
    const deja = new Set((await ctx.db.query("modelesActes").collect()).map((m) => m.code));
    let ajoutes = 0;
    for (const m of MODELES_DEFAUT) {
      if (deja.has(m.code)) continue;
      const erreurs = validerModele(m);
      if (erreurs.length) throw new ConvexError(`Modèle ${m.code} incohérent : ${erreurs.join(" ")}`);
      await ctx.db.insert("modelesActes", versLigne(m));
      ajoutes++;
    }
    return { ajoutes, dejaPresents: deja.size };
  },
});

/** Un modèle du catalogue, tel qu'il se range dans `modelesActes`. */
function versLigne(m: ModeleActe) {
  return {
    code: m.code, libelle: m.libelle, famille: m.famille, corps: m.corps,
    champs: champsVersLigne(m.champs),
    formatReference: m.formatReference, ordre: m.ordre, actif: true,
  };
}
const champsVersLigne = (champs: ChampActe[]) =>
  champs.map((c) => ({
    nom: c.nom, libelle: c.libelle, type: c.type, obligatoire: c.obligatoire,
    source: { de: c.source.de, cle: (c.source as any).cle },
    aide: c.aide,
  }));

/**
 * Les actes de la SÉRIE de numérotation d'un modèle : tous ceux dont le modèle partage le même
 * format de référence, dans la société quand elle est connue.
 *
 * Avant le 08/12/2026 la série était celle du seul modèle. Les deux attestations de présence
 * (affilié / non affilié) partagent `{n}/PP/MC/DAF/NG/…` : compter par modèle leur aurait
 * attribué à toutes deux `001/PP/MC/DAF/NG/12-2026`.
 */
async function referencesDeLaSerie(ctx: any, format: string, entiteId?: Id<"entites">) {
  const codes = new Set(MODELES_DEFAUT.filter((m) => m.formatReference === format).map((m) => m.code));
  for (const m of await ctx.db.query("modelesActes").collect())
    if (m.formatReference === format) codes.add(m.code);
  const actes = entiteId
    ? await ctx.db.query("actes").withIndex("by_entite_date", (q: any) => q.eq("entiteId", entiteId)).collect()
    : (await Promise.all([...codes].map((code) =>
        ctx.db.query("actes").withIndex("by_modele", (q: any) => q.eq("modeleCode", code)).collect()))).flat();
  return (actes as any[])
    .filter((a) => codes.has(a.modeleCode) && a.reference)
    .map((a) => ({ reference: a.reference as string, annuleLe: (a.annuleLe ?? null) as string | null }));
}

const referenceProposee = async (ctx: any, format: string, date: string, entiteId?: Id<"entites">) =>
  construireReference(
    format,
    // Un format sans année (`{n}/CA/PP/DAF/DRH`) numérote en continu, sans repartir à 1 en janvier.
    prochaineSequence(
      (await referencesDeLaSerie(ctx, format, entiteId)).map((a) => a.reference),
      format.includes("{aaaa}") ? +date.slice(0, 4) : null,
    ),
    date,
  );

async function modeleDe(ctx: any, code: string): Promise<ModeleActe> {
  const enBase = await ctx.db.query("modelesActes").withIndex("by_code", (q: any) => q.eq("code", code)).unique();
  if (enBase) return enBase as ModeleActe;
  const defaut = MODELES_DEFAUT.find((m) => m.code === code);
  if (!defaut) throw new ConvexError(`Modèle d'acte inconnu : ${code}`);
  return defaut;
}

/**
 * Valeurs proposées pour un acte : tout ce que le système sait déjà.
 * C'est le cœur du lot — pour une attestation de salaire, les seize montants viennent du
 * bulletin de la période et la RH n'a plus qu'à préciser la situation.
 */
export const preparer = query({
  args: {
    code: v.string(), employeId: v.optional(v.id("employes")), periode: v.optional(v.string()),
    // Société émettrice. Pour un contrat d'embauche la fiche n'a pas encore de rattachement :
    // la RH la choisit. Sinon c'est la société principale de l'employé.
    societe: v.optional(SOCIETE),
    /**
     * Signataire retenu, parmi `modele.signataires` (lot N4). Absent = le premier déclaré, qui est
     * le défaut du modèle Word.
     */
    signataireCle: v.optional(v.string()),
    // Société de l'écran : la série de numérotation est propre à chaque société.
    entiteId: v.optional(v.id("entites")),
  },
  handler: async (ctx, { code, employeId, periode, societe, signataireCle, entiteId }) => {
    await requireDroit(ctx, "/employes");
    await requireEntiteSiFournie(ctx, entiteId);
    const modele = await modeleDe(ctx, code);
    const employe = employeId ? await ctx.db.get(employeId) : null;
    if (employe) await verifierAppartenanceEntite(ctx, employe.entiteId, entiteId);
    const entiteScope = entiteId ?? employe?.entiteId;
    const entreprise = await identiteEntite(ctx, entiteScope);
    const parametres = await ctx.db.query("parametresEntreprise").first();

    // L'identité juridique vient de la SOCIÉTÉ ÉMETTRICE, pas de l'entreprise en bloc : SESAME,
    // SOFINA et SGC sont des personnes morales distinctes, et un contrat signé par l'une ne peut
    // pas porter le numéro de registre du commerce d'une autre. Chaque champ non renseigné sur la
    // société reprend celui de l'entité active, et le repli est signalé.
    let emettrice = societe as string | undefined;
    if (!emettrice && employe) {
      const lignes = await ctx.db.query("rattachements")
        .withIndex("by_employe", (q) => q.eq("employeId", employe._id)).collect();
      emettrice = societePrincipale(employe as any, lignes as any);
    }
    const identite = identitePourSociete(emettrice ?? "", entreprise.societes, {
      nom: entreprise.nom, adresse: entreprise.adresse, niu: entreprise.niu,
      numeroCnps: entreprise.numeroCnps, dirigeant: entreprise.dirigeant,
      registreCommerce: entreprise.registreCommerce,
    });

    // Le bulletin n'est chargé que si un champ en dépend : inutile de calculer tout un mois
    // pour une attestation de reprise de service.
    const besoinBulletin = modele.champs.some((c) => c.source.de === "bulletin");
    let bulletin: any = null;
    let avertissement: string | null = null;
    if (besoinBulletin && employe && periode) {
      const r = await bulletinsPourPeriode(ctx, periode, entiteScope);
      bulletin = r.bulletins.find((b) => String(b.employeId) === String(employeId)) ?? null;
      if (!bulletin) avertissement = `Aucun bulletin pour ${periode} : les montants restent à saisir.`;
    } else if (besoinBulletin && !periode) {
      avertissement = "Choisissez une période pour que les montants du bulletin se pré-remplissent.";
    }

    const d = bulletin?.details;
    const a = d?.assiettes;
    const duBulletin: Record<string, unknown> = bulletin
      ? {
          salaireBase: d?.salaireBase, anciennete: d?.anciennete, primeAssiduite: undefined,
          transport: undefined, indemniteLogement: undefined, primeSalissure: undefined, primeLait: undefined,
          cnpsSalarie: d?.cnpsSalarie, irpp: d?.irpp, cac: d?.cac, tdl: d?.tdl, rav: d?.rav,
          cfcSalarie: bulletin.cotisations?.find((c: any) => c.code === "44724")?.retenue,
          salaireTaxable: a?.taxable, salaireCotisable: a?.cotisablePlafonne, net: bulletin.net,
          ...Object.fromEntries(
            (bulletin.lignesGain ?? []).map((g: any) => [g.code, g.gain]),
          ),
        }
      : {};
    // Les primes nommées se lisent par leur code de rubrique.
    if (bulletin) {
      duBulletin.transport = duBulletin["66121"];
      duBulletin.primeAssiduite = duBulletin["66122"];
      duBulletin.indemniteLogement = duBulletin["6631"];
      duBulletin.primeSalissure = duBulletin["6632"];
      duBulletin.primeLait = duBulletin["6634"];
    }

    const signataires = (modele as any).signataires as
      | { cle: string; libelle: string; qualite: string }[]
      | undefined ?? [];
    const retenu = signataires.find((x) => x.cle === signataireCle) ?? signataires[0]
      ?? { cle: "responsableRH", libelle: "Responsable RH", qualite: "" };

    const valeurs: Record<string, string> = {};
    for (const c of modele.champs as ChampActe[]) {
      const s: any = c.source;
      let brut: unknown;
      if (s.de === "aujourdhui") brut = aujourdHui();
      else if (s.de === "entreprise") {
        // `responsableRH` est un visa interne, commun aux trois sociétés ; les autres clés
        // (niu, registreCommerce, dirigeant, adresse) sont propres à la société émettrice.
        brut = s.cle in identite ? (identite as any)[s.cle] : (parametres as any)?.[s.cle];
      }
      else if (s.de === "employe") {
        brut = s.cle === "salaireBase" && employe ? salaireDeBase(employe) : (employe as any)?.[s.cle];
      } else if (s.de === "bulletin") brut = duBulletin[s.cle];
      // Signataire AU CHOIX (lot N4) : la clé retenue remplace celle du modèle, et la qualité
      // suit — un acte signé par la RH ne peut pas annoncer « Directeur Général ».
      if (signataires.length && (c.nom === "signataire" || c.nom === "qualiteSignataire")) {
        brut = c.nom === "signataire"
          ? (parametres as any)?.[retenu.cle] ?? identite.dirigeant
          : retenu.qualite;
      }
      if (brut === undefined || brut === null || brut === "") continue;
      valeurs[c.nom] =
        c.type === "montant" ? fmtMontant(brut)
        : c.type === "date" ? fmtDate(String(brut))
        : String(brut);
    }

    // Référence PROPOSÉE (08/12/2026) : le prochain numéro de la série, affiché dans un champ que la
    // RH peut remplacer. Calculée pour aujourd'hui ; si elle n'y touche pas, `generer` la
    // recalcule à la délivrance, avec la date de l'acte.
    if (modele.formatReference)
      valeurs.reference = await referenceProposee(ctx, modele.formatReference, aujourdHui(), entiteScope);

    // Un contrat sans numéro de registre du commerce sort avec des pointillés à la place de
    // l'identification légale de l'employeur. Ça se dit AVANT la délivrance, pas après.
    const identiteIncomplete = modele.champs.some(
      (c: ChampActe) => c.source.de === "entreprise" && identite.manquants.includes((c.source as any).cle),
    );

    return {
      modele,
      valeurs,
      avertissement,
      signataires,
      signataireRetenu: retenu.cle,
      identite: {
        societe: identite.societe || null,
        raisonSociale: identite.raisonSociale,
        herites: identite.heritesDeLEntreprise,
        manquants: identite.manquants,
        incomplete: identiteIncomplete,
      },
      aSaisir: (modele.champs as ChampActe[]).filter((c) => !valeurs[c.nom]).map((c) => c.nom),
      apercu: rendreActe(modele.corps, valeurs),
    };
  },
});

/**
 * Délivre l'acte : fige son texte, lui attribue sa référence et l'archive.
 * Le corps rendu est STOCKÉ et non recalculé — un acte remis au salarié doit pouvoir être
 * retrouvé à l'identique, même si le modèle est corrigé ensuite.
 */
export const generer = mutation({
  args: {
    entiteId: v.optional(v.id("entites")),
    code: v.string(),
    employeId: v.optional(v.id("employes")),
    periode: v.optional(v.string()),
    valeurs: v.record(v.string(), v.string()),
  },
  handler: async (ctx, { entiteId, code, employeId, periode, valeurs }) => {
    const me = await requireDroit(ctx, "/employes", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    const modele = await modeleDe(ctx, code);

    const date = valeurs.date && /^\d{2}\/\d{2}\/\d{4}$/.test(valeurs.date)
      ? `${valeurs.date.slice(6)}-${valeurs.date.slice(3, 5)}-${valeurs.date.slice(0, 2)}`
      : aujourdHui();

    // Référence AVANT le rendu : le corps peut porter {{reference}}.
    // Saisie par la RH → elle prime, à condition de ne pas être déjà portée par un acte en cours
    // de la même série. Absente → le prochain numéro, calculé ici et non repris de l'écran :
    // c'est la mutation, transactionnelle, qui garantit qu'aucun autre acte ne l'a pris entretemps.
    let reference: string | undefined;
    if (modele.formatReference) {
      const saisie = normaliserReference(valeurs.reference);
      if (saisie) {
        if (referenceDejaPrise(await referencesDeLaSerie(ctx, modele.formatReference, entiteId), saisie))
          throw new ConvexError(`La référence ${saisie} est déjà portée par un acte délivré. Choisissez-en une autre, ou annulez d'abord l'acte qui la porte.`);
        reference = saisie;
      } else {
        reference = await referenceProposee(ctx, modele.formatReference, date, entiteId);
      }
    }
    const completes = reference ? { ...valeurs, reference } : valeurs;

    const manquants = champsManquants(modele, completes);
    if (manquants.length)
      throw new ConvexError(`Champs obligatoires non renseignés : ${manquants.map((c) => c.libelle).join(", ")}.`);

    const employe = employeId ? await ctx.db.get(employeId) : null;
    if (employe) await verifierAppartenanceEntite(ctx, employe.entiteId, entiteId);
    const entiteScope = entiteId ?? employe?.entiteId;
    const id = await ctx.db.insert("actes", {
      entiteId: entiteScope,
      modeleCode: code,
      employeId: employeId ?? undefined,
      nomBeneficiaire: completes.nom || employe?.nom || "—",
      reference,
      periode,
      valeurs: completes,
      corpsRendu: rendreActe(modele.corps, completes),
      genereLe: new Date().toISOString(),
      genereParId: me._id,
      genereParNom: me.name ?? me.email,
    });
    return { id, reference };
  },
});

/** Les actes délivrés, du plus récent au plus ancien. */
export const historique = query({
  args: { entiteId: v.optional(v.id("entites")), employeId: v.optional(v.id("employes")), limite: v.optional(v.number()) },
  handler: async (ctx, { entiteId, employeId, limite }) => {
    await requireDroit(ctx, "/employes");
    await requireEntiteSiFournie(ctx, entiteId);
    if (employeId) {
      const emp = await ctx.db.get(employeId);
      if (emp) await verifierAppartenanceEntite(ctx, emp.entiteId, entiteId);
    }
    const lignesBrutes = employeId
      ? await ctx.db.query("actes").withIndex("by_employe", (q) => q.eq("employeId", employeId)).collect()
      : entiteId
        ? await ctx.db.query("actes").withIndex("by_entite_date", (q) => q.eq("entiteId", entiteId)).order("desc").take(limite ?? 100)
        : await ctx.db.query("actes").withIndex("by_date").order("desc").take(limite ?? 100);
    const lignes = entiteId
      ? lignesBrutes.filter((a) => !a.entiteId || String(a.entiteId) === String(entiteId))
      : lignesBrutes;
    lignes.sort((a, b) => b.genereLe.localeCompare(a.genereLe));
    const libelles = new Map(MODELES_DEFAUT.map((m) => [m.code, m.libelle]));
    for (const m of await ctx.db.query("modelesActes").collect()) libelles.set(m.code, m.libelle);
    return lignes.map((a) => ({
      _id: a._id, modeleCode: a.modeleCode, modeleLibelle: libelles.get(a.modeleCode) ?? a.modeleCode,
      nomBeneficiaire: a.nomBeneficiaire, reference: a.reference ?? null, periode: a.periode ?? null,
      genereLe: a.genereLe, genereParNom: a.genereParNom ?? null,
      annuleLe: a.annuleLe ?? null, corpsRendu: a.corpsRendu,
    }));
  },
});

/**
 * Annule un acte délivré sans l'effacer : il reste lisible, barré, avec son motif.
 * Supprimer un acte remis au salarié effacerait la trace d'un document qui circule.
 */
export const annuler = mutation({
  args: { id: v.id("actes"), motif: v.string() },
  handler: async (ctx, { id, motif }) => {
    await requireDroit(ctx, "/employes", "faire");
    if (!motif.trim()) throw new ConvexError("Un motif d'annulation est obligatoire.");
    const a = await ctx.db.get(id);
    if (!a) throw new ConvexError("Acte introuvable.");
    await verifierAppartenanceEntite(ctx, a.entiteId);
    if (a.annuleLe) throw new ConvexError("Cet acte est déjà annulé.");
    await ctx.db.patch(id, { annuleLe: new Date().toISOString(), annuleMotif: motif.trim() });
  },
});

/** Un acte délivré, pour la génération de son PDF. Son texte est figé : jamais recalculé. */
export const pourPdf = query({
  args: { id: v.id("actes") },
  handler: async (ctx, { id }) => {
    await requireDroit(ctx, "/employes");
    const a = await ctx.db.get(id);
    if (!a) throw new ConvexError("Acte introuvable.");
    await verifierAppartenanceEntite(ctx, a.entiteId);
    const enBase = await ctx.db.query("modelesActes").withIndex("by_code", (q) => q.eq("code", a.modeleCode)).unique();
    const libelle =
      enBase?.libelle ?? MODELES_DEFAUT.find((m) => m.code === a.modeleCode)?.libelle ?? a.modeleCode;
    return {
      corpsRendu: a.corpsRendu,
      modeleLibelle: libelle,
      nomBeneficiaire: a.nomBeneficiaire,
      reference: a.reference ?? null,
      annuleLe: a.annuleLe ?? null,
    };
  },
});

/**
 * Porte en base les deux attestations de présence (08/12/2026). Les modèles vivent en base dès
 * qu'ils y ont été chargés — c'est le cas en recette et en production — si bien qu'une
 * modification du catalogue du code n'y arrive jamais seule.
 *
 *  1. `ATT_PRESENCE` devient la version « affilié CNPS » : nouveau libellé, numéro CNPS
 *     obligatoire. Le corps ne change pas. Mise à jour REFUSÉE si le corps en base n'est plus
 *     celui d'origine : ce serait écraser une formulation corrigée par la RH.
 *  2. `ATT_PRESENCE_NON_AFFILIE` est ajouté s'il manque.
 *
 * Idempotente, et rend le compte rendu de ce qu'elle a fait et refusé. Ne fait rien sur une base
 * sans modèles : le catalogue du code y fait déjà foi.
 *   npx convex run --prod actes:mettreAJourModelesPresence
 */
export const mettreAJourModelesPresence = internalMutation({
  args: {},
  handler: async (ctx) => {
    const compteRendu: string[] = [];
    const enBase = await ctx.db.query("modelesActes").collect();
    if (!enBase.length) return { compteRendu: ["Aucun modèle en base : le catalogue du code fait foi, rien à faire."] };

    const affilie = MODELES_DEFAUT.find((m) => m.code === "ATT_PRESENCE")!;
    const nonAffilie = MODELES_DEFAUT.find((m) => m.code === "ATT_PRESENCE_NON_AFFILIE")!;

    const actuel = enBase.find((m) => m.code === "ATT_PRESENCE");
    if (!actuel) {
      compteRendu.push("ATT_PRESENCE absent de la base : non recréé (la RH l'a peut-être retiré).");
    } else if (actuel.libelle === affilie.libelle) {
      compteRendu.push("ATT_PRESENCE déjà à jour.");
    } else if (actuel.corps !== affilie.corps) {
      compteRendu.push("ATT_PRESENCE REFUSÉ : son corps en base diffère du modèle d'origine — formulation retouchée, à reprendre à la main.");
    } else {
      await ctx.db.patch(actuel._id, { libelle: affilie.libelle, champs: champsVersLigne(affilie.champs) });
      compteRendu.push(`ATT_PRESENCE renommé « ${affilie.libelle} », numéro CNPS rendu obligatoire.`);
    }

    if (enBase.some((m) => m.code === nonAffilie.code)) {
      compteRendu.push(`${nonAffilie.code} déjà présent.`);
    } else {
      const erreurs = validerModele(nonAffilie);
      if (erreurs.length) throw new ConvexError(`Modèle ${nonAffilie.code} incohérent : ${erreurs.join(" ")}`);
      await ctx.db.insert("modelesActes", versLigne(nonAffilie));
      compteRendu.push(`${nonAffilie.code} ajouté.`);
    }
    return { compteRendu };
  },
});

/** Les quatre modèles versés par la RH le 08/12/2026 (dossier `modele/new`). */
const MODELES_DU_08_12 = ["ATT_COLLABORATION", "CONGE_DIPE", "CONGE_DIPE_SUPPLEMENTAIRE", "CONGE_HORS_DIPE"];

/**
 * Ajoute en base les quatre modèles du 08/12/2026 — et eux seuls, nommément : un code absent de
 * la base n'est pas forcément un oubli. Idempotente, rend son compte rendu. Ne fait rien sur une
 * base sans modèles : le catalogue du code y fait déjà foi.
 *   npx convex run --prod actes:ajouterModelesDu0812
 */
export const ajouterModelesDu0812 = internalMutation({
  args: {},
  handler: async (ctx) => {
    const enBase = await ctx.db.query("modelesActes").collect();
    if (!enBase.length) return { compteRendu: ["Aucun modèle en base : le catalogue du code fait foi, rien à faire."] };
    const deja = new Set(enBase.map((m) => m.code));
    const compteRendu: string[] = [];
    for (const code of MODELES_DU_08_12) {
      if (deja.has(code)) { compteRendu.push(`${code} déjà présent.`); continue; }
      const m = MODELES_DEFAUT.find((x) => x.code === code);
      if (!m) throw new ConvexError(`Modèle ${code} absent du catalogue du code.`);
      const erreurs = validerModele(m);
      if (erreurs.length) throw new ConvexError(`Modèle ${code} incohérent : ${erreurs.join(" ")}`);
      await ctx.db.insert("modelesActes", versLigne(m));
      compteRendu.push(`${code} ajouté.`);
    }
    return { compteRendu };
  },
});

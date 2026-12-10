// DIPE — état mensuel pour les impôts et la CNPS (lot R3), dû avant le 15 du mois suivant.
// La logique de mise en forme, de récapitulatif et de comparaison est PURE (`lib/dipe.ts`) :
// l'écran l'importe pour comparer le classeur de la RH sans rien envoyer au serveur.

import { query } from "./_generated/server";
import { v } from "convex/values";
import { requireDroit, requireEntiteSiFournie } from "./lib/authz";
import { identiteEntite } from "./lib/tenant";
import { bulletinsPourPeriode } from "./lib/calculBulletins";
import {
  declarantPourSociete, grouperParSociete, ligneDipe, recapitulatifDipe,
  type LigneDipe, type SourceBulletin,
} from "./lib/dipe";
import { SOCIETES } from "./lib/societes";

const SOCIETE = v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"));
import { rubriquesPourPeriode } from "./rubriques";
import { statutDocument } from "./lib/immatriculation";
import type { Assiettes } from "./lib/rubriques";
import type { LigneCotisation, LigneGain } from "./lib/paie";

const retenue = (c: LigneCotisation[], code: string) =>
  c.find((x) => x.code === code)?.retenue ?? 0;
const patronale = (c: LigneCotisation[], code: string) =>
  c.find((x) => x.code === code)?.chargePatronale ?? 0;

/** Montant par code de rubrique ; les lignes libres de même code sont cumulées. */
function gainsParCode(lignes: LigneGain[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lignes) if (l.gain) out[l.code] = (out[l.code] ?? 0) + l.gain;
  return out;
}

/**
 * Les mois clôturés AVANT le lot R2 ont un snapshot sans les quatre assiettes. On les
 * reconstitue alors au mieux depuis les champs disponibles, et la ligne est marquée comme
 * telle : il ne faut pas laisser croire que l'assiette a été calculée par le nouveau moteur.
 */
function assiettesOuRepli(
  details: { brutTaxable: number; baseCnps: number; assiettes?: Assiettes } | undefined,
  brut: number,
): { assiettes: Assiettes; reconstituees: boolean } {
  if (details?.assiettes) return { assiettes: details.assiettes, reconstituees: false };
  const taxable = details?.brutTaxable ?? brut;
  const cotisable = details?.baseCnps ?? brut;
  return {
    reconstituees: true,
    assiettes: {
      brut,
      brutIntermediaire: taxable,
      avantagesEvalues: 0,
      avantagesRetenus: 0,
      taxable,
      cotisable,
      cotisablePlafonne: cotisable,
      cotisableAtmp: cotisable,
      allocConge: 0,
      detail: [],
    },
  };
}

/**
 * L'état du mois, pour UNE société déclarante ou pour toutes.
 *
 * « SESAME déclare de son côté » (20/10/2026) : chaque société dépose son propre DIPE sous son
 * propre NIU et son propre numéro CNPS, et n'y reprend que ce qu'elle a versé. `societe` absente
 * rend l'état consolidé des trois — utile pour la vue d'ensemble de la RH, jamais à déposer tel
 * quel : ce n'est la déclaration de personne.
 */
export const etat = query({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), societe: v.optional(SOCIETE) },
  handler: async (ctx, { entiteId, periode, societe }) => {
    // Le DIPE sert la RH et le comptable : son propre module, visible dès le niveau 3.
    await requireDroit(ctx, "/paie/dipe");
    await requireEntiteSiFournie(ctx, entiteId);

    const r = await bulletinsPourPeriode(ctx, periode, entiteId);
    const rubriques = await rubriquesPourPeriode(ctx, periode, entiteId);
    const entreprise = await identiteEntite(ctx, entiteId);

    const lignes: LigneDipe[] = [];
    let reconstituees = 0;

    // On construit TOUTES les lignes, puis on filtre : les compteurs par société restent justes
    // même quand l'écran n'affiche qu'un déclarant.
    // Un salarié non immatriculé n'entre PAS dans la déclaration (demande du 22/10/2026).
    // Le nombre d'écartés est rendu : un filtre silencieux est pire qu'un filtre visible.
    const retenus = r.bulletins.filter((b) => statutDocument(b.immatriculeImpots).dansDipe);
    const ecartes = r.bulletins.length - retenus.length;

    retenus.forEach((b, i) => {
      const { assiettes, reconstituees: repli } = assiettesOuRepli(b.details, b.brut);
      if (repli) reconstituees++;
      const src: SourceBulletin = {
        cle: b.cle,
        matricule: b.matriculeEmployeur ?? b.matricule,
        matriculeCnps: b.cnps,
        nom: b.nom,
        societe: b.societe,
        joursTravailles: b.details?.joursTravailles ?? 30,
        gains: gainsParCode(b.lignesGain),
        assiettes,
        irpp: retenue(b.cotisations, "44721"),
        cac: retenue(b.cotisations, "44722"),
        cfcSalarie: retenue(b.cotisations, "44724"),
        tdl: retenue(b.cotisations, "44723"),
        rav: retenue(b.cotisations, "44725"),
        pvidSalarie: retenue(b.cotisations, "43131"),
        cfcPatronal: patronale(b.cotisations, "64132"),
        fne: patronale(b.cotisations, "64131"),
        pvidPatronal: patronale(b.cotisations, "66412"),
        prestationsFamiliales: patronale(b.cotisations, "66411"),
        atmp: patronale(b.cotisations, "66413"),
      };
      lignes.push(ligneDipe(src, i + 1));
    });

    const parSociete = grouperParSociete(lignes);
    // La déclaration demandée, renumérotée à partir de 1 ; à défaut, l'état consolidé.
    const retenues = societe
      ? parSociete.find((d) => d.societe === societe)?.lignes ?? []
      : lignes;
    const declarants = SOCIETES.map((s) => {
      const d = parSociete.find((x) => x.societe === s);
      return {
        ...declarantPourSociete(s, entreprise.societes, {
          nom: entreprise.nom, adresse: entreprise.adresse, niu: entreprise.niu, numeroCnps: entreprise.numeroCnps,
        }),
        effectif: d?.lignes.length ?? 0,
        masseBrute: d?.recapitulatif.masseBrute ?? 0,
        totalImpots: d?.recapitulatif.totalImpots ?? 0,
        totalCnps: d?.recapitulatif.totalCnps ?? 0,
      };
    });

    // Échéance légale : avant le 15 du mois suivant la période de paie.
    const [an, mois] = [+periode.slice(0, 4), +periode.slice(5, 7)];
    const suivant = mois === 12 ? { an: an + 1, mois: 1 } : { an, mois: mois + 1 };
    const echeance = `${suivant.an}-${String(suivant.mois).padStart(2, "0")}-15`;

    return {
      periode,
      echeance,
      cloture: r.cloture,
      erreur: r.erreur ?? null,
      entreprise: {
        nom: entreprise.nom ?? "",
        adresse: entreprise.adresse ?? "",
        niu: entreprise.niu ?? "",
        numeroCnps: entreprise.numeroCnps ?? "",
      },
      rubriques,
      // Société déclarante retenue (absente = vue consolidée des trois, qui ne se dépose pas).
      societe: societe ?? null,
      declarant: societe
        ? declarants.find((d) => d.societe === societe) ?? null
        : null,
      declarants,
      lignes: retenues,
      recapitulatif: recapitulatifDipe(retenues),
      // Nombre de lignes dont les assiettes ont été reconstituées depuis un ancien snapshot.
      assiettesReconstituees: reconstituees,
      // Salariés exclus de la déclaration faute d'immatriculation.
      nonImmatricules: ecartes,
      // Salariés déclarés par PLUSIEURS sociétés ce mois-là : à expliquer au contrôleur, c'est du
      // pluri-emploi régulier et non une double déclaration.
      pluriEmployes: new Set(
        lignes.filter((l, _, t) => t.filter((x) => x.matricule === l.matricule).length > 1).map((l) => l.matricule),
      ).size,
    };
  },
});

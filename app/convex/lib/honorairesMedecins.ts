// Honoraires des médecins — logique PURE (11/12/2026).
//
// Reprend le classeur de la RH « TABLEAUX MEDECINS » (4 feuilles) et le remplace :
//
//   ② tableau de calcul  → `calculerHonoraires`   (revenu, impôt, dette, net)
//   ③ coupon honoraires  → `calculerHonoraires`   (même calcul, présenté par médecin)
//   ① répartition        → `repartition`          (OM/MoMo · SESAME · SOFINA · chèque CCEI)
//   ④ attestation        → `ligneAttestation`     (précomptes à reverser, CGI art. 92 bis / 93 bis)
//
// Ce n'est PAS de la paie : les médecins ne sont pas salariés. Rien ici ne touche au bulletin.
//
// LES RÈGLES, arbitrées par la RH le 11/12/2026
//
//   revenu total   = assurance + espèces + scanner + labo + commission
//   part imposable = assurance + 30 % des espèces + scanner + commission
//                    (30 % pour TOUT LE MONDE ; le labo Biodiagnostics n'est PAS imposable)
//   impôt          = impôt principal (taux du médecin : 0, 5 ou 10 %) + CAC (10 % de l'impôt
//                    principal) — soit 5,5 % ou 11 % de la part imposable
//   net à payer    = revenu total − impôt − dette/acompte (saisie manuelle)
//   chèque CCEI    = part imposable − impôt (CALCULÉ, comme dans le coupon de la RH)
//   société payeuse (SESAME ou SOFINA) = net − chèque CCEI
//
// Le chèque CCEI règle exactement la part déclarée au fisc, nette d'impôt : c'est aussi la
// colonne « net à payer » de l'attestation. Le relevé bancaire et la déclaration concordent par
// construction — c'est la raison d'être de ce découpage.
//
// Le classeur divergeait sur ces points (taux différents entre le calcul et l'attestation pour 7
// médecins, 40 % d'espèces pour 3, scanner tantôt imposé tantôt non) : la FICHE du médecin porte
// désormais un seul taux, lu par toutes les vues.

export const TAUX_HONORAIRES = [0, 5, 10] as const;
export type TauxHonoraires = (typeof TAUX_HONORAIRES)[number];

/** Part des recettes en espèces soumise à l'impôt — 30 % pour tout le monde (RH, 11/12/2026). */
export const PART_ESPECES_IMPOSABLE_PCT = 30;
/** Centimes additionnels communaux, en % de l'impôt principal. */
export const CAC_PCT = 10;

export type Payeur = "SESAME" | "SOFINA";
export type Reglement = "societe" | "momo";

/** Ce que la fiche du médecin apporte au calcul. */
export interface FicheHonoraires {
  nom: string;
  niu?: string;
  tauxBase: number;
  /** `societe` : réglé par SESAME ou SOFINA (avec ou sans chèque CCEI) ; `momo` : OM/MoMo. */
  reglement: Reglement;
  payeur?: Payeur;
  /** Une part du règlement passe-t-elle par chèque CCEI ? */
  chequeCcei: boolean;
  /** Mot du numéro de facture : « 11/AMBANI/2026 ». Déduit du nom quand il est absent. */
  cleFacture?: string;
}

/** Les montants saisis du mois, en FCFA. */
export interface SaisieHonoraires {
  assurance: number;
  especes: number;
  scanner: number;
  labo: number;
  commission: number;
  dette: number;
}

export const SAISIE_HONORAIRES_VIDE: SaisieHonoraires = {
  assurance: 0, especes: 0, scanner: 0, labo: 0, commission: 0, dette: 0,
};

export interface CalculHonoraires extends SaisieHonoraires {
  /** « État mensuel » du classeur : assurance + espèces. */
  etat: number;
  revenuTotal: number;
  partEspeces: number;
  imposable: number;
  impotPrincipal: number;
  cac: number;
  impot: number;
  /** Taux appliqué, CAC compris : 0 · 5,5 · 11. */
  tauxEffectif: number;
  net: number;
  /** Lignes du coupon : montant, part imposable, impôt principal, CAC. */
  lignes: { libelle: string; montant: number; imposable: number; impotPrincipal: number; cac: number }[];
}

const arr = (n: number) => Math.round(Number(n) || 0);

/** Taux appliqué, CAC compris : 5 → 5,5 · 10 → 11. */
export const tauxEffectifHonoraires = (tauxBase: number) =>
  Math.round(tauxBase * (1 + CAC_PCT / 100) * 100) / 100;

export const estTauxHonoraires = (x: unknown): x is TauxHonoraires =>
  typeof x === "number" && (TAUX_HONORAIRES as readonly number[]).includes(x);

/**
 * Le calcul d'un médecin pour un mois. L'impôt principal et le CAC sont arrondis LIGNE À LIGNE,
 * comme dans le coupon, puis sommés : le total du coupon et celui de l'attestation coïncident.
 */
export function calculerHonoraires(fiche: Pick<FicheHonoraires, "tauxBase">, s: SaisieHonoraires): CalculHonoraires {
  const assurance = arr(s.assurance), especes = arr(s.especes), scanner = arr(s.scanner);
  const labo = arr(s.labo), commission = arr(s.commission), dette = arr(s.dette);
  const partEspeces = arr((especes * PART_ESPECES_IMPOSABLE_PCT) / 100);
  const t = fiche.tauxBase;
  const ligne = (libelle: string, montant: number, imposable: number) => {
    const impotPrincipal = arr((imposable * t) / 100);
    return { libelle, montant, imposable, impotPrincipal, cac: arr((impotPrincipal * CAC_PCT) / 100) };
  };
  const lignes = [
    ligne("Revenu assurances", assurance, assurance),
    ligne(`Revenu espèces (${PART_ESPECES_IMPOSABLE_PCT} % imposable)`, especes, partEspeces),
    ligne("Scanner", scanner, scanner),
    ligne("Labo Biodiagnostics (non imposable)", labo, 0),
    ligne("Commission", commission, commission),
  ];
  const somme = (k: "montant" | "imposable" | "impotPrincipal" | "cac") => lignes.reduce((x, l) => x + l[k], 0);
  const impotPrincipal = somme("impotPrincipal"), cac = somme("cac");
  const revenuTotal = somme("montant"), imposable = somme("imposable");
  const impot = impotPrincipal + cac;
  return {
    assurance, especes, scanner, labo, commission, dette,
    etat: assurance + especes, revenuTotal, partEspeces, imposable,
    impotPrincipal, cac, impot, tauxEffectif: tauxEffectifHonoraires(t),
    net: revenuTotal - impot - dette,
    lignes: lignes.filter((l) => l.montant !== 0),
  };
}

// ---------------------------------------------------------------------------
// Répartition du paiement — feuille ① et bas du coupon
// ---------------------------------------------------------------------------

export interface Repartition {
  momo: number;
  sesame: number;
  sofina: number;
  ccei: number;
  total: number;
}

/**
 * Où va le net. Le chèque CCEI = part imposable − impôt, plafonné au net (une dette peut
 * l'entamer) et jamais négatif ; la société payeuse règle le reste.
 */
export function repartition(fiche: FicheHonoraires, c: CalculHonoraires): Repartition {
  const net = Math.max(0, c.net);
  const r: Repartition = { momo: 0, sesame: 0, sofina: 0, ccei: 0, total: net };
  if (fiche.reglement === "momo") { r.momo = net; return r; }
  r.ccei = fiche.chequeCcei ? Math.max(0, Math.min(net, c.imposable - c.impot)) : 0;
  const reste = net - r.ccei;
  if (fiche.payeur === "SOFINA") r.sofina = reste;
  else r.sesame = reste;
  return r;
}

// ---------------------------------------------------------------------------
// Attestation de retenues — feuille ④
// ---------------------------------------------------------------------------

const sansAccents = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "");

/** « DR AMBANI MBOUDOU … » → « AMBANI ». Titres et ponctuation ignorés. */
export function cleFactureParDefaut(nom: string): string {
  const mots = sansAccents(nom).toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const titres = new Set(["DR", "DOCTEUR", "MME", "MLLE", "M", "MR", "PR"]);
  return mots.find((m) => !titres.has(m)) ?? "MEDECIN";
}

/** « 11/AMBANI/2026 », comme dans le classeur. */
export function numeroFacture(periode: string, fiche: Pick<FicheHonoraires, "nom" | "cleFacture">): string {
  const cle = (fiche.cleFacture?.trim() || cleFactureParDefaut(fiche.nom)).toUpperCase();
  return `${periode.slice(5, 7)}/${cle}/${periode.slice(0, 4)}`;
}

/** Dernier jour du mois « AAAA-MM » : date des factures de l'attestation. */
export function finDeMois(periode: string): string {
  const d = new Date(Date.UTC(+periode.slice(0, 4), +periode.slice(5, 7), 0));
  return d.toISOString().slice(0, 10);
}

export interface LigneAttestation {
  nom: string;
  niu: string;
  numeroFacture: string;
  dateFacture: string;
  revenuImposable: number;
  tauxBase: number;
  baseRetenue: number;
  cac: number;
  totalRetenue: number;
  netAPayer: number;
}

/**
 * L'attestation ne porte que les médecins réglés par la société : ni les commissions (CAMRAIL,
 * BICEC, DPS), ni les externes et prescripteurs payés par OM/MoMo — comme dans le classeur.
 */
export const figureALAttestation = (f: { reglement: Reglement; categorie?: string }) =>
  f.reglement === "societe" && f.categorie?.toLowerCase() !== "commission";

export function ligneAttestation(periode: string, fiche: FicheHonoraires, c: CalculHonoraires): LigneAttestation {
  return {
    nom: fiche.nom, niu: fiche.niu?.trim() ?? "",
    numeroFacture: numeroFacture(periode, fiche), dateFacture: finDeMois(periode),
    revenuImposable: c.imposable, tauxBase: fiche.tauxBase,
    baseRetenue: c.impotPrincipal, cac: c.cac, totalRetenue: c.impot,
    netAPayer: c.imposable - c.impot,
  };
}

// ---------------------------------------------------------------------------
// Contrôles
// ---------------------------------------------------------------------------

export interface AnomalieHonoraires { nom: string; motif: string }

/** Ce qui rendrait la déclaration ou le paiement faux sans qu'aucun total ne paraisse anormal. */
export function controlerHonoraires(lignes: { fiche: FicheHonoraires; calcul: CalculHonoraires }[]): AnomalieHonoraires[] {
  const out: AnomalieHonoraires[] = [];
  for (const { fiche, calcul } of lignes) {
    if (calcul.net < 0)
      out.push({ nom: fiche.nom, motif: `Net négatif (${calcul.net.toLocaleString("fr-FR")} FCFA) : la dette dépasse le revenu du mois.` });
    if (calcul.impot > 0 && !fiche.niu?.trim())
      out.push({ nom: fiche.nom, motif: "NIU manquant : la ligne de l'attestation de retenues sera incomplète." });
    if (fiche.reglement === "societe" && !fiche.payeur)
      out.push({ nom: fiche.nom, motif: "Société payeuse (SESAME ou SOFINA) non renseignée sur la fiche." });
    if (!estTauxHonoraires(fiche.tauxBase))
      out.push({ nom: fiche.nom, motif: `Taux ${fiche.tauxBase} % inattendu : 0, 5 ou 10 % attendus.` });
  }
  const vus = new Map<string, number>();
  for (const { fiche } of lignes) {
    const n = numeroFacture("2000-01", fiche);
    vus.set(n, (vus.get(n) ?? 0) + 1);
  }
  for (const [n, k] of vus)
    if (k > 1) out.push({ nom: n.split("/")[1], motif: `${k} médecins partagent le n° de facture « …/${n.split("/")[1]}/… » : précisez la clé de facture sur leurs fiches.` });
  return out;
}

export interface TotauxHonoraires extends Repartition {
  revenuTotal: number;
  imposable: number;
  impotPrincipal: number;
  cac: number;
  impot: number;
  dette: number;
  net: number;
  medecins: number;
}

export function totaliser(lignes: { calcul: CalculHonoraires; repartition: Repartition }[]): TotauxHonoraires {
  const t: TotauxHonoraires = {
    revenuTotal: 0, imposable: 0, impotPrincipal: 0, cac: 0, impot: 0, dette: 0, net: 0,
    momo: 0, sesame: 0, sofina: 0, ccei: 0, total: 0, medecins: lignes.length,
  };
  for (const { calcul: c, repartition: r } of lignes) {
    t.revenuTotal += c.revenuTotal; t.imposable += c.imposable; t.impotPrincipal += c.impotPrincipal;
    t.cac += c.cac; t.impot += c.impot; t.dette += c.dette; t.net += c.net;
    t.momo += r.momo; t.sesame += r.sesame; t.sofina += r.sofina; t.ccei += r.ccei; t.total += r.total;
  }
  return t;
}

// ---------------------------------------------------------------------------
// Coupon — mise en page en compartiments (RH, 11/12/2026)
// ---------------------------------------------------------------------------
//
// « Il faut compartimenter comme sur son modèle pour ne pas perdre les médecins » : en tête, ce
// que le médecin reconnaît — son ÉTAT, son SCANNER, son LABO, chacun à part —, puis seulement le
// détail de l'impôt, puis le reste à payer et la façon dont il est réglé.

export interface CompartimentsCoupon {
  revenuMensuel: { libelle: string; montant: number }[];
  totalRevenu: number;
  detail: CalculHonoraires["lignes"];
  totalDetail: { montant: number; imposable: number; impotPrincipal: number; cac: number };
  impot: number;
  dette: number;
  resteAPayer: number;
  reglement: { libelle: string; montant: number }[];
}

export function compartimentsCoupon(c: CalculHonoraires, r: Repartition, fiche: Pick<FicheHonoraires, "payeur">): CompartimentsCoupon {
  const revenuMensuel = [
    { libelle: "État", montant: c.etat },
    { libelle: "Scanner", montant: c.scanner },
    { libelle: "Labo assurance", montant: c.labo },
    ...(c.commission ? [{ libelle: "Commission", montant: c.commission }] : []),
  ];
  // Le détail garde toujours ses quatre lignes de base, même à zéro : le médecin retrouve la
  // même grille chaque mois. La commission n'apparaît que si elle existe.
  const base = ["Revenu assurances", `Revenu espèces (${PART_ESPECES_IMPOSABLE_PCT} % imposable)`, "Scanner", "Labo Biodiagnostics (non imposable)"];
  const detail = base.map((libelle) => c.lignes.find((l) => l.libelle === libelle)
    ?? { libelle, montant: 0, imposable: 0, impotPrincipal: 0, cac: 0 });
  const commission = c.lignes.find((l) => l.libelle === "Commission");
  if (commission) detail.push(commission);
  const reglement = [
    ...(r.ccei ? [{ libelle: "Chèque CCEI", montant: r.ccei }] : []),
    ...(r.sesame ? [{ libelle: "SESAME", montant: r.sesame }] : []),
    ...(r.sofina ? [{ libelle: "SOFINA", montant: r.sofina }] : []),
    ...(r.momo ? [{ libelle: "OM / MoMo", montant: r.momo }] : []),
  ];
  if (!reglement.length) reglement.push({ libelle: fiche.payeur ?? "Règlement", montant: 0 });
  return {
    revenuMensuel, totalRevenu: c.revenuTotal, detail,
    totalDetail: { montant: c.revenuTotal, imposable: c.imposable, impotPrincipal: c.impotPrincipal, cac: c.cac },
    impot: c.impot, dette: c.dette, resteAPayer: c.net, reglement,
  };
}

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
export const moisLisible = (periode: string) => `${MOIS[+periode.slice(5, 7) - 1]} ${periode.slice(0, 4)}`;

/** « Coupon-honoraires_AMBANI_2026-11.pdf » */
export const nomFichierCoupon = (periode: string, fiche: Pick<FicheHonoraires, "nom" | "cleFacture">) =>
  `Coupon-honoraires_${(fiche.cleFacture?.trim() || cleFactureParDefaut(fiche.nom)).replace(/[^A-Za-z0-9]+/g, "-")}_${periode}.pdf`;

/** Le message qui accompagne le coupon (légende WhatsApp, corps de l'e-mail). */
export function messageCoupon(periode: string, nom: string, net: number, societe: string): string {
  const montant = Math.round(net).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `Bonjour ${nom},\n\nVeuillez trouver ci-joint votre coupon d'honoraires de ${moisLisible(periode)}.\n` +
    `Reste à payer : ${montant} FCFA.\n\n${societe}`.trim();
}

// Logique PURE du grand livre financier journalier : blocs (entités), lignes, soldes reportés.
// Réutilisée par l'écran (calcul live), les fonctions Convex et, plus tard, l'API d'export.

export type Sens = "entree" | "retrait";
export interface Ligne { cle: string; libelle: string; sens: Sens; }
export interface Bloc { cle: string; libelle: string; lignes: Ligne[]; }

const E = (cle: string, libelle: string): Ligne => ({ cle, libelle, sens: "entree" });
const R = (cle: string, libelle: string): Ligne => ({ cle, libelle, sens: "retrait" });

// Colonne « Autres » : présente sur CHAQUE ligne de la matrice depuis le 13/11/2026. Elle sert aux
// sommes injectées dans une caisse pour permettre le traitement des opérations — de l'argent qui
// entrait réellement sans qu'aucune case ne permette de l'enregistrer. Elle alimente le solde de
// la ligne où elle se trouve, et compte dans la recette du jour.
const AUTRES = E("autres", "Autres");
const STD = [E("especes", "Espèces"), E("cheque", "Dépôt chèque"), R("retrait", "Retrait"), AUTRES];

// Clés stables (utilisées par l'API d'export : entity=poitiers|carte_visa|edrtim_finance|medicaments|biodiagnostic|biodiagnostic_advens|med_esthetic|autres).
// `lilas` en faisait partie jusqu'au 02/12/2026 ; un appel qui la demande encore ne rend rien.
export const BLOCS: Bloc[] = [
  // Décision du propriétaire du 06/11/2026 : l'encaissement par carte ne transite plus par la
  // caisse. Il se saisit sous la colonne « Carte Visa » (ligne `carte_visa.depot`), et la ligne
  // « Carte Visa » du bloc POITIERS est donc RETIRÉE. Elle était la cause d'erreurs répétées : la
  // matrice de saisie présente une colonne « Carte Visa » qui, sous POITIERS, visait `poitiers.visa`
  // et sous Carte Visa visait `carte_visa.depot` — deux cellules voisines pour le même argent, dont
  // l'une gonflait le solde F3. Cinq journées d'octobre et celle du 15/10 ont dû être corrigées.
  // Frais de retrait ajoutés le 02/12/2026 : le DAF constate qu'ils ne sont enregistrés nulle
  // part, ce qui crée une dérive entre la plateforme et les relevés OM/MOMO/banque. Décision du
  // propriétaire : ils sont SAISIS À LA MAIN (pas calculés depuis une grille tarifaire — les
  // tarifs des opérateurs changent sans préavis). Uniquement sur POITIERS et LILAS : hors
  // périmètre pour les autres blocs (carte_visa, medicaments, etc.).
  { cle: "poitiers", libelle: "Recettes POITIERS", lignes: [
    E("especes", "Espèces"), E("cheque", "Dépôt chèque"), R("retrait", "Retrait"),
    E("om", "OM du jour"), R("retrait_om", "Retrait OM"), E("momo", "MOMO du jour"), R("retrait_momo", "Retrait MOMO"),
    R("frais_om", "Frais OM"), R("frais_momo", "Frais MOMO"), R("frais_banque", "Frais bancaires"),
    AUTRES,
  ] },
  // Bloc « Pharmacie Les Lilas » RETIRÉ le 02/12/2026, sur décision du propriétaire. Il n'avait
  // jamais reçu une seule écriture depuis la création du grand livre — vérifié sur les 48 journées
  // de production : aucune ligne renseignée, ses trois soldes à zéro de bout en bout. C'est le
  // constat du § 3.3 de `WHITE-LABEL.md` : « des colonnes dont personne n'a jamais eu l'usage ».
  // Les anciennes journées peuvent conserver des clés `mouvements.lilas` / `soldes.lilas_*` : elles
  // sont simplement ignorées, aucune reprise de données n'est nécessaire.
  { cle: "carte_visa", libelle: "Carte Visa", lignes: [E("depot", "Dépôt Carte Visa"), R("retrait", "Retrait Carte Visa"), AUTRES] },
  { cle: "edrtim_finance", libelle: "E DR TIM Finance", lignes: STD },
  { cle: "medicaments", libelle: "Médicaments", lignes: STD },
  // Deux biodiagnostics depuis le 13/11/2026, et la distinction n'est pas cosmétique : le relevé du
  // DAF compte les recettes courantes du laboratoire DANS le F3 (elles vont dans la caisse
  // POITIERS), mais pas les mouvements Advens. Confondre les deux produisait l'écart constaté le
  // 12/11 — 97 600 au 16/10, 38 850 au 23/10, 57 000 au 30/10, au franc près.
  { cle: "biodiagnostic", libelle: "Biodiagnostic 1", lignes: STD },
  { cle: "biodiagnostic_advens", libelle: "Biodiagnostic Advens", lignes: STD },
  { cle: "med_esthetic", libelle: "MED-Esthetic", lignes: STD },
  // Ligne au gabarit particulier : ses champs lui sont propres (prestations), plus la colonne
  // « Autres » commune, au bout. Elle n'a ni espèces ni retrait — d'où ses lignes distinctes.
  { cle: "autres", libelle: "Autres prestations", lignes: [
    E("tdm", "TDM"), E("partage", "Invest"), E("quantiferon", "Quantiferon"), E("tepscan", "TEPSCAN"),
    // Ajoutées le 02/12/2026. Point délicat, à confirmer par le propriétaire : le bloc porte DÉJÀ
    // une ligne `partage` libellée « Invest », utilisée 39 jours pour 21 555 900 FCFA en
    // production. On ne sait pas encore si « Invest Advens » (ci-dessous) désigne cette même
    // ligne ou une ligne distincte. Faute de confirmation, on ajoute une ligne NOUVELLE et
    // DISTINCTE — choix additif et réversible : si le propriétaire confirme qu'il s'agit de la
    // même chose, il suffira de retirer `invest_advens` (ou de renommer `partage`) sans avoir
    // dédoublé aucune recette entre-temps.
    E("therapie_vie", "Thérapie de vie"), E("therapie_sommeil", "Thérapie de sommeil"), E("invest_advens", "Invest Advens"),
    AUTRES,
  ] },
];

// Contribution d'un AUTRE bloc à un solde. Introduit le 13/11/2026 pour que les recettes
// Biodiagnostic 1 alimentent le F3 POITIERS : l'argent du laboratoire finit dans la caisse de
// POITIERS, il n'a donc pas de solde propre — lui en laisser un le compterait deux fois.
export interface Apport { bloc: string; plus: string[]; moins?: string[]; }

export interface Solde {
  cle: string; libelle: string;
  bloc: string | null;      // bloc dont les lignes alimentent le solde (null = simple report)
  plus: string[]; moins: string[];
  apports?: Apport[];       // lignes d'autres blocs qui tombent dans ce solde
  principal: boolean;       // fait partie des soldes d'ouverture (cartes J0)
}

export const SOLDES: Solde[] = [
  // `visa` retiré de l'assiette le 06/11/2026 : l'encaissement par carte va sur la carte, pas en
  // caisse. `cheque` retiré le 13/11/2026 : le dépôt chèque n'est pas de la liquidité de caisse, il
  // a désormais sa propre tuile. Et Biodiagnostic 1 y entre, parce que c'est ainsi que la DAF le
  // compte depuis toujours. Le F3 vaut donc espèces + autres + biodiagnostic 1 − retraits.
  // `frais_banque` imputé au F3, et **CONFIRMÉ par le DAF le 02/12/2026** : « les frais bancaires
  // déduits de F3 ». La même poche que le retrait qu'ils accompagnent. Ce n'est donc plus une
  // hypothèse de travail — ne pas le basculer sur le solde CHÈQUES sans un nouvel arbitrage.
  { cle: "poitiers_f3", libelle: "F3 POITIERS", bloc: "poitiers", plus: ["especes", "autres"], moins: ["retrait", "frais_banque"],
    apports: [{ bloc: "biodiagnostic", plus: ["especes", "cheque", "autres"], moins: ["retrait"] }], principal: true },
  { cle: "poitiers_cheque", libelle: "CHÈQUES POITIERS", bloc: "poitiers", plus: ["cheque"], moins: [], principal: true },
  { cle: "poitiers_om", libelle: "OM POITIERS", bloc: "poitiers", plus: ["om"], moins: ["retrait_om", "frais_om"], principal: true },
  { cle: "poitiers_momo", libelle: "MOMO POITIERS", bloc: "poitiers", plus: ["momo"], moins: ["retrait_momo", "frais_momo"], principal: true },
  // Soldes « F3 / OM / MOMO LES LILAS » et « E DR TIM » retirés le 02/12/2026 avec le bloc Lilas.
  // « E DR TIM » était un cas à part : sans `bloc` ni `apport`, il ne faisait que reporter J-1
  // indéfiniment — il ne pouvait structurellement jamais bouger, et affichait donc zéro depuis
  // l'origine. Ne pas le confondre avec « E DR TIM FINANCE » (`edrtim_finance`), qui a son bloc
  // et reste en place.
  { cle: "carte_visa", libelle: "CARTE VISA", bloc: "carte_visa", plus: ["depot", "autres"], moins: ["retrait"], principal: true },
  { cle: "edrtim_finance", libelle: "E DR TIM FINANCE", bloc: "edrtim_finance", plus: ["especes", "cheque", "autres"], moins: ["retrait"], principal: true },
  { cle: "medicaments", libelle: "Solde Médicaments", bloc: "medicaments", plus: ["especes", "cheque", "autres"], moins: ["retrait"], principal: false },
  // Pas de solde `biodiagnostic` : ses recettes sont dans le F3 POITIERS (voir ci-dessus).
  // Pas de solde `biodiagnostic_advens` non plus depuis le 02/12/2026 (retiré) : son argent est
  // désormais compté dans le solde `advens` ci-dessous, via son `apport`. Décision du
  // propriétaire : éviter que le même argent apparaisse dans deux tuiles à la fois.
  { cle: "med_esthetic", libelle: "Solde MED-Esthetic", bloc: "med_esthetic", plus: ["especes", "cheque", "autres"], moins: ["retrait"], principal: false },
  // Ajouté le 02/12/2026 : le bloc `autres` n'alimentait aucun solde — 76,9 M FCFA encaissés
  // depuis le 15/10 sans aucune tuile pour en rendre compte. ADVENS comble ce trou et absorbe
  // l'ancien solde `biodiagnostic_advens` par apport, pour les mêmes raisons qui tenaient
  // Biodiagnostic 1 hors du F3 : cet argent-là n'a pas sa place dans une caisse POITIERS/LILAS.
  // ⚠️ `partage` (« Invest ») est VOLONTAIREMENT absent de cette assiette. Arbitrage du
  // propriétaire du 02/12/2026, après validation du DAF : « Invest n'alimente pas ADVENS, c'est
  // plutôt Invest Advens qui le fait ». Les deux lignes sont distinctes, et seule la seconde
  // entre ici.
  //
  // Conséquence à connaître : « Invest » n'alimente donc AUCUN solde — il est saisi, conservé et
  // compté dans la recette du jour, mais aucune tuile ne le suit. C'est l'état assumé en
  // attendant que le DAF désigne son solde (21 555 900 FCFA sur 39 journées depuis le 15/10).
  // Le jour où ce solde existera, relancer `financier.recalculerToutesLesJournees`.
  { cle: "advens", libelle: "ADVENS", bloc: "autres",
    plus: ["tdm", "quantiferon", "tepscan", "therapie_vie", "therapie_sommeil", "invest_advens", "autres"],
    moins: [],
    apports: [{ bloc: "biodiagnostic_advens", plus: ["especes", "cheque", "autres"], moins: ["retrait"] }],
    principal: true },
];
export const SOLDES_PRINCIPAUX = SOLDES.filter((s) => s.principal);

// mouvements[bloc][ligne] = montant FCFA (entier)
export type Mouvements = Record<string, Record<string, number>>;
export type Soldes = Record<string, number>;

const val = (m: Mouvements, bloc: string | null, ligne: string) => (bloc ? Math.round(m[bloc]?.[ligne] ?? 0) : 0);

// solde = J-1 + entrées − retraits (par canal, apports d'autres blocs compris).
// Les soldes sans bloc ni apport sont simplement reportés.
export function calculerSoldes(ouverture: Soldes, m: Mouvements): Soldes {
  const out: Soldes = {};
  for (const s of SOLDES) {
    const prev = Math.round(ouverture[s.cle] ?? 0);
    let plus = s.plus.reduce((t, l) => t + val(m, s.bloc, l), 0);
    let moins = s.moins.reduce((t, l) => t + val(m, s.bloc, l), 0);
    for (const a of s.apports ?? []) {
      plus += a.plus.reduce((t, l) => t + val(m, a.bloc, l), 0);
      moins += (a.moins ?? []).reduce((t, l) => t + val(m, a.bloc, l), 0);
    }
    out[s.cle] = prev + plus - moins;
  }
  return out;
}

// Recette totale du jour = somme de toutes les ENTRÉES de tous les blocs (les retraits n'en font pas partie).
export function recetteTotale(m: Mouvements): number {
  let t = 0;
  for (const b of BLOCS) for (const l of b.lignes) if (l.sens === "entree") t += val(m, b.cle, l.cle);
  return t;
}

// Libellé de la formule d'un solde, pour l'affichage
// (ex. "J-1 + Espèces + Autres + Biodiagnostic 1 − Retrait").
export function formule(s: Solde): string {
  const libDe = (cleBloc: string, cle: string) => {
    const b = BLOCS.find((x) => x.cle === cleBloc);
    return b?.lignes.find((l) => l.cle === cle)?.libelle ?? cle;
  };
  if (!s.bloc && !(s.apports ?? []).length) return "report J-1";
  const plus = s.bloc ? s.plus.map((c) => libDe(s.bloc!, c)) : [];
  const moins = s.bloc ? s.moins.map((c) => libDe(s.bloc!, c)) : [];
  for (const a of s.apports ?? []) {
    const nom = BLOCS.find((b) => b.cle === a.bloc)?.libelle ?? a.bloc;
    plus.push(nom);
  }
  return ["J-1", ...plus].join(" + ") + (moins.length ? " − " + moins.join(" − ") : "");
}

export const periodeDe = (date: string) => date.slice(0, 7);
export const CLE_PIECE = (bloc: string, ligne: string) => `${bloc}.${ligne}`;

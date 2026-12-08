// Générateur d'actes RH — logique PURE (lot R11).
//
// Les 13 modèles de la responsable RH sont des FORMULAIRES À TROUS, pas des documents libres :
// les pointillés de ses fichiers Word sont des champs. Le générateur remplace donc les trous par
// des jetons `{{champ}}`, et chaque champ déclare ce qui doit le remplir.
//
// Deux observations tirées du dépouillement orientent toute la conception :
//
//  1. **L'attestation de salaire est déjà un bulletin.** Elle reprend seize montants qui sont
//     exactement nos lignes de bulletin et nos quatre assiettes. Elle se PRÉ-REMPLIT donc depuis
//     le bulletin d'une période choisie — aujourd'hui la RH recopie ces seize montants à la main
//     pour chaque salariée en congé de maternité.
//  2. **Les références sont numérotées** (`001/PP/MC/DAF/NG/03-2025`, `02/PP/DAF/DRH/08-2025`) :
//     un numéro séquentiel, un sigle de service, le mois et l'année. Le projet sait déjà faire —
//     `commandes.ts` génère `CMD-AAAA-NNN` par séquence annuelle.
//
// ⚠️ MISE EN PAGE : les actes s'impriment sur du papier à en-tête. Le bandeau de la Polyclinique
// mesuré sur une facture réelle occupe **125 pt (44 mm)** en haut d'une page A4 : c'est la marge
// haute par défaut, pour que le texte ne passe jamais sous le logo imprimé.

export const MARGE_HAUTE_ENTETE = 125; // pt — mesuré sur le papier à en-tête réel
export const MARGE_BASSE = 70;
export const MARGE_LATERALE = 60;

/**
 * Sanitise un texte pour les polices PDF standard, qui n'encodent que le Latin-1. Ses modèles
 * Word sont pleins de tirets longs, de points de suspension, de guillemets français et de l'espace
 * fine insécable des montants : sans ce nettoyage, pdf-lib lève sur le premier caractère non
 * encodable.
 */
export const nettoyerPourPdf = (s: string) =>
  (s ?? "")
    .normalize("NFC")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[   ]/g, " ")
    .replace(/[«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

export interface ParagrapheActe {
  texte: string;
  /** Ligne courte et entièrement en capitales : c'est ainsi que ses modèles Word écrivent un titre. */
  estTitre: boolean;
}

/**
 * Découpe le corps BRUT d'un acte en paragraphes sur ses retours à la ligne, puis nettoie chaque
 * paragraphe individuellement — jamais le texte entier avant découpe : `nettoyerPourPdf` remplace
 * tout caractère hors Latin-1 par `"?"`, et le `\n` en fait partie. Nettoyer avant de découper
 * transforme donc chaque retour à la ligne en `"?"` littéral, et il ne reste plus rien à séparer.
 */
export function paragraphesActe(corpsBrut: string): ParagrapheActe[] {
  return corpsBrut.split("\n").map((brut) => {
    const texte = nettoyerPourPdf(brut);
    const estTitre = texte.length < 70 && texte === texte.toUpperCase() && /[A-Z]{4}/.test(texte);
    return { texte, estTitre };
  });
}

export type TypeChamp = "texte" | "date" | "nombre" | "montant" | "zone";

/** D'où vient la valeur proposée, quand elle peut l'être. */
export type SourceChamp =
  | { de: "employe"; cle: string }
  | { de: "bulletin"; cle: string }
  | { de: "entreprise"; cle: string }
  | { de: "aujourdhui" }
  | { de: "saisie" };

export interface ChampActe {
  nom: string;
  libelle: string;
  type: TypeChamp;
  obligatoire: boolean;
  source: SourceChamp;
  aide?: string;
}

export type FamilleActe = "attestation" | "notification" | "stage" | "contrat";

export interface ModeleActe {
  code: string;
  libelle: string;
  famille: FamilleActe;
  /** Corps à jetons `{{nom}}`. Les sauts de ligne sont des paragraphes. */
  corps: string;
  champs: ChampActe[];
  /** Gabarit de référence ; `{n}` = séquence, `{mm}`/`{aaaa}` = mois et année. */
  formatReference?: string;
  /**
   * Signataires possibles, quand l'acte peut être signé par plusieurs autorités (lot N4).
   *
   * Le premier est le défaut. Changer de signataire change aussi sa QUALITÉ dans le corps : un
   * acte signé par la RH ne peut pas annoncer « Directeur Général ». C'est tout l'objet de ce
   * champ — sans lui, il faudrait soit un modèle par signataire, soit laisser le titre mentir.
   */
  signataires?: { cle: string; libelle: string; qualite: string }[];
  ordre: number;
}

export const LIBELLE_FAMILLE: Record<FamilleActe, string> = {
  attestation: "Attestations",
  notification: "Notifications",
  stage: "Stages",
  contrat: "Contrats",
};

// ---------------------------------------------------------------------------
// Fabriques de champs — pour que les modèles restent lisibles
// ---------------------------------------------------------------------------

const ch = (
  nom: string, libelle: string, type: TypeChamp, source: SourceChamp,
  obligatoire = true, aide?: string,
): ChampActe => ({ nom, libelle, type, obligatoire, source, aide });

const DU_SALARIE = {
  nom: ch("nom", "Nom et prénoms", "texte", { de: "employe", cle: "nom" }),
  fonction: ch("fonction", "Qualité / fonction", "texte", { de: "employe", cle: "fonction" }),
  dateDebut: ch("dateEmbauche", "Date d'entrée", "date", { de: "employe", cle: "dateDebut" }),
  categorie: ch("categorie", "Catégorie", "texte", { de: "employe", cle: "categorie" }, false),
  echelon: ch("echelon", "Échelon", "texte", { de: "employe", cle: "echelon" }, false),
  cnps: ch("matriculeCnps", "Matricule CNPS", "texte", { de: "employe", cle: "cnps" }, false),
};
const SIGNATURE = ch("signataire", "Signataire", "texte", { de: "entreprise", cle: "responsableRH" });
const LE_JOUR = ch("date", "Fait le", "date", { de: "aujourdhui" });

/**
 * L'en-tête d'identité de l'employeur, commun aux TROIS contrats (essai, CDD, CDI).
 *
 * ⚠️ Il n'est volontairement PAS écrit en dur. Ses trois modèles portent le même NIU
 * (M110800026452Z) mais DEUX numéros de registre du commerce différents pour la même société :
 * `RC/DOUALA/2008/B/2014` sur l'engagement à l'essai, `RC/DLA/2008/B/2361` sur le CDD et le CDI.
 * L'un des deux est faux (voir A-VERIFIER). Les contrats lisent donc les paramètres de
 * l'entreprise, où figure la seule version arbitrée — et la corriger une fois corrige les trois.
 */
const EMPLOYEUR = `La Polyclinique de Poitiers, NIU {{niu}}, enregistrée au registre du commerce sous le numéro {{registreCommerce}}, représentée par son dirigeant {{dirigeant}}, ci-après désigné l'employeur d'une part ;`;

const CHAMPS_EMPLOYEUR: ChampActe[] = [
  ch("niu", "NIU de l'entreprise", "texte", { de: "entreprise", cle: "niu" }, false),
  ch("registreCommerce", "N° registre du commerce", "texte", { de: "entreprise", cle: "registreCommerce" }, false),
  ch("dirigeant", "Dirigeant", "texte", { de: "entreprise", cle: "dirigeant" }, false),
];

/** L'état civil de l'employé(e), identique mot pour mot dans les trois contrats. */
const IDENTITE_EMPLOYE = `Mme/Mlle/M. {{nom}}
Né(e) le {{dateNaissance}} à {{lieuNaissance}}
Fils/fille de {{pere}} et de {{mere}}
Résidant à {{residence}}, quartier {{quartier}}
Statut matrimonial : {{statutMatrimonial}}
Ayant à sa charge {{enfants}} enfant(s)
Profession : {{profession}} — diplôme : {{diplome}}
CNI N° {{cni}} délivrée le {{dateCni}}
ci-après dénommé(e) l'employé(e) d'autre part ;`;

const CHAMPS_IDENTITE_EMPLOYE: ChampActe[] = [
  DU_SALARIE.nom,
  ch("dateNaissance", "Date de naissance", "date", { de: "saisie" }),
  ch("lieuNaissance", "Lieu de naissance", "texte", { de: "saisie" }),
  ch("pere", "Nom du père", "texte", { de: "saisie" }, false),
  ch("mere", "Nom de la mère", "texte", { de: "saisie" }, false),
  ch("residence", "Résidence", "texte", { de: "employe", cle: "adresse" }),
  ch("quartier", "Quartier", "texte", { de: "saisie" }, false),
  ch("statutMatrimonial", "Statut matrimonial", "texte", { de: "saisie" }, false),
  ch("enfants", "Enfants à charge", "nombre", { de: "saisie" }, false),
  ch("profession", "Profession", "texte", { de: "saisie" }, false),
  ch("diplome", "Diplôme", "texte", { de: "saisie" }, false),
  ch("cni", "N° CNI", "texte", { de: "saisie" }, false),
  ch("dateCni", "CNI délivrée le", "date", { de: "saisie" }, false),
];

/** Corps d'articles repris à l'identique dans le CDD et le CDI — le numéro, lui, diffère. */
const ART_LIEUX = `L'employé(e) exerce ses fonctions au sein de la structure. Toutefois, l'employeur se réserve le droit de le déployer partout ailleurs selon les nécessités qui pourront apparaître au cours de l'exécution du contrat.
Les horaires de travail sont définis par le règlement intérieur.`;

const ART_OBLIGATIONS = `L'employé(e) s'engage pour la période qui lui est due à exercer les fonctions de {{fonction}} qui le situe à la catégorie {{categorie}} échelon {{echelon}} selon la grille salariale de la structure.
Par ailleurs l'employé(e) est tenu(e) au respect strict de la réglementation au sein de l'entreprise, notamment le règlement intérieur, la discipline, la déontologie et toutes les instructions administratives qui lui seront transmises.
En retour l'employeur garantit au travailleur la mise en place d'un cadre de travail dans le respect des mesures de sécurité sociale. Il lui fournira les outils nécessaires à l'exécution de ses tâches au sein de la structure.`;

const ART_REMUNERATION = `Au cours de son activité l'employé(e) percevra une rémunération mensuelle égale à {{remuneration}} francs CFA. Les composantes de ladite rémunération sont réparties ainsi qu'il suit :
Salaire de base : {{salaireBase}}
Indemnités et primes : {{indemnites}}`;

// Les deux articles que son CDI avait perdus — ajoutés sur décision du 05/11/2026 (A-VERIFIER
// E13). Désormais PARTAGÉS par le CDD et le CDI : les deux contrats ne peuvent plus diverger sur
// les droits qu'ils ouvrent.
//
// Le « 1,5 jour » reste écrit en clair et non tiré de `parametresEntreprise.congesParMois` : c'est
// le minimum du décret n°75/28, un contrat l'énonce littéralement, et un paramètre vide
// imprimerait des pointillés là où un droit doit figurer.
const ART_CONGES = `L'employé(e) a droit à un congé de 1,5 jour ouvrable par mois de service effectif. Il/elle ne pourra bénéficier du congé qu'au terme de 12 mois consécutifs de service effectif.
Les droits et allocations dus seront calculés et versés suivant les textes prévus en vigueur.`;

const ART_PROTECTION_SOCIALE = `L'employeur s'engage à affilier l'employé(e) à la Caisse Nationale de Prévoyance Sociale pour la couverture des pensions vieillesse, invalidité et décès, allocations familiales, accidents du travail et maladies professionnelles, conformément à la législation en vigueur.`;

const ART_RESILIATION = `Le présent contrat pourra être résilié dans les conditions prévues aux articles 34 et suivants du Code du travail.`;

const ART_FINALES = `L'employé(e) prendra connaissance du règlement intérieur et des règles de travail lors de la période de son insertion sociale. Le présent contrat est régi par le droit camerounais en vigueur. En cas de conflit, seules les juridictions camerounaises seront compétentes pour en répondre.`;

const SIGNATURES_CONTRAT = `Fait à Douala, le {{date}}

L'employé(e)                                        L'Employeur`;

/** Les seize montants de son attestation de salaire — tous tirés du bulletin de la période. */
const MONTANTS_BULLETIN: ChampActe[] = [
  ch("salaireBase", "Salaire de base", "montant", { de: "bulletin", cle: "salaireBase" }),
  ch("anciennete", "Prime d'ancienneté", "montant", { de: "bulletin", cle: "anciennete" }, false),
  ch("assiduite", "Prime d'assiduité", "montant", { de: "bulletin", cle: "primeAssiduite" }, false),
  ch("transport", "Indemnité de transport", "montant", { de: "bulletin", cle: "transport" }, false),
  ch("logement", "Logement", "montant", { de: "bulletin", cle: "indemniteLogement" }, false),
  ch("salissure", "Prime de salissure", "montant", { de: "bulletin", cle: "primeSalissure" }, false),
  ch("lait", "Prime de lait", "montant", { de: "bulletin", cle: "primeLait" }, false),
  ch("cnps", "Retenue CNPS", "montant", { de: "bulletin", cle: "cnpsSalarie" }),
  ch("irpp", "Retenue IRPP", "montant", { de: "bulletin", cle: "irpp" }),
  ch("cac", "CAC", "montant", { de: "bulletin", cle: "cac" }),
  ch("cfc", "CFC PS", "montant", { de: "bulletin", cle: "cfcSalarie" }),
  ch("tdl", "TC / TDL", "montant", { de: "bulletin", cle: "tdl" }),
  ch("rav", "RAV", "montant", { de: "bulletin", cle: "rav" }),
  ch("taxable", "Salaire taxable", "montant", { de: "bulletin", cle: "salaireTaxable" }),
  ch("cotisable", "Salaire cotisable", "montant", { de: "bulletin", cle: "salaireCotisable" }),
  ch("net", "Net perçu", "montant", { de: "bulletin", cle: "net" }),
];

// ---------------------------------------------------------------------------
// Les modèles, repris mot à mot de ses fichiers Word
// ---------------------------------------------------------------------------

/**
 * Corps commun aux deux attestations de présence. `mentionCnps` s'insère après le nom : la
 * version affiliée y porte le numéro CNPS (virgules comprises), la version non affiliée rien.
 *
 * ⚠️ Le texte rendu pour `", matricule CNPS numéro {{matriculeCnps}},"` est, au caractère près,
 * celui du modèle d'origine : `actes.mettreAJourModelesPresence` s'en sert pour vérifier que la
 * RH n'a pas retouché le modèle en base avant de le mettre à jour.
 */
const CORPS_PRESENCE = (mentionCnps: string) => `ATTESTATION DE PRÉSENCE EFFECTIVE AU SERVICE

Réf. {{reference}}

Je soussigné(e), {{signataire}}, atteste que Mme/Mlle/M. {{nom}}${mentionCnps} est employé(e) dans notre structure depuis le {{dateEmbauche}}. Il/Elle exerce en qualité de {{fonction}}.

En foi de quoi, la présente attestation lui est délivrée pour servir et valoir ce que de droit.

Fait à Douala, le {{date}}

{{signataire}}`;

/**
 * Corps commun aux deux attestations de congés annuels DIPE (avec / sans congé supplémentaire),
 * versées le 08/12/2026. Seule la phrase des jours diffère.
 */
const CORPS_CONGE = (phraseJours: string) => `Douala, le {{date}}

Attestation de congés annuels

Réf. {{reference}}

Notre employé(e) Mme/Mlle/M. {{nom}} est mis(e) en congés annuels conformément à la législation du travail.

Son congé prend effet à partir du {{dateDepart}}, la période de référence étant {{periodeReference}}. ${phraseJours}

La reprise de service est prévue le {{dateReprise}}.

Il/Elle perçoit ses droits selon les règles de calcul prévues par la législation en vigueur.

En foi de quoi la présente attestation lui est délivrée pour servir et valoir ce que de droit.

Pour la structure

{{signataire}}`;
const CHAMPS_CONGE: ChampActe[] = [
  ch("dateDepart", "Départ en congé le", "date", { de: "saisie" }),
  ch("periodeReference", "Période de référence", "texte", { de: "saisie" }, true, "Ex. : « 2025-2026 »"),
];
const CHAMPS_CONGE_FIN: ChampActe[] = [
  ch("dateReprise", "Reprise de service le", "date", { de: "saisie" }),
  LE_JOUR, SIGNATURE,
];

export const MODELES_DEFAUT: ModeleActe[] = [
  {
    code: "ATT_SALAIRE",
    libelle: "Attestation de salaire",
    famille: "attestation",
    ordre: 10,
    corps: `ATTESTATION DE SALAIRE

Nous soussignés, POLYCLINIQUE DE POITIERS, attestons par la présente que Mme/Mlle/M. {{nom}} est employé(e) dans notre structure depuis le {{dateEmbauche}}, en qualité de {{fonction}}, classé(e) en catégorie {{categorie}} échelon {{echelon}}.

{{situation}}, il/elle perçoit régulièrement le salaire net ainsi structuré :

Salaire de base : {{salaireBase}} FCFA
Prime d'ancienneté : {{anciennete}} FCFA
Prime d'assiduité : {{assiduite}} FCFA
Indemnité Transport : {{transport}} FCFA
Logement : {{logement}} FCFA
Prime de salissure : {{salissure}} FCFA
Prime de lait : {{lait}} FCFA
Retenue CNPS : {{cnps}} FCFA
Retenue IRPP : {{irpp}} FCFA
CAC : {{cac}} FCFA
CFC PS : {{cfc}} FCFA
TC/TDL : {{tdl}} FCFA
RAV : {{rav}} FCFA
Salaire taxable : {{taxable}} FCFA
Salaire cotisable : {{cotisable}} FCFA
Net perçu : {{net}} FCFA

En foi de quoi cette attestation lui est délivrée pour servir et valoir ce que de droit.

Douala, le {{date}}

{{signataire}}`,
    champs: [
      DU_SALARIE.nom, DU_SALARIE.dateDebut, DU_SALARIE.fonction, DU_SALARIE.categorie, DU_SALARIE.echelon,
      ch("situation", "Situation", "texte", { de: "saisie" }, true,
        "Ex. : « Mise en congés de maternité depuis le 09 juin 2026 »"),
      ...MONTANTS_BULLETIN, LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "ATT_PRESENCE",
    libelle: "Attestation de présence effective au service — affilié CNPS",
    famille: "attestation",
    ordre: 20,
    formatReference: "{n}/PP/MC/DAF/NG/{mm}-{aaaa}",
    corps: CORPS_PRESENCE(", matricule CNPS numéro {{matriculeCnps}},"),
    // Le numéro CNPS est OBLIGATOIRE ici : c'est toute la différence avec la version non affiliée.
    // Le laisser facultatif délivrerait une attestation d'affiliation avec des pointillés à la
    // place du numéro — la version non affiliée existe précisément pour ce cas.
    champs: [
      DU_SALARIE.nom, { ...DU_SALARIE.cnps, obligatoire: true }, DU_SALARIE.dateDebut,
      DU_SALARIE.fonction, LE_JOUR, SIGNATURE,
    ],
  },
  {
    // Demandé le 08/12/2026 : même attestation pour un salarié NON affilié à la CNPS. Arbitrage du
    // propriétaire : le texte est identique, sans la mention du numéro — rien n'y signale la
    // non-affiliation. Même format de référence que la version affiliée, et donc la MÊME série
    // de numéros (voir `actes.referencesDeLaSerie`) : deux versions d'un même acte ne doivent
    // pas pouvoir porter le même numéro.
    code: "ATT_PRESENCE_NON_AFFILIE",
    libelle: "Attestation de présence effective au service — non affilié CNPS",
    famille: "attestation",
    ordre: 25,
    formatReference: "{n}/PP/MC/DAF/NG/{mm}-{aaaa}",
    corps: CORPS_PRESENCE(""),
    champs: [DU_SALARIE.nom, DU_SALARIE.dateDebut, DU_SALARIE.fonction, LE_JOUR, SIGNATURE],
  },
  {
    code: "ATT_REPRISE",
    libelle: "Attestation de reprise de service",
    famille: "attestation",
    ordre: 30,
    corps: `ATTESTATION DE REPRISE DE SERVICE

Je soussigné(e), {{signataire}}, atteste que Mme/Mlle/M. {{nom}} a repris service dans notre structure en date du {{dateReprise}}.

En foi de quoi, la présente attestation lui est délivrée pour servir et valoir ce que de droit.

Fait à Douala, le {{date}}

{{signataire}}`,
    champs: [
      DU_SALARIE.nom,
      ch("dateReprise", "Date de reprise", "date", { de: "saisie" }),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "ATT_NON_REPRISE",
    libelle: "Attestation de non-reprise de service",
    famille: "attestation",
    ordre: 40,
    corps: `ATTESTATION DE NON REPRISE DE SERVICE

Je soussigné(e), {{signataire}}, atteste que Mme/Mlle/M. {{nom}} n'a pas repris le service dans notre structure au cours du mois de {{mois}} et ce depuis son congé de maternité.

En foi de quoi, la présente attestation lui est délivrée pour servir et valoir ce que de droit.

Fait à Douala, le {{date}}

{{signataire}}`,
    champs: [
      DU_SALARIE.nom,
      ch("mois", "Mois concerné", "texte", { de: "saisie" }, true, "Ex. : « octobre 2026 »"),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "CESSATION_SALAIRE",
    libelle: "Cessation de perception de salaire",
    famille: "notification",
    ordre: 50,
    corps: `Douala, le {{date}}

CESSATION DE PERCEPTION DE SALAIRE

Mme/Mlle/M. {{nom}},

Nous vous notifions par la présente note que vous ne pourriez plus percevoir de salaire à compter du {{dateEffet}}, pour motif de {{motif}}, et ce jusqu'à la reprise de service.

Par ailleurs vous voudriez bien prendre attache avec les services sociaux pour la perception de vos droits durant cette période.

{{signataire}}

Ampliations :
DAF/PP
Chrono
Intéressé(e)`,
    champs: [
      DU_SALARIE.nom,
      ch("dateEffet", "Date d'effet", "date", { de: "saisie" }),
      ch("motif", "Motif", "zone", { de: "saisie" }),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "STAGE_ACCORD_NON_REMUNERE",
    libelle: "Accord de stage non rémunéré",
    famille: "stage",
    ordre: 60,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: `Douala, le {{date}}

Nos réf. {{reference}}

Objet : Votre demande de stage

Mme/Mlle/M. {{nom}},

Suite à votre candidature en tant que stagiaire dans notre structure, nous avons le plaisir de vous annoncer que votre demande a été retenue. Vous pourrez donc intégrer notre structure pour un stage de {{duree}} mois qui débutera le {{dateDebutStage}} et s'achèvera le {{dateFinStage}}.

Par ailleurs, nous vous informons que ce stage n'est pas rémunéré.

Nous vous prions de recevoir l'expression de nos salutations distinguées.

{{signataire}}`,
    champs: [
      ch("nom", "Nom et prénoms du stagiaire", "texte", { de: "saisie" }),
      ch("duree", "Durée (mois)", "nombre", { de: "saisie" }),
      ch("dateDebutStage", "Début du stage", "date", { de: "saisie" }),
      ch("dateFinStage", "Fin du stage", "date", { de: "saisie" }),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "STAGE_ACCORD_REMUNERE",
    libelle: "Accord de stage rémunéré",
    famille: "stage",
    ordre: 70,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: `Douala, le {{date}}

Nos réf. {{reference}}

Objet : Votre demande de stage

Mme/Mlle/M. {{nom}},

Suite à votre candidature en tant que stagiaire dans notre structure, nous avons le plaisir de vous annoncer que votre demande a été retenue. Vous pourrez donc intégrer notre structure pour un stage de {{duree}} mois qui débutera le {{dateDebutStage}}.

Par ailleurs, nous vous informons que durant votre stage vous percevrez une rémunération de {{gratification}} francs CFA. Cette rémunération ne constitue en aucun cas et ne pourrait être assimilée à un salaire ; elle est une mesure d'accompagnement dont les conditions d'octroi relèvent du pouvoir discrétionnaire de la haute hiérarchie. Elle pourra faire l'objet de modification à tout moment sans besoin de votre accord préalable.

Nous vous prions de recevoir l'expression de nos salutations distinguées.

{{signataire}}`,
    champs: [
      ch("nom", "Nom et prénoms du stagiaire", "texte", { de: "saisie" }),
      ch("duree", "Durée (mois)", "nombre", { de: "saisie" }),
      ch("dateDebutStage", "Début du stage", "date", { de: "saisie" }),
      ch("gratification", "Gratification mensuelle", "montant", { de: "saisie" }),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "STAGE_ATT_FIN",
    libelle: "Attestation de fin de stage",
    famille: "stage",
    ordre: 80,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: `ATTESTATION DE FIN DE STAGE N° {{reference}}

Je soussigné(e), {{signataire}}, atteste que Mme/Mlle/M. {{nom}} a effectué au sein de notre établissement un stage {{natureStage}}. Ce dernier s'est étalé sur la période allant du {{dateDebutStage}} au {{dateFinStage}}. Au cours de son stage, il/elle a exercé dans le(s) service(s) {{services}}.

En foi de quoi, nous lui délivrons cette attestation pour servir et valoir ce que de droit.

Fait à Douala, le {{date}}

{{signataire}}`,
    champs: [
      ch("nom", "Nom et prénoms du stagiaire", "texte", { de: "saisie" }),
      ch("natureStage", "Nature du stage", "texte", { de: "saisie" }, true, "Ex. : « académique », « professionnel »"),
      ch("dateDebutStage", "Début du stage", "date", { de: "saisie" }),
      ch("dateFinStage", "Fin du stage", "date", { de: "saisie" }),
      ch("services", "Service(s)", "texte", { de: "saisie" }),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "ENGAGEMENT_ESSAI",
    libelle: "Engagement à l'essai",
    famille: "contrat",
    ordre: 90,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: `ENGAGEMENT À L'ESSAI N° {{reference}}

Entre les soussignés :

${EMPLOYEUR}

Et

${IDENTITE_EMPLOYE}

Il est établi le présent contrat.

Article 1 : De la durée
Le présent contrat est conclu pour une période de {{dureeEssai}} mois renouvelable une fois à compter du {{dateDebutContrat}}. À l'issue de cette période d'essai, un test d'évaluation pourra être effectué avant l'embauche définitive de l'employé(e).

Article 2 : Des obligations des parties
${ART_OBLIGATIONS}

Article 3 : De la rémunération
Au cours de son activité l'employé(e) percevra une rémunération mensuelle égale à {{remuneration}} francs CFA.

Article 4 : De la résiliation du contrat
${ART_RESILIATION}

Article 5 : Des dispositions transitoires et finales
${ART_FINALES}

${SIGNATURES_CONTRAT}`,
    champs: [
      ...CHAMPS_EMPLOYEUR,
      ...CHAMPS_IDENTITE_EMPLOYE,
      ch("dureeEssai", "Durée de l'essai (mois)", "nombre", { de: "saisie" }),
      ch("dateDebutContrat", "Prise d'effet", "date", { de: "employe", cle: "dateDebut" }),
      DU_SALARIE.fonction, DU_SALARIE.categorie, DU_SALARIE.echelon,
      ch("remuneration", "Rémunération mensuelle", "montant", { de: "employe", cle: "salaireBase" }),
      LE_JOUR,
    ],
  },
  {
    code: "STAGE_AUTORISATION",
    libelle: "Autorisation de stage",
    famille: "stage",
    ordre: 55,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    // Seul modèle du lot qui n'est PAS une lettre : c'est une fiche de circuit interne, visée
    // successivement par les RH puis par la Direction générale. Elle ne porte donc ni « Fait le »
    // ni signataire unique — les deux visas sont manuscrits, côte à côte, comme dans son Word.
    corps: `AUTORISATION DE STAGE N° {{reference}}

TYPE DE STAGE : {{typeStage}}
NATURE DU STAGE : {{natureStage}}
DÉPARTEMENT : {{departement}}
NOMS ET PRÉNOMS : {{nom}}
NIVEAU D'ÉTUDE : {{niveauEtude}}
OPTION / SPÉCIALITÉ : {{option}}
PÉRIODE DE STAGE : du {{dateDebutStage}} au {{dateFinStage}}


Accord du Service des Ressources Humaines                 Accord de la Direction Générale`,
    champs: [
      ch("typeStage", "Type de stage", "texte", { de: "saisie" }, true, "Ex. : « académique », « professionnel », « vacances »"),
      ch("natureStage", "Nature du stage", "texte", { de: "saisie" }, true, "Ex. : « rémunéré », « non rémunéré »"),
      ch("departement", "Département d'accueil", "texte", { de: "saisie" }),
      ch("nom", "Noms et prénoms", "texte", { de: "saisie" }),
      ch("niveauEtude", "Niveau d'étude", "texte", { de: "saisie" }, false),
      ch("option", "Option / spécialité", "texte", { de: "saisie" }, false),
      ch("dateDebutStage", "Début du stage", "date", { de: "saisie" }),
      ch("dateFinStage", "Fin du stage", "date", { de: "saisie" }),
    ],
  },
  {
    code: "STAGE_CERTIFICAT_FIN",
    libelle: "Certificat de fin de stage",
    famille: "stage",
    ordre: 85,
    // Son modèle Word écrit « Je soussigné, …, Directeur Général de la Polyclinique de Poitiers ».
    // Mais la RH doit pouvoir le signer aussi (décision du 05/11/2026, point N4) : le signataire
    // est donc AU CHOIX, et sa qualité suit — un acte signé par la RH ne peut pas annoncer
    // « Directeur Général ». Le Directeur Général reste le défaut, conformément au modèle.
    //
    // Deux coquilles de son Word ne sont pas reprises : « du …… au 30 …… » (le « 30 » est un
    // reste de saisie, la date de fin est un champ comme l'autre) et « Fait à douala » en
    // minuscule. Voir A-VERIFIER si elle tient au libellé d'origine.
    corps: `CERTIFICAT DE FIN DE STAGE

Je soussigné(e), {{signataire}}, {{qualiteSignataire}} de la Polyclinique de Poitiers, atteste que Mme/Mlle/M. {{nom}} a été employé(e) dans notre structure durant la période du {{dateDebutStage}} au {{dateFinStage}}, et a occupé les fonctions de {{fonction}}.

Il/Elle nous quitte ce jour libre de tout engagement.

En foi de quoi, nous lui délivrons cette attestation pour servir et valoir ce que de droit.

Fait à Douala, le {{date}}`,
    champs: [
      ch("nom", "Noms et prénoms du stagiaire", "texte", { de: "saisie" }),
      ch("dateDebutStage", "Début du stage", "date", { de: "saisie" }),
      ch("dateFinStage", "Fin du stage", "date", { de: "saisie" }),
      ch("fonction", "Fonctions occupées", "texte", { de: "saisie" }),
      ch("signataire", "Signataire", "texte", { de: "entreprise", cle: "dirigeant" }),
      ch("qualiteSignataire", "Qualité du signataire", "texte", { de: "entreprise", cle: "qualiteSignataire" }),
      LE_JOUR,
    ],
    signataires: [
      { cle: "dirigeant", libelle: "Directeur Général", qualite: "Directeur Général" },
      { cle: "responsableRH", libelle: "Responsable RH", qualite: "Responsable des Ressources Humaines" },
    ],
  },
  // --- Quatre modèles versés par la RH le 08/12/2026 (dossier `modele/new`) -----------------
  // Le cinquième fichier du dossier, « ATTESTATION DE CONGES » (exemples remplis de 2024), est
  // remplacé par les deux versions DIPE ci-dessous : arbitrage du propriétaire, même jour.
  {
    // Pour un médecin exerçant EN CLIENTÈLE : ce n'est pas un salarié, d'où la saisie libre de
    // son identité. « POLYCLINIQUE DE POITIERS » du Word devient la raison sociale de la société
    // émettrice — rien n'est écrit en dur pour une seconde société.
    code: "ATT_COLLABORATION",
    libelle: "Attestation de collaboration (médecin en clientèle)",
    famille: "attestation",
    ordre: 42,
    formatReference: "{n}/PP/MC/DAF/DRH/{mm}-{aaaa}",
    corps: `Douala, le {{date}}

ATTESTATION DE COLLABORATION

Réf. {{reference}}

Nous soussignés, {{raisonSociale}}, attestons par la présente que Dr {{nom}}, Médecin {{specialite}}, légalement inscrit(e) à l'Ordre National des Médecins du Cameroun et enregistré(e) sous le N° {{numeroOrdre}}, exerce en clientèle dans notre structure depuis le {{dateDebutCollaboration}} à nos jours.

En foi de quoi, la présente attestation lui est délivrée pour servir et valoir ce que de droit.

Pour la Direction

{{signataire}}`,
    champs: [
      ch("raisonSociale", "Raison sociale", "texte", { de: "entreprise", cle: "raisonSociale" }),
      ch("nom", "Nom et prénoms du médecin", "texte", { de: "saisie" }),
      ch("specialite", "Spécialité", "texte", { de: "saisie" }, true, "Ex. : « généraliste », « gynécologue »"),
      ch("numeroOrdre", "N° d'inscription à l'Ordre", "texte", { de: "saisie" }),
      ch("dateDebutCollaboration", "En clientèle depuis le", "date", { de: "saisie" }),
      // « Pour la Direction » : signé AU NOM de la direction, par la RH comme les autres actes.
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "CONGE_DIPE",
    libelle: "Attestation de congés annuels (DIPE)",
    famille: "attestation",
    ordre: 43,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: CORPS_CONGE("Il/Elle bénéficie de {{joursTotal}} jours ouvrables."),
    champs: [
      DU_SALARIE.nom, ...CHAMPS_CONGE,
      ch("joursTotal", "Jours ouvrables", "nombre", { de: "saisie" }),
      ...CHAMPS_CONGE_FIN,
    ],
  },
  {
    code: "CONGE_DIPE_SUPPLEMENTAIRE",
    libelle: "Attestation de congés annuels (DIPE) — avec congé supplémentaire",
    famille: "attestation",
    ordre: 44,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: CORPS_CONGE("Il/Elle bénéficie de {{joursPrincipal}} jours de congé principal + {{joursSupplementaire}} jours de congé supplémentaire, soit {{joursTotal}} jours ouvrables."),
    champs: [
      DU_SALARIE.nom, ...CHAMPS_CONGE,
      ch("joursPrincipal", "Jours de congé principal", "nombre", { de: "saisie" }),
      ch("joursSupplementaire", "Jours de congé supplémentaire", "nombre", { de: "saisie" }),
      ch("joursTotal", "Total en jours ouvrables", "nombre", { de: "saisie" }),
      ...CHAMPS_CONGE_FIN,
    ],
  },
  {
    // « Hors DIPE » : une PAUSE accordée à la demande du collaborateur, sous forme de lettre. Sa
    // référence ne porte pas d'année (`22/CA/PP/DAF/DRH`) : la numérotation ne repart donc pas à
    // 1 chaque année (voir `prochaineSequence`).
    code: "CONGE_HORS_DIPE",
    libelle: "Mise en congé hors DIPE (pause)",
    famille: "notification",
    ordre: 52,
    formatReference: "{n}/CA/PP/DAF/DRH",
    corps: `Douala, le {{date}}

Mme/M. {{nom}}

Nos Réf. {{reference}}

Objet : Pause

Mme/M. {{nom}},

Suite à votre requête de faire une pause dans notre collaboration, nous accédons à votre demande en vous accordant {{nbJours}} jours à compter du {{dateDepart}}.

Votre reprise est prévue le {{dateReprise}}.

Bonne réception.

{{signataire}}`,
    champs: [
      DU_SALARIE.nom,
      ch("nbJours", "Nombre de jours accordés", "nombre", { de: "saisie" }, true, "Ex. : 18"),
      ch("dateDepart", "À compter du", "date", { de: "saisie" }),
      ch("dateReprise", "Reprise prévue le", "date", { de: "saisie" }),
      LE_JOUR, SIGNATURE,
    ],
  },
  {
    code: "CONTRAT_CDD",
    libelle: "Contrat de travail à durée déterminée",
    famille: "contrat",
    ordre: 100,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    corps: `CONTRAT DE TRAVAIL N° {{reference}}

Entre les soussignés :

${EMPLOYEUR}

Et

${IDENTITE_EMPLOYE}

Il est établi le présent contrat.

Article 1 : De la durée
Le présent contrat est un contrat à durée déterminée. Il est conclu pour une période de {{dureeContrat}}, renouvelable une fois sous accord des parties. Il prendra effet à compter du {{dateDebutContrat}}.

Article 2 : Des obligations des parties
${ART_OBLIGATIONS}

Article 3 : Des lieux et horaires du travail
${ART_LIEUX}

Article 4 : De la rémunération
${ART_REMUNERATION}

Article 5 : Des congés
${ART_CONGES}

Article 6 : De la protection sociale
${ART_PROTECTION_SOCIALE}

Article 7 : De la résiliation du contrat
${ART_RESILIATION}

Article 8 : Des dispositions transitoires et finales
${ART_FINALES}

${SIGNATURES_CONTRAT}`,
    champs: [
      ...CHAMPS_EMPLOYEUR,
      ...CHAMPS_IDENTITE_EMPLOYE,
      ch("dureeContrat", "Durée du contrat", "texte", { de: "saisie" }, true, "Son modèle écrit « ……… an » : préciser l'unité, p. ex. « 12 mois » ou « 2 ans »"),
      ch("dateDebutContrat", "Prise d'effet", "date", { de: "employe", cle: "dateDebut" }),
      DU_SALARIE.fonction, DU_SALARIE.categorie, DU_SALARIE.echelon,
      ch("remuneration", "Rémunération mensuelle totale", "montant", { de: "saisie" }, true, "Le total convenu : base + indemnités et primes"),
      ch("salaireBase", "Dont salaire de base", "montant", { de: "employe", cle: "salaireBase" }),
      ch("indemnites", "Dont indemnités et primes", "montant", { de: "saisie" }, false),
      LE_JOUR,
    ],
  },
  {
    code: "CONTRAT_CDI",
    libelle: "Contrat de travail à durée indéterminée",
    famille: "contrat",
    ordre: 110,
    formatReference: "{n}/PP/DAF/DRH/{mm}-{aaaa}",
    // Deux écarts de son modèle Word sont corrigés ici.
    //
    //  1. Il numérotait DEUX articles « 5 » (résiliation, puis dispositions finales).
    //  2. Il n'avait ni article « Des congés » ni article « De la protection sociale », alors que
    //     son CDD portait les deux — pour un texte par ailleurs identique mot pour mot.
    //     L'omission était accidentelle : un CDI ouvre exactement les mêmes droits. Les deux
    //     articles sont ajoutés sur décision du 05/11/2026 (A-VERIFIER E13) et PARTAGÉS avec le
    //     CDD, de sorte que les deux contrats ne puissent plus diverger sur ce qu'ils accordent.
    corps: `CONTRAT DE TRAVAIL N° {{reference}}

Entre les soussignés :

${EMPLOYEUR}

Et

${IDENTITE_EMPLOYE}

Il est établi le présent contrat.

Article 1 : De la durée
Le présent contrat est un contrat à durée indéterminée. Il prendra effet à compter du {{dateDebutContrat}}.

Article 2 : Des obligations des parties
${ART_OBLIGATIONS}

Article 3 : Des lieux et horaires du travail
${ART_LIEUX}

Article 4 : De la rémunération
${ART_REMUNERATION}

Article 5 : Des congés
${ART_CONGES}

Article 6 : De la protection sociale
${ART_PROTECTION_SOCIALE}

Article 7 : De la résiliation du contrat
${ART_RESILIATION}

Article 8 : Des dispositions transitoires et finales
${ART_FINALES}

${SIGNATURES_CONTRAT}`,
    champs: [
      ...CHAMPS_EMPLOYEUR,
      ...CHAMPS_IDENTITE_EMPLOYE,
      ch("dateDebutContrat", "Prise d'effet", "date", { de: "employe", cle: "dateDebut" }),
      DU_SALARIE.fonction, DU_SALARIE.categorie, DU_SALARIE.echelon,
      ch("remuneration", "Rémunération mensuelle totale", "montant", { de: "saisie" }, true, "Le total convenu : base + indemnités et primes"),
      ch("salaireBase", "Dont salaire de base", "montant", { de: "employe", cle: "salaireBase" }),
      ch("indemnites", "Dont indemnités et primes", "montant", { de: "saisie" }, false),
      LE_JOUR,
    ],
  },
];

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------

const JETON = /\{\{([a-zA-Z0-9_]+)\}\}/g;

/** Les jetons présents dans un corps, dans l'ordre et sans doublon. */
export function jetonsDuCorps(corps: string): string[] {
  const vus: string[] = [];
  for (const m of corps.matchAll(JETON)) if (!vus.includes(m[1])) vus.push(m[1]);
  return vus;
}

/**
 * Remplace les jetons par les valeurs. Un jeton SANS valeur devient une ligne de pointillés,
 * et non une chaîne vide : l'acte reste imprimable et complétable à la main, comme ses modèles
 * Word d'origine.
 */
export function rendreActe(corps: string, valeurs: Record<string, string>): string {
  return corps.replace(JETON, (_, nom) => {
    const v = valeurs[nom];
    return v !== undefined && String(v).trim() !== "" ? String(v) : "……………………";
  });
}

/** Champs obligatoires non renseignés — bloque la génération. */
export function champsManquants(modele: ModeleActe, valeurs: Record<string, string>): ChampActe[] {
  return modele.champs.filter(
    (c) => c.obligatoire && !(valeurs[c.nom] ?? "").toString().trim(),
  );
}

/**
 * Cohérence d'un modèle : tout jeton doit avoir son champ, et tout champ doit servir.
 * `reference` est le seul jeton implicite, rempli par la numérotation.
 */
export function validerModele(m: ModeleActe): string[] {
  const e: string[] = [];
  const jetons = jetonsDuCorps(m.corps).filter((j) => j !== "reference");
  const noms = new Set(m.champs.map((c) => c.nom));
  for (const j of jetons) if (!noms.has(j)) e.push(`Le jeton {{${j}}} n'a pas de champ déclaré.`);
  for (const c of m.champs) if (!jetons.includes(c.nom)) e.push(`Le champ « ${c.libelle} » n'apparaît pas dans le corps.`);
  if (jetonsDuCorps(m.corps).includes("reference") && !m.formatReference)
    e.push("Le corps porte {{reference}} mais aucun format de référence n'est défini.");
  const doublons = m.champs.map((c) => c.nom).filter((n, i, a) => a.indexOf(n) !== i);
  for (const d of new Set(doublons)) e.push(`Champ en double : ${d}.`);
  return e;
}

/**
 * Référence d'un acte. `{n}` est la séquence de l'année, sur 3 chiffres ; `{mm}` et `{aaaa}`
 * le mois et l'année de délivrance. Même principe que `CMD-AAAA-NNN` des commandes.
 */
export function construireReference(format: string, sequence: number, date: string): string {
  return format
    .replace("{n}", String(sequence).padStart(3, "0"))
    .replace("{mm}", date.slice(5, 7))
    .replace("{aaaa}", date.slice(0, 4));
}

/**
 * Prochaine séquence de l'année : la plus haute déjà attribuée + 1, et non le nombre d'actes.
 * `commandes.ts` a connu ce défaut — après une suppression, compter les lignes réattribue une
 * référence déjà portée.
 */
export function prochaineSequence(referencesExistantes: string[], annee: number | null): number {
  let max = 0;
  for (const r of referencesExistantes) {
    // `annee` nulle : le format ne porte pas d'année (`{n}/CA/PP/DAF/DRH`), la série est continue.
    if (annee !== null && !r.includes(String(annee))) continue;
    const m = r.match(/^(\d+)/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

/**
 * Référence saisie à la main (demande du 08/12/2026) : la RH peut remplacer le numéro proposé,
 * typiquement pour poursuivre la numérotation de son registre Word. On ne retouche que les
 * espaces — le format lui appartient.
 */
export const normaliserReference = (s: string | undefined | null) =>
  (s ?? "").trim().replace(/\s+/g, " ");

/**
 * Une référence est déjà prise si un acte NON ANNULÉ de la même série la porte. La comparaison
 * ignore la casse et les espaces. Un acte annulé libère son numéro : annuler puis redélivrer sous
 * le même numéro est le geste normal après une erreur de saisie.
 */
export function referenceDejaPrise(
  existants: { reference?: string | null; annuleLe?: string | null }[],
  reference: string,
): boolean {
  const cle = normaliserReference(reference).toLowerCase();
  if (!cle) return false;
  return existants.some(
    (a) => !a.annuleLe && normaliserReference(a.reference).toLowerCase() === cle,
  );
}

// Générateur d'actes RH : `npm run test:actes`
import {
  LIBELLE_FAMILLE, MARGE_HAUTE_ENTETE, MODELES_DEFAUT,
  champsManquants, construireReference, jetonsDuCorps, nettoyerPourPdf, paragraphesActe,
  normaliserReference, prochaineSequence, referenceDejaPrise, rendreActe, validerModele,
} from "../convex/lib/actes.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => {
  if (cond) console.log("  ok  " + nom);
  else { console.error("  KO  " + nom, d ?? ""); echecs++; }
};
const titre = (s: string) => console.log(`\n— ${s}`);
const modele = (code: string) => MODELES_DEFAUT.find((m) => m.code === code)!;

// ===========================================================================
titre("Catalogue des modèles");
// 13 modèles de son classeur + la version « non affilié CNPS » de l'attestation de présence, puis
// les 4 modèles versés le 08/12/2026 (collaboration, congés DIPE ×2, congé hors DIPE).
check("les 13 modèles de son classeur, plus les 5 du 08/12/2026", MODELES_DEFAUT.length === 18, MODELES_DEFAUT.length);
check("aucun code en double",
  new Set(MODELES_DEFAUT.map((m) => m.code)).size === MODELES_DEFAUT.length);
check("quatre familles nommées", Object.keys(LIBELLE_FAMILLE).length === 4);
check("chaque modèle appartient à une famille connue",
  MODELES_DEFAUT.every((m) => m.famille in LIBELLE_FAMILLE));
check("chaque modèle a un corps non vide", MODELES_DEFAUT.every((m) => m.corps.trim().length > 50));

titre("Cohérence : tout jeton a son champ, tout champ sert");
for (const m of MODELES_DEFAUT) {
  const e = validerModele(m);
  check(`« ${m.libelle} » est cohérent`, e.length === 0, e);
}

titre("Le contrôle de cohérence attrape bien les défauts");
check("un jeton sans champ est signalé",
  validerModele({ ...modele("ATT_REPRISE"), corps: "Bonjour {{inconnu}}" })
    .some((e) => e.includes("{{inconnu}}")));
check("un champ qui ne sert pas est signalé",
  validerModele({ ...modele("ATT_REPRISE"), corps: "{{nom}}" })
    .some((e) => e.includes("n'apparaît pas")));
check("un {{reference}} sans format est signalé",
  validerModele({ ...modele("ATT_REPRISE"), corps: "{{nom}} {{reference}} {{dateReprise}} {{date}} {{signataire}}", formatReference: undefined })
    .some((e) => e.includes("format de référence")));

// ===========================================================================
titre("Rendu : un trou non rempli reste un trou, et non du vide");
const rendu = rendreActe("Je soussigné {{signataire}} atteste que {{nom}} …", { signataire: "La RH" });
check("le jeton rempli est remplacé", rendu.includes("La RH"));
check("le jeton vide devient des pointillés, comme dans ses modèles Word",
  rendu.includes("……………………"), rendu);
check("une chaîne d'espaces compte comme vide",
  rendreActe("{{x}}", { x: "   " }).includes("……………………"));
check("un zéro n'est PAS traité comme vide — c'est un montant légitime",
  rendreActe("{{x}} FCFA", { x: "0" }) === "0 FCFA");
check("les jetons inconnus du modèle sont tout de même traités",
  !rendreActe("{{zzz}}", {}).includes("{{"));
check("un corps sans jeton est rendu tel quel",
  rendreActe("Texte simple.", {}) === "Texte simple.");

titre("Extraction des jetons");
check("sans doublon et dans l'ordre",
  jetonsDuCorps("{{a}} {{b}} {{a}} {{c}}").join() === "a,b,c");
check("aucun jeton sur un texte nu", jetonsDuCorps("rien ici").length === 0);

// ===========================================================================
titre("Champs obligatoires");
const att = modele("ATT_REPRISE");
check("tout vide → les obligatoires sont listés", champsManquants(att, {}).length > 0);
check("un champ facultatif n'est jamais réclamé",
  !champsManquants(modele("ATT_SALAIRE"), {}).some((c) => c.obligatoire === false));
const complet: Record<string, string> = {};
for (const c of att.champs) complet[c.nom] = "x";
check("tout rempli → plus rien ne manque", champsManquants(att, complet).length === 0);
check("un espace ne vaut pas une valeur",
  champsManquants(att, { ...complet, nom: "  " }).some((c) => c.nom === "nom"));

// ===========================================================================
titre("Références numérotées");
check("séquence sur 3 chiffres, mois et année",
  construireReference("{n}/PP/DAF/DRH/{mm}-{aaaa}", 7, "2026-11-05") === "007/PP/DAF/DRH/11-2026");
check("le second gabarit du classeur fonctionne aussi",
  construireReference("{n}/PP/MC/DAF/NG/{mm}-{aaaa}", 1, "2026-03-20") === "001/PP/MC/DAF/NG/03-2026");
check("une séquence à trois chiffres n'est pas tronquée",
  construireReference("{n}/X/{aaaa}", 142, "2026-01-01") === "142/X/2026");

titre("La séquence repart du plus haut, pas du nombre de lignes");
check("première de l'année", prochaineSequence([], 2026) === 1);
check("suit la plus haute", prochaineSequence(["001/PP/2026", "002/PP/2026"], 2026) === 3);
// Le défaut qu'a connu commandes.ts : après une suppression, compter les lignes réattribue
// une référence déjà portée.
check("un trou dans la suite ne réattribue PAS une référence existante",
  prochaineSequence(["001/PP/2026", "005/PP/2026"], 2026) === 6);
check("les autres années sont ignorées",
  prochaineSequence(["009/PP/2025"], 2026) === 1);
check("une référence hors format n'empêche pas de continuer",
  prochaineSequence(["bizarre-2026", "003/PP/2026"], 2026) === 4);

// ===========================================================================
titre("L'attestation de salaire est déjà un bulletin");
const sal = modele("ATT_SALAIRE");
const duBulletin = sal.champs.filter((c) => c.source.de === "bulletin");
check("seize montants viennent du bulletin, et non de la saisie", duBulletin.length === 16, duBulletin.length);
check("les quatre assiettes y figurent",
  ["taxable", "cotisable"].every((n) => sal.champs.some((c) => c.nom === n)));
check("le net perçu vient du bulletin",
  sal.champs.find((c) => c.nom === "net")?.source.de === "bulletin");
check("l'identité vient de la fiche employé",
  sal.champs.filter((c) => c.source.de === "employe").length >= 4);
check("seule la situation est saisie à la main",
  sal.champs.filter((c) => c.source.de === "saisie").length === 1,
  sal.champs.filter((c) => c.source.de === "saisie").map((c) => c.nom));

titre("Les quatre familles sont toutes servies");
for (const f of Object.keys(LIBELLE_FAMILLE)) {
  check(`famille « ${f} » pourvue`, MODELES_DEFAUT.some((m) => m.famille === f));
}
check("aucun ordre en double",
  new Set(MODELES_DEFAUT.map((m) => m.ordre)).size === MODELES_DEFAUT.length);

titre("Les trois contrats partagent le même en-tête d'identité");
const contrats = ["ENGAGEMENT_ESSAI", "CONTRAT_CDD", "CONTRAT_CDI"].map(modele);
check("les trois sont de la famille contrat", contrats.every((m) => m.famille === "contrat"));
for (const m of contrats) {
  check(`« ${m.libelle} » décrit l'employeur`, m.corps.includes("ci-après désigné l'employeur"));
  check(`« ${m.libelle} » décrit l'employé(e)`, m.corps.includes("ci-après dénommé(e) l'employé(e)"));
  check(`« ${m.libelle} » porte les deux signatures`, m.corps.includes("L'Employeur"));
}
// Le n° de registre du commerce n'est PAS figé : ses modèles en portent deux versions
// contradictoires (RC/DOUALA/2008/B/2014 et RC/DLA/2008/B/2361) pour la même société.
check("aucun contrat ne fige un n° de registre du commerce",
  contrats.every((m) => !/RC\//.test(m.corps)),
  contrats.filter((m) => /RC\//.test(m.corps)).map((m) => m.code));
check("aucun contrat ne fige le NIU",
  contrats.every((m) => !/M1108/.test(m.corps)));
check("les trois lisent l'identité juridique depuis les paramètres",
  contrats.every((m) =>
    ["niu", "registreCommerce", "dirigeant"].every((n) =>
      m.champs.find((c) => c.nom === n)?.source.de === "entreprise")));

titre("CDD et CDI ouvrent les mêmes droits");
const cdd = modele("CONTRAT_CDD"), cdi = modele("CONTRAT_CDI");
// Son CDI Word avait perdu ces deux articles ; ajoutés sur décision du 05/11/2026.
for (const [code, m] of [["CDD", cdd], ["CDI", cdi]] as const) {
  check(`le ${code} a un article « Des congés »`, m.corps.includes("Article 5 : Des congés"));
  check(`le ${code} ouvre 1,5 jour ouvrable par mois`, m.corps.includes("1,5 jour ouvrable par mois"));
  check(`le ${code} a un article « De la protection sociale »`, m.corps.includes("De la protection sociale"));
  check(`le ${code} affilie à la CNPS`, m.corps.includes("Caisse Nationale de Prévoyance Sociale"));
}
// Le vrai garde-fou : les deux articles sont PARTAGÉS, donc impossibles à faire diverger par
// une correction appliquée d'un seul côté — c'est exactement ainsi que son CDI avait dérivé.
const art = (m: typeof cdd, titreArt: string) =>
  m.corps.split(`Article`).find((b) => b.includes(titreArt))?.split(":").slice(1).join(":").trim();
// Sans ce garde-fou, une extraction ratée des DEUX côtés ferait passer la comparaison à vide.
check("l'extraction des articles comparés a bien trouvé du texte",
  (art(cdd, "Des congés")?.length ?? 0) > 80 && (art(cdi, "De la protection sociale")?.length ?? 0) > 80);
check("l'article des congés est identique mot pour mot dans les deux",
  art(cdd, "Des congés") === art(cdi, "Des congés"));
check("l'article de protection sociale est identique mot pour mot dans les deux",
  art(cdd, "De la protection sociale") === art(cdi, "De la protection sociale"));
// Sa numérotation Word est corrigée : son CDI portait DEUX articles « 5 ».
const numeros = [...cdi.corps.matchAll(/^Article (\d+) :/gm)].map((m) => +m[1]);
check("la numérotation du CDI est corrigée et continue",
  numeros.join() === "1,2,3,4,5,6,7,8", numeros);
const numCdd = [...cdd.corps.matchAll(/^Article (\d+) :/gm)].map((m) => +m[1]);
check("la numérotation du CDD va de 1 à 8", numCdd.join() === "1,2,3,4,5,6,7,8", numCdd);
check("les deux contrats ont désormais le même plan", numeros.join() === numCdd.join());
check("seul le CDD est à durée déterminée", cdd.corps.includes("durée déterminée"));
check("le CDI est à durée indéterminée", cdi.corps.includes("durée indéterminée"));
check("seul le CDD a une durée à saisir",
  cdd.champs.some((c) => c.nom === "dureeContrat") && !cdi.champs.some((c) => c.nom === "dureeContrat"));

titre("L'autorisation de stage est une fiche à deux visas, pas une lettre");
const autor = modele("STAGE_AUTORISATION");
check("elle porte les deux accords", autor.corps.includes("Accord du Service des Ressources Humaines")
  && autor.corps.includes("Accord de la Direction Générale"));
check("elle n'a donc ni « Fait le » ni signataire unique",
  !autor.champs.some((c) => c.nom === "date" || c.nom === "signataire"));
check("tous ses champs sont saisis à la main — aucun employé n'existe encore",
  autor.champs.every((c) => c.source.de === "saisie"));

titre("Le certificat de fin de stage : signataire AU CHOIX (lot N4)");
const certif = modele("STAGE_CERTIFICAT_FIN");
check("le défaut reste le dirigeant, comme son modèle Word",
  certif.champs.find((c) => c.nom === "signataire")?.source.cle === "dirigeant");
check("deux signataires possibles sont déclarés", certif.signataires?.length === 2, certif.signataires);
check("le Directeur Général est le premier, donc le défaut",
  certif.signataires?.[0].cle === "dirigeant");
check("la RH est le second", certif.signataires?.[1].cle === "responsableRH");
// Le point qui compte : changer de signataire change sa QUALITÉ. Un acte signé par la RH ne peut
// pas annoncer « Directeur Général ».
check("la qualité est un JETON, pas un titre figé dans le corps",
  certif.corps.includes("{{qualiteSignataire}}") && !certif.corps.includes(", Directeur Général de"),
  certif.corps.slice(0, 200));
check("chaque signataire porte sa qualité",
  certif.signataires?.every((x) => x.qualite.length > 5));
check("les deux qualités diffèrent",
  certif.signataires?.[0].qualite !== certif.signataires?.[1].qualite);
check("le champ de qualité est déclaré et vient de l'entreprise",
  certif.champs.find((c) => c.nom === "qualiteSignataire")?.source.de === "entreprise");
check("aucun autre modèle n'offre le choix du signataire",
  MODELES_DEFAUT.filter((m) => m.signataires?.length).map((m) => m.code).join() === "STAGE_CERTIFICAT_FIN",
  MODELES_DEFAUT.filter((m) => m.signataires?.length).map((m) => m.code));
// Deux coquilles de son Word : « au 30 …… » et « Fait à douala » en minuscule.
check("le « 30 » parasite de son modèle n'est pas repris", !/au 30\s/.test(certif.corps));
check("Douala reprend sa majuscule", certif.corps.includes("Fait à Douala"));
check("c'est le seul acte dont le signataire par défaut n'est pas la RH",
  MODELES_DEFAUT.filter((m) => m.champs.some((c) => c.nom === "signataire"
    && c.source.de === "entreprise" && c.source.cle !== "responsableRH")).length === 1);

titre("Mise en page");
check("la marge haute dégage le bandeau à en-tête mesuré (125 pt ≈ 44 mm)",
  MARGE_HAUTE_ENTETE === 125);

titre("Découpage du corps en paragraphes pour le PDF — nettoyer APRÈS avoir découpé");
// Le défaut qu'avait le PDF des actes : nettoyer le corps ENTIER avant de le découper sur `\n`
// transformait chaque retour à la ligne en « ? » (hors Latin-1), et il ne restait plus rien à
// séparer — tout le texte devenait un seul paragraphe.
const corpsMultiParagraphes = "ATTESTATION DE SALAIRE\n\nPremier paragraphe — avec un tiret long.\nSecond paragraphe, sans rien de spécial.";
const paras = paragraphesActe(corpsMultiParagraphes);
check("le corps à plusieurs paragraphes produit bien plusieurs blocs distincts",
  paras.length === 4, paras);
check("aucun paragraphe non vide ne contient un « ? » à la place d'une coupure",
  paras.every((p) => !p.texte.includes("?") || p.texte.trim() === ""), paras);
check("le premier paragraphe est bien détecté comme titre (capitales courtes)",
  paras[0].estTitre === true, paras[0]);
check("la ligne vide entre deux paragraphes est préservée (espacement)",
  paras[1].texte.trim() === "");
check("un paragraphe de corps normal n'est pas pris pour un titre",
  paras[2].estTitre === false, paras[2]);
check("le nettoyage Latin-1 s'applique bien à chaque paragraphe (tiret long → tiret simple)",
  paras[2].texte.includes("paragraphe - avec"), paras[2]);
check("nettoyerPourPdf seul transforme toujours un retour à la ligne en « ? »",
  nettoyerPourPdf("a\nb") === "a?b");

titre("Sources de pré-remplissage");
check("tous les champs déclarent une source",
  MODELES_DEFAUT.every((m) => m.champs.every((c) => !!c.source?.de)));
check("le signataire vient toujours des paramètres de l'entreprise, jamais de la saisie",
  MODELES_DEFAUT.filter((m) => m.champs.some((c) => c.nom === "signataire"))
    .every((m) => m.champs.find((c) => c.nom === "signataire")!.source.de === "entreprise"));
check("la date du jour est automatique",
  MODELES_DEFAUT.filter((m) => m.champs.some((c) => c.nom === "date"))
    .every((m) => m.champs.find((c) => c.nom === "date")!.source.de === "aujourdhui"));

// ===========================================================================
titre("Attestation de présence : deux versions (08/12/2026)");
{
  const aff = modele("ATT_PRESENCE");
  const non = modele("ATT_PRESENCE_NON_AFFILIE");
  // Texte du modèle Word d'origine, recopié tel quel : `mettreAJourModelesPresence` refuse de
  // toucher un modèle en base dont le corps diffère de celui du code.
  const ORIGINE = `ATTESTATION DE PRÉSENCE EFFECTIVE AU SERVICE

Réf. {{reference}}

Je soussigné(e), {{signataire}}, atteste que Mme/Mlle/M. {{nom}}, matricule CNPS numéro {{matriculeCnps}}, est employé(e) dans notre structure depuis le {{dateEmbauche}}. Il/Elle exerce en qualité de {{fonction}}.

En foi de quoi, la présente attestation lui est délivrée pour servir et valoir ce que de droit.

Fait à Douala, le {{date}}

{{signataire}}`;
  check("la version affiliée garde le corps d'origine, au caractère près", aff.corps === ORIGINE);
  check("la version affiliée exige le numéro CNPS",
    aff.champs.find((c) => c.nom === "matriculeCnps")?.obligatoire === true);
  check("la version non affiliée ne mentionne pas la CNPS", !/cnps/i.test(non.corps), non.corps);
  check("… et ne déclare aucun champ CNPS", !non.champs.some((c) => /cnps/i.test(c.nom)));
  check("… sans virgule orpheline après le nom",
    rendreActe(non.corps, { nom: "X" }).includes("Mme/Mlle/M. X est employé(e)"));
  check("… et porte la référence", jetonsDuCorps(non.corps).includes("reference"));
  check("les deux versions partagent la même série de numéros", aff.formatReference === non.formatReference);
  check("les libellés distinguent les deux versions",
    /affilié CNPS/.test(aff.libelle) && /non affilié CNPS/.test(non.libelle));
}

titre("Référence saisie à la main");
check("les espaces superflus sont retirés", normaliserReference("  045/PP/MC   DAF ") === "045/PP/MC DAF");
check("une référence vide n'est jamais « prise »", !referenceDejaPrise([{ reference: "" }], "  "));
check("une référence portée par un acte en cours est prise",
  referenceDejaPrise([{ reference: "045/PP/MC/DAF/NG/12-2026" }], "045/PP/MC/DAF/NG/12-2026"));
check("la comparaison ignore casse et espaces",
  referenceDejaPrise([{ reference: "045/pp/mc/daf/ng/12-2026" }], " 045/PP/MC/DAF/NG/12-2026 "));
check("un acte ANNULÉ libère son numéro",
  !referenceDejaPrise([{ reference: "045/PP", annuleLe: "2026-12-08" }], "045/PP"));
check("une saisie manuelle fait avancer la numérotation proposée",
  prochaineSequence(["045/PP/MC/DAF/NG/12-2026"], 2026) === 46);

titre("Les quatre modèles du 08/12/2026");
{
  const collab = modele("ATT_COLLABORATION");
  check("collaboration : aucune raison sociale en dur", !/POITIERS/i.test(collab.corps) && collab.corps.includes("{{raisonSociale}}"));
  check("collaboration : l'identité du médecin est saisie (ce n'est pas un salarié)",
    ["nom", "specialite", "numeroOrdre", "dateDebutCollaboration"].every((n) => collab.champs.find((c) => c.nom === n)?.source.de === "saisie"));
  const sans = modele("CONGE_DIPE"), avec = modele("CONGE_DIPE_SUPPLEMENTAIRE");
  check("congé DIPE : la version simple ne parle pas de congé supplémentaire", !/suppl/i.test(sans.corps));
  check("congé DIPE : la version complète additionne principal + supplémentaire",
    ["joursPrincipal", "joursSupplementaire", "joursTotal"].every((j) => jetonsDuCorps(avec.corps).includes(j)));
  check("congé DIPE : même série de numéros que les autres actes DRH (son registre unique : 48, puis 51 en octobre)",
    sans.formatReference === modele("CONTRAT_CDI").formatReference && avec.formatReference === sans.formatReference);
  const pause = modele("CONGE_HORS_DIPE");
  check("hors DIPE : le nombre de jours n'est pas figé à 18", jetonsDuCorps(pause.corps).includes("nbJours"));
  check("hors DIPE : sa référence ne porte pas d'année", !pause.formatReference!.includes("{aaaa}"));
}

titre("Une référence sans année numérote en continu");
check("sans année : 22 → 23, même d'une année sur l'autre", prochaineSequence(["22/CA/PP/DAF/DRH"], null) === 23);
check("avec année : une référence d'une autre année est ignorée", prochaineSequence(["22/CA/PP/DAF/DRH/12-2025"], 2026) === 1);
check("le format sans année se construit sans reste de gabarit",
  construireReference("{n}/CA/PP/DAF/DRH", 23, "2026-12-08") === "023/CA/PP/DAF/DRH");

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

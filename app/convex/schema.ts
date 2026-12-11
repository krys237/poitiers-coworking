import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

// Montants: toujours en ENTIERS FCFA (pas de décimales).
// Périodes de paie: chaîne "YYYY-MM". Dates: chaîne "YYYY-MM-DD".

const ROLE = v.union(
  v.literal("employe"),        // niv. 1
  v.literal("chef_equipe"),    // niv. 2
  v.literal("comptable"),      // niv. 3
  v.literal("gestionnaire_rh"),// niv. 4  (= Directeur RH)
  v.literal("da1"),            // niv. 5  (Directeur Administratif — le niveau 6 ex-DA2 est retiré)
  v.literal("dg"),             // niv. 7  (Admin)
  v.literal("super_admin"),    // niv. 8  (technique : développeur)
  v.literal("auditeur_externe")// spécial (orthogonal)
);

const SOCIETE = v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"));

/**
 * Fenêtre de dépôt des comptes rendus propre à un poste (lot C1).
 *
 * EXPORTÉ exprès, et réutilisé tel quel par le validateur d'arguments de
 * `parametres.enregistrerReglages` : les deux décrivent la même donnée, et les laisser diverger
 * est précisément le défaut qui a fait échouer toute clôture de paie en novembre — un validateur
 * de schéma oubliait quatre champs que le calcul produisait, et chaque insertion était rejetée.
 */
export const regleFenetrePosteV = v.object({
  poste: v.string(), ouverture: v.number(), fermeture: v.number(), samedi: v.boolean(),
  // Ciblage explicite (09/12/2026) — absent = règle historique, comparée au poste puis au rôle.
  cible: v.optional(v.union(v.literal("membre"), v.literal("poste"), v.literal("service"), v.literal("role"))),
  cibleId: v.optional(v.string()),   // id du membre ou du service visé
});

export default defineSchema({
  // Tables de Convex Auth : authSessions, authAccounts, authRefreshTokens,
  // authVerificationCodes, authVerifiers, authRateLimits — et `users`, que l'on REDÉFINIT
  // juste en dessous pour que la table métier existante SOIT la table d'identité.
  // L'ordre compte : notre définition de `users` écrase celle d'authTables.
  ...authTables,

  // ---- Multi-société (chantier du 26/11/2026) ----
  //
  // Une ENTITÉ est une personne morale : POLYCLINIQUE DE POITIERS, EDR-TIM, LES LILAS. Chacune a
  // son registre du commerce, son NIU, ses employés, ses comptes. C'est l'espace de travail entre
  // lesquels le directeur bascule, et c'est la dimension de cloisonnement de toute l'application.
  //
  // ⚠️ NE PAS CONFONDRE avec le champ `societe` (`SESAME | SOFINA | SGC`) que portent `employes`,
  // `bulletins` et la chaîne de paie : celui-là est le DÉCLARANT de paie, transversal aux entités
  // — un bulletin par déclarant, un DIPE par déclarant. Les deux coexistent sur la même ligne et
  // ne veulent pas dire la même chose. C'est pour cette raison que le nouveau champ s'appelle
  // `entiteId` et non `societeId` : lire l'un en croyant tenir l'autre afficherait les données
  // d'une autre entité. Le raisonnement complet est dans `docs/multi-societe/MODELE.md` § 1 bis.
  //
  // À l'écran, l'entité s'appelle « Société » — le libellé utilisateur n'a pas à suivre le nom du
  // champ.
  entites: defineTable({
    nom: v.string(),                          // "POLYCLINIQUE DE POITIERS" — affiché partout
    /** Slug stable, jamais affiché : sert de clé dans les exports et les journaux, là où un `_id` serait illisible et un `nom` instable. Immuable après création. */
    code: v.string(),
    actif: v.boolean(),
    ordre: v.number(),                        // ordre du sélecteur
    // Identité juridique — ce que `parametresEntreprise` portait pour l'entreprise unique.
    raisonSociale: v.optional(v.string()),
    adresse: v.optional(v.string()),
    telephone: v.optional(v.string()),
    niu: v.optional(v.string()),
    numeroCnps: v.optional(v.string()),
    registreCommerce: v.optional(v.string()),
    dirigeant: v.optional(v.string()),
    /** Expéditeur du courrier de paie : chaque société écrit sous son propre nom. */
    emailExpediteur: v.optional(v.string()),
    logoId: v.optional(v.id("_storage")),
    /**
     * Les modules ouverts sur cette société — voir `lib/modulesEntite.ts` pour les deux règles.
     *
     * **ABSENT = toutes les sociétés d'avant ce champ continuent comme avant.** Sans cette
     * tolérance, poser ce champ éteindrait POITIERS (93 fiches, 51 journées) derrière un menu
     * vide. Une liste absente n'est pas une liste vide.
     *
     * **VIDE = aucun module** : l'état d'une société qui vient d'être créée, par décision du
     * propriétaire du 07/12/2026. Elle annonce alors qu'elle attend sa configuration au lieu de
     * présenter les écrans d'un autre métier.
     *
     * Rien n'est codé en dur, et c'est la contrainte explicite du propriétaire : il n'existe
     * aucun profil par métier dans le code. La direction coche ce dont chaque société a besoin.
     */
    modulesActifs: v.optional(v.array(v.string())),
  })
    .index("by_code", ["code"])
    .index("by_actif_ordre", ["actif", "ordre"]),

  // Un accès accordé à un membre sur une entité qui n'est pas la sienne.
  //
  // C'est ce qui réalise la demande du propriétaire du 25/11/2026 : « nous devons pouvoir définir
  // des niveaux d'accès à différentes sociétés au besoin, de sorte que si je veux que le DAF de
  // Poitiers ait accès aux comptes d'une autre à un niveau ou à un autre, je puisse le faire. »
  //
  // Un membre EXISTE UNE SEULE FOIS, quelles que soient les sociétés où il travaille : on ne
  // duplique jamais une personne, sinon elle aurait deux comptes, deux mots de passe et deux
  // historiques. C'est cette table qui porte ses périmètres.
  //
  // Décision du 26/11/2026 : le **DG** et le **super administrateur** atteignent toutes les
  // entités actives SANS ligne d'accès — « quelque part c'est un admin ». Tout autre rôle, y
  // compris l'auditeur externe (niveau 0, hors hiérarchie), n'atteint que son entité principale et
  // ses accès explicites.
  accesEntites: defineTable({
    membreId: v.id("users"),
    entiteId: v.id("entites"),
    /** Le rôle du membre DANS cette entité. Absent = il y porte son rôle global (`users.role`). Jamais d'un niveau supérieur au rôle global : ce serait une porte d'escalade. */
    role: v.optional(v.string()),
    /** Exceptions par module, bornées à cette entité — même forme que `users.droitsPerso`. */
    droitsPerso: v.optional(v.array(v.object({ module: v.string(), voir: v.boolean(), faire: v.boolean() }))),
    /** Faux = accès RÉVOQUÉ, et non supprimé : la trace de qui l'avait accordé reste lisible. */
    actif: v.boolean(),
    accordePar: v.optional(v.id("users")),
    accordeLe: v.optional(v.string()),
  })
    .index("by_membre", ["membreId"])
    .index("by_entite", ["entiteId"])
    .index("by_membre_entite", ["membreId", "entiteId"]),

  // ---- Accès & organisation (Phase 0) ----
  users: defineTable({
    /** Entité d'appartenance du membre, présélectionnée à l'arrivée. Ses autres périmètres vivent dans `accesEntites`. */
    entitePrincipaleId: v.optional(v.id("entites")),
    // Champs attendus par Convex Auth (tous optionnels côté métier).
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),

    // Champs métier. `email` reste OBLIGATOIRE : cette application n'a pas de compte
    // anonyme, et toute création de membre passe par `auth.createOrUpdateUser`.
    email: v.string(),
    // Jetons hérités : "dev:dg" (bypass de développement), "demo:*" (jeux de démo),
    // "pending:<email>" (membre pré-provisionné pas encore connecté). Absent pour un
    // compte créé par Convex Auth : l'identité est alors l'_id de la ligne elle-même.
    tokenIdentifier: v.optional(v.string()),
    nom: v.optional(v.string()),
    role: ROLE,
    poste: v.optional(v.string()),
    departement: v.optional(v.string()),
    codeAcces: v.optional(v.string()),// code personnel optionnel
    societe: v.optional(SOCIETE),
    isActive: v.boolean(),
    // Distingue « jamais encore autorisé » (inscription spontanée, en attente d'un DG) de
    // « désactivé » (compte révoqué). Les deux ont isActive: false, mais seul le premier
    // obtient une session — pour afficher un écran d'attente au lieu d'une erreur opaque.
    enAttente: v.optional(v.boolean()),
    // Exceptions individuelles aux droits de son rôle, posées par le directeur (rbac.droitsEffectifs).
    droitsPerso: v.optional(v.array(v.object({ module: v.string(), voir: v.boolean(), faire: v.boolean() }))),
    // Fiche employé du membre (« Mes bulletins ») ; à défaut, rapprochement par e-mail.
    employeId: v.optional(v.id("employes")),
    /**
     * Service de rattachement du MEMBRE, pour router son compte rendu vers son chef de service.
     *
     * Le service existait déjà sur la fiche employé (`employes.serviceId`), mais un compte rendu
     * est écrit par un membre, et tout membre n'a pas de fiche : passer par elle laisserait sans
     * chef quiconque n'en a pas. Le champ est donc porté ici, et repris de la fiche quand elle
     * existe — `services.serviceDuMembre` applique ce repli, pour que les deux cohabitent sans
     * qu'on ait à choisir lequel fait foi au cas par cas.
     */
    serviceId: v.optional(v.id("services")),
    // Mot de passe provisoire posé par la Direction (création ou réinitialisation) : l'interface impose
    // de le changer avant toute autre chose (décision du 13/10/2026, lib/motDePasse.ts).
    doitChangerMotDePasse: v.optional(v.boolean()),
    // Préférences de notification du membre (lot S2) : types mis en silence.
    notifsSilencieuses: v.optional(v.array(v.string())),
  })
    .index("by_token", ["tokenIdentifier"])
    // `email` et `phone` sont les noms d'index EXIGÉS par Convex Auth
    // (server/implementation/users.js les interroge tels quels) — ne pas renommer.
    .index("email", ["email"])
    .index("phone", ["phone"]),

  parametresEntreprise: defineTable({ // singleton (une seule ligne)
    nom: v.string(),
    adresse: v.string(),
    logoUrl: v.optional(v.string()),
    filigrane: v.optional(v.string()),
    couleurEntete: v.optional(v.string()),
    modeleCourrier: v.optional(v.string()),   // lettre d'accompagnement ({nom} {periode} {net} {entreprise})
    emailExpediteur: v.optional(v.string()),  // adresse "from" des envois
    congesParMois: v.optional(v.number()),    // jours de congé acquis par mois de service (déf. 1.5)
    niu: v.optional(v.string()),              // NIU de l'entreprise (en-tête bulletin)
    numeroCnps: v.optional(v.string()),       // N° CNPS employeur (en-tête bulletin)
    dirigeant: v.optional(v.string()),        // nom du dirigeant — en-tête des contrats et certificat de fin de stage
    registreCommerce: v.optional(v.string()), // n° RC — ses modèles Word en portent DEUX versions, voir A-VERIFIER
    responsableRH: v.optional(v.string()),    // visa du responsable RH sur les bulletins
    jourPaiement: v.optional(v.number()),     // jour de paiement du mois suivant (déf. 5)
    reglages: v.optional(v.object({           // réglages de fonctionnement — voir lib/reglages.ts (défauts = anciennes constantes)
      crHeureOuverture: v.optional(v.number()), crHeureFermeture: v.optional(v.number()), crSamedi: v.optional(v.boolean()),
      crFenetresParPoste: v.optional(v.array(regleFenetrePosteV)),
      verrouFinancierMin: v.optional(v.number()), verrouCaisseMin: v.optional(v.number()),
      envoiReelActive: v.optional(v.boolean()), whatsappReelActive: v.optional(v.boolean()), iaDocumentsActive: v.optional(v.boolean()), pdfAutoCloture: v.optional(v.boolean()),
      joursBaseDefaut: v.optional(v.number()), plafondSaisie: v.optional(v.number()),
      // Rappels d'échéance de contrat (N2).
      rappelPremierAvisJours: v.optional(v.number()),
      rappelHebdoDepuisJours: v.optional(v.number()),
      rappelQuotidienDepuisJours: v.optional(v.number()),
      // Notifications & rappels (lots S3, S4, S5).
      whatsappNotifsActive: v.optional(v.boolean()),
      pushReelActive: v.optional(v.boolean()),
      relanceCommandeH: v.optional(v.number()),
      relanceInterventionH: v.optional(v.number()),
      relanceInterventionHauteH: v.optional(v.number()),
      relanceLitigeH: v.optional(v.number()),
      relanceCrH: v.optional(v.number()),
      escaladeH: v.optional(v.number()),
    })),
    // Droits VOIR / FAIRE par rôle et par module, quand ils diffèrent du défaut (rbac.droitsEffectifs).
    droitsRoles: v.optional(v.array(v.object({ role: v.string(), module: v.string(), voir: v.boolean(), faire: v.boolean() }))),
    // Identité DÉCLARANTE de chaque société (lot R2 bis). « SESAME déclare de son côté » : chaque
    // société dépose son propre DIPE sous son propre NIU et son propre numéro CNPS. À défaut, le
    // DIPE retombe sur le NIU et le numéro CNPS de l'entreprise ci-dessus — comportement actuel.
    societes: v.optional(v.array(v.object({
      societe: SOCIETE,
      raisonSociale: v.optional(v.string()),
      adresse: v.optional(v.string()),
      niu: v.optional(v.string()),
      numeroCnps: v.optional(v.string()),
      // Identité juridique des contrats de travail (lot R11). Chaque société a son propre
      // dirigeant et son propre numéro d'immatriculation : un contrat signé par SOFINA ne peut
      // pas porter le RC de SESAME. Vide = on reprend celui de l'entreprise.
      dirigeant: v.optional(v.string()),
      registreCommerce: v.optional(v.string()),
    }))),
  }),

  // Services d'affectation (colonne SERVICE du planning de congé). La COULEUR est un paramètre
  // demandé par la RH : « définir une couleur pour un service pour savoir qui dans quel service a
  // déjà un congé ». Dans la frise, l'encodage principal reste le regroupement des lignes ; la
  // couleur n'est qu'un repère secondaire (lib/planningAnnuel.PALETTE_SERVICES).
  services: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    nom: v.string(),
    couleur: v.string(),              // hex "#rrggbb"
    ordre: v.number(),
    actif: v.boolean(),
    /**
     * Chefs du service — **un ou deux**, référencés et non saisis au clavier.
     *
     * C'est le socle du circuit voulu par le propriétaire : l'employé rend son compte rendu à son
     * chef de service, qui en tient compte dans le sien, lequel remonte à la direction. Router
     * exige de connaître le chef comme une IDENTITÉ. `interventions.chefService` était une chaîne
     * de texte libre : on peut l'afficher, pas lui adresser quoi que ce soit. Le champ texte y
     * reste pour ne pas réécrire l'historique des demandes déjà déposées.
     */
    chefs: v.optional(v.array(v.id("users"))),
  }).index("by_nom", ["nom"])
    .index("by_entite_ordre", ["entiteId", "ordre"]),

  // Référentiel des FONCTIONS (lot R10). `employes.fonction` était un champ texte libre, d'où
  // les fonctions vides que la RH a signalées le 03/11/2026. La table lui permet de les créer
  // depuis la plateforme, et de les proposer à la saisie.
  //
  // Le champ texte de la fiche N'EST PAS remplacé par une référence : il reste libre et reçoit
  // le libellé choisi. C'est volontaire — une fonction renommée ou supprimée ne doit pas effacer
  // la fonction inscrite sur une fiche, ni sur un contrat déjà signé.
  fonctions: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    libelle: v.string(),
    // Catégorie et échelon par défaut, repris à la sélection : la grille salariale les lie.
    categorie: v.optional(v.string()),
    echelon: v.optional(v.string()),
    actif: v.boolean(),
  }).index("by_libelle", ["libelle"])
    .index("by_entite_libelle", ["entiteId", "libelle"]),

  // ---- Paie (Phase 1) ----
  employes: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    matricule: v.string(),
    nom: v.string(),
    fonction: v.optional(v.string()),
    adresse: v.optional(v.string()),
    cnps: v.optional(v.string()),
    niu: v.optional(v.string()),
    email: v.optional(v.string()),    // destinataire du courrier de paie
    whatsapp: v.optional(v.string()), // numéro WhatsApp (+237…) : courrier de paie par WhatsApp
    societe: SOCIETE,
    // Le SALAIRE DE BASE mensuel : c'est lui qui donne le salaire journalier (÷ joursBase) et
    // dont découle le « Salaire du mois ». Les primes (transport, assiduité, logement,
    // ancienneté…) s'y AJOUTENT dans le récapitulatif du mois : elles ne doivent jamais y être
    // incluses, sous peine d'être comptées deux fois.
    salaireBase: v.optional(v.number()),
    // Ancien nom du même montant (il n'a jamais été un brut, malgré son nom). Conservé le temps
    // de la migration `employes:migrerSalaireBase`, à supprimer ensuite. Lire via
    // `lib/paie.salaireDeBase(employe)`, jamais directement.
    salaireBrut: v.optional(v.number()),
    joursBase: v.optional(v.number()),// jours standard (déf. 30)
    contrat: v.optional(v.string()),  // CDI, CDD…
    /**
     * CDD déjà renouvelé une fois (N2). L'information que les dates ne portent PAS : un contrat
     * de 12 mois peut être un CDD de 6 mois renouvelé (régulier) ou un CDD de 12 mois d'un seul
     * trait (irrégulier). Sans ce drapeau, on ne peut qu'énoncer les deux lectures.
     */
    contratRenouvele: v.optional(v.boolean()),
    dateDebut: v.optional(v.string()),// embauche — base de l'acquisition des congés
    dateFin: v.optional(v.string()),
    congesInitial: v.optional(v.number()), // solde de congés reporté à l'entrée dans l'outil
    categorie: v.optional(v.string()),     // catégorie professionnelle (bulletin)
    echelon: v.optional(v.string()),       // échelon (bulletin)
    actif: v.boolean(),
    // --- Planning des congés (lot R1) ---
    serviceId: v.optional(v.id("services")),  // service d'affectation — colonne SERVICE du planning
    // Le sexe conditionne la majoration « mère de famille » de l'art. 90 ; il n'a pas d'autre usage.
    sexe: v.optional(v.union(v.literal("F"), v.literal("M"))),
    // Enfants à charge : seul l'âge au jour du départ en congé compte (art. 90).
    enfants: v.optional(v.array(v.object({
      prenom: v.optional(v.string()),
      dateNaissance: v.string(),            // "YYYY-MM-DD"
    }))),
    // --- Immatriculation (lot R7/R8, arbitrage du 04/11/2026 : c'est celle de l'EMPLOYÉ) ---
    // Un employé non immatriculé aux impôts reçoit un « Récapitulatif de paie » non
    // téléchargeable au lieu d'un « Bulletin de paie », et n'apparaît pas au DIPE.
    // Absent = non renseigné : l'écran le signale plutôt que de supposer.
    immatriculeImpots: v.optional(v.boolean()),
    // Date d'entrée à la CNPS, distincte de la date d'embauche — les deux diffèrent souvent et
    // l'attestation de présence effective réclame le matricule CNPS.
    dateEntreeCnps: v.optional(v.string()),
    /**
     * Matricule CNPS de l'employé — **distinct du numéro CNPS** (`cnps`, « 356-1045355-3 »).
     * Court (« 34 »), il sert à la RH pour la déclaration auprès de la CNPS. Ajouté le 23/11/2026
     * sur arbitrage du propriétaire : le fichier de l'effectif le portait, le modèle non.
     */
    matriculeCnps: v.optional(v.string()),   // "YYYY-MM-DD"
    // Méthode d'envoi du courrier de paie (lot R10). `auto` = comportement actuel, qui choisit
    // selon ce qui est renseigné ; `email` ou `whatsapp` forcent la voie. Absent = `auto`.
    methodeEnvoi: v.optional(v.union(v.literal("auto"), v.literal("email"), v.literal("whatsapp"))),
    // Groupe de risque CNPS accidents du travail : A 1,75 % / B 2,50 % / C 5 % (voir A-VERIFIER B5).
    groupeRisqueAt: v.optional(v.union(v.literal("A"), v.literal("B"), v.literal("C"))),
  })
    .index("by_matricule", ["matricule"])
    .index("by_societe", ["societe"])
    .index("by_service", ["serviceId"])
    .index("by_entite_matricule", ["entiteId", "matricule"])
    .index("by_entite_societe", ["entiteId", "societe"]),

  // Rattachement d'un employé à UNE société employeuse (lot R2 bis, décision du 20/10/2026).
  //
  // « SESAME déclare de son côté » : les trois sociétés sont des employeurs juridiquement
  // distincts, chacun avec son NIU et son numéro CNPS. Un employé peut relever de deux ou trois
  // d'entre elles — pluri-emploi régulier — et chaque société ne verse, ne déclare et ne cotise
  // que sur SA part. Un bulletin par société, un DIPE par déclarant, et donc un plafond CNPS et
  // des tranches d'IRPP PAR EMPLOYEUR, sans consolidation (conséquence assumée).
  //
  // Table dédiée et non tableau sur la fiche : les saisies mensuelles, les bulletins figés et les
  // lignes de primes sont indexés par couple (employé, société), ce qu'un élément de tableau sans
  // identité stable ne permet pas de désigner. Voir `lib/societes.ts` pour la lecture — qui
  // fonctionne AVANT comme APRÈS la migration `employes:migrerRattachements` : sans aucune ligne,
  // c'est `employes.societe` qui fait foi, exactement comme aujourd'hui.
  rattachements: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    employeId: v.id("employes"),
    societe: SOCIETE,
    // Données PROPRES À L'EMPLOYEUR : deux sociétés ne numérotent pas, ne classent pas et ne
    // paient pas de la même façon. Toutes optionnelles : la RH déclare l'appartenance d'abord et
    // chiffre ensuite (le repli est la fiche employé, `lib/societes.rattachementsEffectifs`).
    matriculeEmployeur: v.optional(v.string()),
    cnpsEmployeur: v.optional(v.string()),
    niuEmployeur: v.optional(v.string()),
    salaireBase: v.optional(v.number()),   // salaire de base versé par CETTE société (hors primes)
    joursBase: v.optional(v.number()),
    categorie: v.optional(v.string()),
    echelon: v.optional(v.string()),
    contrat: v.optional(v.string()),
    dateDebut: v.optional(v.string()),     // "YYYY-MM-DD" — entrée chez cet employeur
    dateFin: v.optional(v.string()),
    // Indicateur d'activité : c'est lui, et non les dates, qui décide si le couple produit un
    // bulletin — le moteur n'a jamais regardé `employes.dateDebut` pour cela.
    actif: v.boolean(),
    // Société PORTEUSE de la fiche (celle de `employes.societe`). Une seule par employé : elle sert
    // de clé de compatibilité pour les saisies et primes enregistrées avant ce lot, qui n'ont pas
    // de société et lui appartiennent.
    principal: v.optional(v.boolean()),
    creeLe: v.optional(v.string()),
  })
    .index("by_employe", ["employeId"])
    .index("by_societe", ["societe"])
    .index("by_employe_societe", ["employeId", "societe"])
    .index("by_entite_employe", ["entiteId", "employeId"]),

  // Barème officiel DATÉ (CNPS / CGI). Un bulletin référence la version applicable à sa période.
  baremes: defineTable({
    effectiveFrom: v.string(),        // "YYYY-MM-DD" — début d'applicabilité
    plafondCnps: v.number(),          // plafond mensuel CNPS (FCFA)
    tauxPvidSal: v.number(),          // % PVID salarié (ex. 4.2)
    tauxPvidPat: v.number(),          // % PVID patronal
    tauxPf: v.number(),               // % prestations familiales (patronal)
    tauxAtmp: v.number(),             // % accidents travail (patronal)
    tauxCfcSal: v.number(),           // % CFC salarié (ex. 1)
    tauxCfcPat: v.number(),           // % CFC patronal (ex. 1.5)
    tauxFne: v.number(),              // % FNE (patronal)
    abattementIrppPct: v.number(),    // abattement forfaitaire IRPP (ex. 30)
    tauxCac: v.number(),              // % CAC sur IRPP (ex. 10)
    irppBrackets: v.array(v.object({  // barème IRPP progressif (base MENSUELLE)
      jusqua: v.union(v.number(), v.null()), // plafond de tranche, null = au-delà
      taux: v.number(),               // % de la tranche
    })),
    abattementIrppAnnuel: v.optional(v.number()), // abattement annuel IRPP (déf. 500 000), appliqué ÷ 12
    tdlActif: v.optional(v.boolean()),  // appliquer la taxe de développement local (barème forfaitaire)
    ravActif: v.optional(v.boolean()),  // appliquer la redevance audiovisuelle (barème forfaitaire)
    // Tranches forfaitaires, editables depuis l'ecran Barème (lot R9). `jusqua` est le seuil
    // EXCLUSIF (« en deçà de »), `null` pour la tranche ouverte — même convention que
    // `irppBrackets`. Absentes, les tables par défaut de `lib/paie.ts` s'appliquent.
    tdlBareme: v.optional(v.array(v.object({ jusqua: v.union(v.number(), v.null()), montant: v.number() }))),
    ravBareme: v.optional(v.array(v.object({ jusqua: v.union(v.number(), v.null()), montant: v.number() }))),
    // --- Corrections du lot R2 (voir lib/paie.ts). ABSENTES = comportement d'avant la
    // correction : une version de barème déjà enregistrée reste donc rejouable à l'identique.
    transportTaxable: v.optional(v.boolean()),          // C1 : le transport entre dans le taxable
    atmpPlafonne: v.optional(v.boolean()),              // C3 : la loi ne plafonne PAS l'AT/MP
    cfcPatronalEtFneSurBrut: v.optional(v.boolean()),   // C4 : base = salaire brut
    seuilExoneration: v.optional(v.number()),           // C6 : 62 000, retenues SALARIALES seules
    // Règles des primes, demandées par la RH le 08/12/2026 (voir lib/paie.ts, `Bareme`).
    primesProratisees: v.optional(v.boolean()),         // primes de présence au prorata des jours
    primesReportees: v.optional(v.boolean()),           // primes reprises de la dernière saisie
    mutuelleSurSalaireBase: v.optional(v.boolean()),    // mutuelle sur le salaire de base (RH, 08/12/2026)
    // Allocation de congé (lot R4) — arbitrages du 05/11/2026, portés par le barème daté.
    allocationPlafondMois: v.optional(v.number()),                 // 16 mois → 24 j de principal
    allocationMoisAvantPremierConge: v.optional(v.number()),       // 24 mois avant le 1er congé
    allocationConventionFraction: v.optional(v.union(
      v.literal("jours_du_mois"), v.literal("trente"), v.literal("trente_virgule_44"),
    )),
    groupeRisqueAtmp: v.optional(v.union(v.literal("A"), v.literal("B"), v.literal("C"))), // C8
    source: v.string(),               // origine du barème
    controleLe: v.optional(v.string()),
    statut: v.union(v.literal("actif"), v.literal("brouillon")),
  }).index("by_effective", ["effectiveFrom"]),

  // Catalogue des rubriques de paie et leur APPARTENANCE AUX ASSIETTES (lot R2).
  // Daté comme le barème (décision E4 du 20/10/2026 : « ajout au niveau du barème ») : un
  // bulletin résout la version applicable à SA période, donc un mois clôturé n'est jamais
  // recalculé avec une définition d'assiette plus récente. Voir lib/rubriques.ts.
  rubriquesPaie: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    effectiveFrom: v.string(),        // "YYYY-MM-DD" — début d'applicabilité
    source: v.string(),
    rubriques: v.array(v.object({
      code: v.string(),
      libelle: v.string(),
      sens: v.union(v.literal("gain"), v.literal("retenue")),
      ordre: v.number(),
      dansBrut: v.boolean(),               // V  — salaire brut
      dansBrutIntermediaire: v.boolean(),  // W  — éléments entièrement taxables
      dansCotisable: v.boolean(),          // AA — assiette CNPS
      dansAllocConge: v.boolean(),         // assiette de l'allocation de congé (art. 73)
      proratisable: v.boolean(),
      avantageNature: v.optional(v.object({
        tauxForfait: v.number(),           // % du salaire brut intermédiaire (logement 15 %…)
        plafonnerAuForfait: v.boolean(),   // retenir min(forfait ; montant versé)
      })),
    })),
  }).index("by_effective", ["effectiveFrom"])
    .index("by_entite_effectiveFrom", ["entiteId", "effectiveFrom"]),

  // Éléments variables saisis par mois et par COUPLE (employé, société) depuis le lot R2 bis.
  saisiesMensuelles: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    employeId: v.id("employes"),
    // Société qui verse ces éléments. ABSENTE = ligne antérieure au lot R2 bis : elle appartient
    // à la société porteuse de la fiche (`lib/societes.pourSociete`). Jamais requise, pour que
    // les saisies déjà faites restent lisibles et modifiables.
    societe: v.optional(SOCIETE),
    periode: v.string(),              // "YYYY-MM"
    joursTravailles: v.number(),
    absencesJours: v.number(),
    sanctions: v.number(),            // FCFA
    primesVariables: v.number(),      // FCFA (hors primes fixes récurrentes)
    transport: v.number(),
    heuresSup: v.number(),
    anciennete: v.number(),               // ancienneté du groupe « primes fixes »
    ancienneteSeparee: v.optional(v.number()), // ancienneté de la colonne distincte (21/10/2026)
    mutuellePct: v.number(),          // % mutuelle
    dettesSoins: v.number(),
    acompte: v.number(),
    primeAssiduite: v.optional(v.number()),   // prime d'assiduité (FCFA)
    indemniteLogement: v.optional(v.number()),// indemnité de logement (FCFA)
    absences: v.optional(v.number()),         // retenue pour absences (FCFA) — colonne « ABSENCE » du récapitulatif
    // Primes du DIPE ajoutées au récapitulatif le 21/10/2026 (lib/rubriques.CHAMP_SAISIE_VERS_RUBRIQUE).
    primeSalissure: v.optional(v.number()),
    primePanier: v.optional(v.number()),
    primeLait: v.optional(v.number()),
    indemniteRepresentation: v.optional(v.number()),
    indemniteVehicule: v.optional(v.number()),
    primeCaisse: v.optional(v.number()),
    primeRendement: v.optional(v.number()),
    indemniteOutillage: v.optional(v.number()),
    gratification: v.optional(v.number()),
    // Créée par le planning (jours travaillés seuls) et jamais enregistrée par la RH : le report
    // des primes s'y applique encore (lib/reportPrimes, 11/12/2026). Effacé au premier enregistrement.
    issueDuPlanning: v.optional(v.boolean()),
  })
    .index("by_periode", ["periode"])
    .index("by_employe_periode", ["employeId", "periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Lignes libres de primes / charges datées (alimentent les totaux du mois).
  primesCharges: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    employeId: v.id("employes"),
    // Société qui verse la prime ou retient la charge. Absente = société porteuse de la fiche
    // (lignes antérieures au lot R2 bis) : une prime ne doit jamais changer de déclarant.
    societe: v.optional(SOCIETE),
    periode: v.string(),
    libelle: v.string(),
    montant: v.number(),
    type: v.union(v.literal("prime"), v.literal("charge")),
    date: v.string(),
  })
    .index("by_employe_periode", ["employeId", "periode"])
    .index("by_periode", ["periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Événements d'absence (planning). Les agrégats mensuels et le solde de congés en dérivent.
  absences: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    employeId: v.id("employes"),
    // Catalogue légal : voir lib/absencesLegales.ts. Les 4 premières valeurs sont les clés
    // HISTORIQUES et restent acceptées — aucune donnée existante n'est invalidée.
    type: v.union(
      v.literal("conge_paye"), v.literal("absence"), v.literal("maladie"), v.literal("autre"),
      v.literal("maternite"), v.literal("accident_travail"), v.literal("evenement_familial"),
      v.literal("chomage_technique"), v.literal("mise_a_pied"), v.literal("sans_solde"),
      v.literal("formation_syndicale"),
    ),
    // Pièce justificative fournie (certificat médical, acte d'état civil…).
    justificatifFourni: v.optional(v.boolean()),
    /** Événement familial précis, quand le type est `evenement_familial`. */
    evenementFamilial: v.optional(v.string()),
    /** Rang du mois d'absence, pour le barème dégressif du chômage technique. */
    rangMois: v.optional(v.number()),
    dateDebut: v.string(),            // "YYYY-MM-DD"
    dateFin: v.string(),              // inclus
    jours: v.number(),                // jours calendaires inclus
    paye: v.boolean(),                // rémunéré (n'entame pas les jours travaillés) ou non
    motif: v.optional(v.string()),
    // --- Planning annuel (lot R1) ---
    // Année de référence du droit : remplace les en-têtes « RAPPEL 2025 » / « PLANIFICATION 2026 »
    // écrits en dur dans le classeur, qu'il fallait reprendre à la main chaque 1er janvier.
    anneeReference: v.optional(v.number()),
    // Décompte en JOURS OUVRABLES (lib/congesOuvrables) et date de retour calculée.
    // `jours` reste le décompte calendaire dont dépend la paie aujourd'hui : les deux cohabitent
    // jusqu'à la bascule du lot R4.
    joursOuvrables: v.optional(v.number()),
    dateRetour: v.optional(v.string()),   // 1er jour de service après le congé
    // Colonne « observation » réclamée par la RH (lib/planningAnnuel.OBSERVATIONS).
    observation: v.optional(v.string()),
    commentaire: v.optional(v.string()),
    // Colonne REMPLACANT CONGES : un collègue, ou la mention libre « CONTINUITE ».
    remplacantId: v.optional(v.id("employes")),
    remplacantTexte: v.optional(v.string()),
    // Droit à congé : calculé (ancienneté + enfants) mais surchargeable à la main avec motif (E5).
    congeSuppCalcule: v.optional(v.number()),
    congeSuppManuel: v.optional(v.number()),
    congeSuppMotif: v.optional(v.string()),
  })
    .index("by_employe", ["employeId"])
    .index("by_debut", ["dateDebut"])
    .index("by_annee", ["anneeReference"])
    .index("by_entite_employe", ["entiteId", "employeId"]),

  // Bulletins GÉNÉRÉS (snapshot). Les mois ouverts sont calculés à la volée;
  // à la génération/clôture on fige le résultat ici.
  bulletins: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    employeId: v.id("employes"),
    periode: v.string(),
    baremeId: v.id("baremes"),
    societe: SOCIETE,
    brut: v.number(),
    totalRetenues: v.number(),
    net: v.number(),
    lignesGain: v.array(v.object({ code: v.string(), libelle: v.string(), base: v.number(), gain: v.number() })),
    cotisations: v.array(v.object({ code: v.string(), libelle: v.string(), base: v.number(), taux: v.number(), retenue: v.number(), chargePatronale: v.number() })),
    statut: v.union(v.literal("genere"), v.literal("envoye")),
    envoyeLe: v.optional(v.string()),
    genereLe: v.string(),
    pdfId: v.optional(v.id("_storage")), // PDF archivé (généré par paiePdf.archiverPdfs)
    details: v.optional(v.object({       // synthèse figée (format bulletin de référence)
      salaireJournalier: v.number(), salaireBase: v.number(), joursTravailles: v.number(),
      congesAcquis: v.number(), congesPris: v.number(), congesRestants: v.number(), indemniteConges: v.number(),
      // Portés par `computeBulletin` (lib/paie.ts) depuis les lots R2/R4/R10 : absents de ce
      // validateur, ils faisaient échouer TOUT `ctx.db.insert("bulletins", …)` à la clôture, puisque
      // Convex rejette un objet qui porte un champ hors du validateur (épic 1 — cause réelle).
      allocationLegale: v.optional(v.boolean()),
      periodesConges: v.optional(v.array(v.object({ debut: v.string(), fin: v.string(), jours: v.number() }))),
      ancienneteSeparee: v.optional(v.number()),
      assiettes: v.optional(v.object({
        brut: v.number(), brutIntermediaire: v.number(), avantagesEvalues: v.number(), avantagesRetenus: v.number(),
        taxable: v.number(), cotisable: v.number(), cotisablePlafonne: v.number(), cotisableAtmp: v.number(), allocConge: v.number(),
        detail: v.array(v.object({
          code: v.string(), libelle: v.string(), montant: v.number(),
          brut: v.boolean(), intermediaire: v.boolean(), cotisable: v.boolean(),
        })),
        // `calculerAssiettes` (lib/rubriques.ts) renvoie `Assiettes & { inconnues: string[] }` : les
        // codes de rubrique saisis mais absents du catalogue, remontés pour l'écran d'audit. Le type
        // `Assiettes` ne la promet pas (c'est un ajout de `calculerAssiettes`) : optionnelle ici pour
        // rester assignable depuis `DetailsBulletin.assiettes?: Assiettes` sans downcast.
        inconnues: v.optional(v.array(v.string())),
      })),
      exonereSalarial: v.optional(v.boolean()),
      primes: v.number(), heuresSup: v.number(), anciennete: v.number(),
      total1: v.number(), total2: v.number(), brutTaxable: v.number(), baseCnps: v.number(),
      mutuelle: v.number(), acompteImpotsCnps: v.number(), chargesSalariales: v.number(), chargesPatronales: v.number(),
      irpp: v.number(), cac: v.number(), tdl: v.number(), rav: v.number(), cnpsSalarie: v.number(),
    })),
  })
    .index("by_periode", ["periode"])
    .index("by_employe_periode", ["employeId", "periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Clôture d'un mois de paie (fige les bulletins).
  cloturesPaie: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    periode: v.string(),
    closedBy: v.id("users"),
    closedAt: v.string(),
    baremeId: v.id("baremes"),
  }).index("by_periode", ["periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Journal des envois de courrier de paie (e-mail). Un enregistrement par tentative.
  envois: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    employeId: v.id("employes"),
    // Société du bulletin envoyé (lot R2 bis) : un pluri-employé reçoit un courrier par société.
    // Absente = envoi antérieur, donc société porteuse de la fiche.
    societe: v.optional(SOCIETE),
    periode: v.string(),
    email: v.string(),                // adresse du canal : e-mail, ou numéro WhatsApp
    canal: v.optional(v.union(v.literal("email"), v.literal("whatsapp"))), // absent = e-mail (envois antérieurs)
    statut: v.union(v.literal("envoye"), v.literal("simule"), v.literal("echec")),
    mode: v.union(v.literal("reel"), v.literal("simulation")),
    envoyeLe: v.string(),
    messageId: v.optional(v.string()),
    erreur: v.optional(v.string()),
  })
    .index("by_periode", ["periode"])
    .index("by_employe_periode", ["employeId", "periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // ---- Exploitation financière (Phase 2) ----
  // Grand livre journalier : une ligne par date. mouvements[bloc][ligne] = montant ; soldes calculés (report J-1).
  journeesFinancieres: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    date: v.string(),                 // "YYYY-MM-DD"
    periode: v.string(),              // "YYYY-MM"
    mouvements: v.record(v.string(), v.record(v.string(), v.number())),
    pieces: v.optional(v.record(v.string(), v.id("_storage"))), // justificatifs par ligne "bloc.ligne"
    soldesOuverture: v.record(v.string(), v.number()),          // J-1 utilisés (ou J0 saisis)
    soldesOuvertureManuels: v.boolean(),                         // true = J0 saisis à la main
    soldes: v.record(v.string(), v.number()),                   // calculés : J-1 + entrées − retraits
    recetteTotale: v.number(),
    notes: v.optional(v.string()),
    cloture: v.boolean(),             // journée figée (mois clôturé)
    verrouParId: v.optional(v.id("users")),
    verrouAt: v.optional(v.string()),
    verrouNom: v.optional(v.string()),
  })
    .index("by_date", ["date"])
    .index("by_periode", ["periode"])
    .index("by_entite_date", ["entiteId", "date"]),

  cloturesFinancieres: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    periode: v.string(),
    closedBy: v.id("users"),
    closedAt: v.string(),
    journees: v.number(),
  }).index("by_periode", ["periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Verrou d'édition du grand livre, dans SA PROPRE table. Il vivait auparavant sur la journée
  // elle-même, si bien qu'ouvrir un tableau créait une journée vide dans le grand livre : une
  // simple consultation devenait indiscernable d'une journée réellement saisie à zéro.
  verrousFinanciers: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    date: v.string(),                 // "YYYY-MM-DD"
    parId: v.id("users"),
    parNom: v.string(),
    at: v.string(),                   // ISO, sert au calcul d'expiration
  }).index("by_date", ["date"])
    .index("by_entite_date", ["entiteId", "date"]),

  documents: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    fichierId: v.id("_storage"),
    nomFichier: v.string(),
    taille: v.number(),
    typeMime: v.string(),
    titre: v.string(),
    description: v.optional(v.string()),
    categorie: v.optional(v.string()),
    niveauVisible: v.number(),        // niveau min pour voir (1..7)
    niveauTelechargement: v.number(), // niveau min pour télécharger
    confidentiel: v.boolean(),        // DAF/DG uniquement
    codeAcces: v.optional(v.string()),
    modeMeta: v.union(v.literal("ia"), v.literal("heuristique"), v.literal("manuel")),
    uploadedBy: v.id("users"),
    deposeLe: v.string(),
    // Destinataires nominatifs (demande de M. GAMBOU, 28/09/2026) : si la liste est posée, le document
    // n'est visible et téléchargeable QUE par eux et le déposant, quel que soit leur niveau.
    destinataires: v.optional(v.array(v.id("users"))),
  })
    .index("by_categorie", ["categorie"])
    .index("by_depose", ["deposeLe"])
    .index("by_fichier", ["fichierId"])
    .index("by_entite_deposeLe", ["entiteId", "deposeLe"]),

  // Répertoire Fournisseurs (légers : nom, téléphone +237 obligatoire, ville)
  fournisseurs: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    nom: v.string(),
    telephone: v.string(),             // E.164 (+237...)
    ville: v.optional(v.string()),
    email: v.optional(v.string()),
    categories: v.optional(v.array(v.string())), // ["medicale", "fourniture", "reactifs_labo"]
    actif: v.boolean(),
    creePar: v.optional(v.id("users")),
    creeLe: v.string(),
  })
    .index("by_nom", ["nom"])
    .index("by_actif", ["actif"])
    .index("by_entite_nom", ["entiteId", "nom"]),

  // ---- Activité (Phase 3 & Refonte Approvisionnement) ----
  // Commandes médicales, fournitures ou réactifs labo.
  // Workflow en 4 jalons : preparation -> en_attente (validation DG) -> en_reception (litiges) -> cloturee
  commandes: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    reference: v.string(),            // "CMD-2026-001" (séquentiel par année)
    type: v.union(v.literal("medicale"), v.literal("fourniture"), v.literal("reactifs_labo")),
    fournisseurId: v.optional(v.id("fournisseurs")),
    libelle: v.optional(v.string()),
    date: v.string(),                 // "YYYY-MM-DD"
    demandeur: v.string(),
    service: v.optional(v.string()),
    serviceId: v.optional(v.id("services")),
    statut: v.union(
      v.literal("preparation"),
      v.literal("en_attente"),
      v.literal("validee"),
      v.literal("en_reception"),
      v.literal("en_litige"),
      v.literal("rejetee"),
      v.literal("livree"),
      v.literal("cloturee")
    ),
    lignes: v.array(
      v.object({
        produit: v.string(),
        dci: v.optional(v.string()),
        ancienneDate: v.optional(v.string()),
        ancienneQuantite: v.optional(v.number()),
        quantiteUtilisee: v.optional(v.number()),
        quantiteRestante: v.optional(v.number()),
        quantite: v.number(),
        prixUnitaire: v.number(),
      })
    ),
    litige: v.optional(
      v.object({
        type: v.union(
          v.literal("peremption"),
          v.literal("quantite_insuffisante"),
          v.literal("manquant"),
          v.literal("avarie"),
          v.literal("autre")
        ),
        description: v.string(),
        resolu: v.boolean(),
        dateSignalement: v.string(),
        dateResolution: v.optional(v.string()),
      })
    ),
    proformaRef: v.optional(v.string()),
    proformaDate: v.optional(v.string()),
    commentaires: v.array(v.object({ auteur: v.string(), texte: v.string(), date: v.string() })),
    creePar: v.id("users"),
    validePar: v.optional(v.id("users")),
    valideLe: v.optional(v.string()),
    livreLe: v.optional(v.string()),
  })
    .index("by_type", ["type"])
    .index("by_statut", ["statut"])
    .index("by_date", ["date"])
    .index("by_type_date", ["type", "date"])
    .index("by_reference", ["reference"])
    .index("by_fournisseur", ["fournisseurId"])
    .index("by_entite_date", ["entiteId", "date"]),

  // Interventions techniciens (maintenance / matériel). Workflow : ouverte → en_cours → cloturee | rejetee.
  interventions: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    reference: v.string(),            // "INT-2026-001"
    titre: v.string(),
    priorite: v.union(v.literal("basse"), v.literal("moyenne"), v.literal("haute")),
    lieu: v.optional(v.string()),
    service: v.optional(v.string()),
    serviceId: v.optional(v.id("services")),
    chefService: v.optional(v.string()),
    methode: v.optional(v.string()),  // email, téléphone, en personne…
    dateDemande: v.string(),
    demandeur: v.string(),
    statut: v.union(v.literal("ouverte"), v.literal("en_cours"), v.literal("cloturee"), v.literal("rejetee")),
    photos: v.array(v.id("_storage")),
    lignes: v.array(v.object({ produit: v.string(), quantite: v.number(), prixUnitaire: v.number() })),
    commentaireInitial: v.optional(v.string()),
    commentaires: v.array(v.object({ auteur: v.string(), texte: v.string(), date: v.string() })),
    creePar: v.id("users"),
    validePar: v.optional(v.id("users")),
    valideLe: v.optional(v.string()),
  })
    .index("by_statut", ["statut"])
    .index("by_date", ["dateDemande"])
    .index("by_reference", ["reference"])
    .index("by_entite_date", ["entiteId", "dateDemande"]),

  // Comptes rendus journaliers : un par membre et par jour ; fenêtre 16h–20h jours ouvrables (lib/fenetre.ts).
  comptesRendus: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    auteurId: v.id("users"),
    date: v.string(),                 // jour concerné "YYYY-MM-DD" (heure de Douala)
    contenu: v.string(),
    soumisA: v.string(),              // horodatage ISO de la (dernière) soumission
    horsFenetre: v.boolean(),
    points: v.number(),               // points de présence (1 dans la fenêtre, 0 sinon)
    statut: v.union(v.literal("brouillon"), v.literal("en_relecture"), v.literal("valide")),
    valideParId: v.optional(v.id("users")),
    commentaires: v.optional(
      v.array(
        v.object({
          auteur: v.string(),
          auteurId: v.optional(v.id("users")),
          texte: v.string(),
          date: v.string(),
        })
      )
    ),
    // Pièces jointes (09/12/2026) : photos, PDF, Word, Excel — 5 × 10 Mo au plus (lib/piecesJointes).
    piecesJointes: v.optional(v.array(v.object({
      fichierId: v.id("_storage"),
      nom: v.string(),
      taille: v.number(),
      typeMime: v.optional(v.string()),
      ajouteLe: v.string(),
    }))),
  })
    .index("by_date", ["date"])
    .index("by_auteur", ["auteurId"])
    .index("by_auteur_date", ["auteurId", "date"])
    .index("by_entite_date", ["entiteId", "date"])
    .index("by_entite_auteur_date", ["entiteId", "auteurId", "date"]),

  // Tableau de caisse mensuel (statistiques). Total espèces et chiffre d'affaires sont calculés (lib/stats.ts).
  statsCaisse: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    periode: v.string(),              // "YYYY-MM"
    dateDebut: v.string(),
    dateFin: v.string(),
    horaires: v.optional(v.string()),
    caissePP: v.number(), scanner: v.number(), quantiferon: v.number(), tenofovir: v.number(),
    greenEnergy: v.number(), esthetique: v.number(), therapieVie: v.number(), therapieSommeil: v.number(),
    assurance: v.number(), tepScan: v.number(), sortiesDuJour: v.number(),
  }).index("by_periode", ["periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // ---- Contrôle (Phase 4) ----
  // Retenue à la source sur les honoraires des médecins (lot R6).
  //
  // Distincte de `primesMedecins`, qui suit les RÉTROCESSIONS versées aux médecins : ici il s'agit
  // de l'impôt prélevé sur leurs honoraires. Même population, autre nature, autres chiffres.
  //
  // `base`, `taux` et `retenue` sont FIGÉS à l'enregistrement, et non recalculés à la lecture :
  // une déclaration déposée doit se relire à l'identique, même si la règle change ensuite. Même
  // principe que `actes.corpsRendu`.
  // Tickets : dysfonctionnements et besoins remontés par les membres (demande N5).
  //
  // DEUX PISTES INDÉPENDANTES, et non un statut unique : le Directeur juge la PERTINENCE
  // (`avis`), le développeur juge la RÉALISATION (`etat`). Un ticket peut être pertinent et pas
  // encore traité, ou traité sans arbitrage — un plantage n'attend pas un avis. Un statut unique
  // ferait perdre l'une des deux informations, et « fermé » ne dirait plus si c'est fait ou refusé.
  tickets: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    auteurId: v.id("users"),
    auteurNom: v.string(),
    titre: v.string(),
    description: v.string(),
    nature: v.union(v.literal("dysfonctionnement"), v.literal("besoin"), v.literal("question")),
    /** Écran concerné, quand l'auteur le précise : première information utile au développeur. */
    ecran: v.optional(v.string()),
    cree: v.string(),                 // ISO
    pieces: v.optional(v.array(v.object({
      fichierId: v.id("_storage"),
      nomFichier: v.string(),
      typeMime: v.string(),
      taille: v.number(),
    }))),

    // --- Piste Direction : la pertinence ---
    avis: v.union(v.literal("en_attente"), v.literal("pertinent"), v.literal("non_pertinent")),
    avisPar: v.optional(v.string()),
    avisLe: v.optional(v.string()),
    /** Obligatoire pour un refus : l'auteur doit savoir pourquoi. */
    avisMotif: v.optional(v.string()),

    // --- Piste développeur : la réalisation ---
    etat: v.union(v.literal("nouveau"), v.literal("en_cours"), v.literal("resolu"), v.literal("abandonne")),
    etatPar: v.optional(v.string()),
    etatLe: v.optional(v.string()),
    etatNote: v.optional(v.string()),
  })
    .index("by_auteur", ["auteurId"])
    .index("by_avis", ["avis"])
    .index("by_etat", ["etat"])
    .index("by_entite_auteurId", ["entiteId", "auteurId"])
    .index("by_entite_cree", ["entiteId", "cree"]),

  retenuesMedecins: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    periode: v.string(),              // "YYYY-MM"
    medecin: v.string(),
    tauxBase: v.number(),             // 5 ou 10, décidé par la RH — porté par la LIGNE
    caAssurance: v.number(),          // retenu en entier
    caEspeces: v.number(),            // retenu à 30 % (règle figée, M2)
    base: v.number(),
    taux: v.number(),                 // taux appliqué, centimes additionnels inclus (M1)
    retenue: v.number(),
    notes: v.optional(v.string()),
  })
    .index("by_periode", ["periode"])
    .index("by_medecin", ["medecin"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Honoraires des médecins (11/12/2026) — remplace le classeur « TABLEAUX MEDECINS » de la RH.
  // Hors paie : les médecins ne sont pas salariés. Voir `lib/honorairesMedecins.ts`.
  //
  // La FICHE porte tout ce qui ne change pas d'un mois sur l'autre : un seul taux, lu par le
  // calcul, le coupon, la répartition et l'attestation — le classeur en avait deux qui divergeaient.
  medecins: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    nom: v.string(),
    niu: v.optional(v.string()),              // immatriculation fiscale, pour l'attestation
    tauxBase: v.number(),                     // 0 (exonéré), 5 ou 10 — CAC de 10 % en sus
    motifTaux: v.optional(v.string()),        // pourquoi ce taux (exonération, décision RH…)
    reglement: v.union(v.literal("societe"), v.literal("momo")),
    payeur: v.optional(v.union(v.literal("SESAME"), v.literal("SOFINA"))),
    chequeCcei: v.boolean(),
    cleFacture: v.optional(v.string()),       // « AMBANI » dans « 11/AMBANI/2026 »
    telephone: v.optional(v.string()),        // WhatsApp, pour l'envoi du coupon
    email: v.optional(v.string()),
    categorie: v.optional(v.string()),        // médecin, commission, externe… (libellé libre)
    actif: v.boolean(),
    ordre: v.optional(v.number()),
  })
    .index("by_entite", ["entiteId"]),

  // Les montants d'un médecin pour un mois. `fige` = le calcul arrêté à la clôture, fiche comprise.
  honorairesMois: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    medecinId: v.id("medecins"),
    periode: v.string(),                      // "YYYY-MM"
    assurance: v.number(),
    especes: v.number(),
    scanner: v.number(),
    labo: v.number(),
    commission: v.number(),
    dette: v.number(),
    notes: v.optional(v.string()),
    fige: v.optional(v.any()),
    // Envois du coupon (WhatsApp, e-mail), le plus récent en dernier.
    envois: v.optional(v.array(v.object({
      canal: v.union(v.literal("whatsapp"), v.literal("email")),
      statut: v.union(v.literal("envoye"), v.literal("simule"), v.literal("echec")),
      mode: v.union(v.literal("reel"), v.literal("simulation")),
      le: v.number(),
      destinataire: v.optional(v.string()),
      erreur: v.optional(v.string()),
    }))),
  })
    .index("by_entite_periode", ["entiteId", "periode"])
    .index("by_medecin_periode", ["medecinId", "periode"]),

  cloturesHonoraires: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    periode: v.string(),
    clotureLe: v.number(),
    parNom: v.string(),
    totaux: v.any(),
  })
    .index("by_entite_periode", ["entiteId", "periode"]),

  primesMedecins: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    contexte: v.union(v.literal("stats"), v.literal("audit")),
    categorie: v.string(),
    periode: v.string(),
    designation: v.string(),
    dateDebut: v.optional(v.string()),
    dateFin: v.optional(v.string()),
    actes: v.optional(v.number()),
    montantUnitaire: v.optional(v.number()),
    montant: v.number(),
    notes: v.optional(v.string()),
  })
    .index("by_contexte_periode", ["contexte", "periode"])
    .index("by_contexte_periode_categorie", ["contexte", "periode", "categorie"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  rapportsAudit: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    categorie: v.string(),
    periode: v.string(),
    contenu: v.string(),
    auteurId: v.id("users"),
    majLe: v.optional(v.string()),
  }).index("by_categorie_periode", ["categorie", "periode"])
    .index("by_entite_periode", ["entiteId", "periode"]),

  // Jours fériés, par année. ADMINISTRABLE : les fêtes religieuses et les dates pascales sont
  // fixées chaque année par acte administratif — elles ne peuvent pas être codées en dur
  // (voir lib/joursFeriesCameroun.ts et docs/rh/CALIBRATION-PLANNING.md).
  joursFeries: defineTable({
    date: v.string(),                 // "YYYY-MM-DD"
    libelle: v.string(),
    chome: v.boolean(),               // false = férié travaillé dans l'entreprise, donc décompté
    annee: v.number(),               // redondant avec `date`, mais indexable
    origine: v.union(                 // d'où vient la date : sert à signaler ce qui reste à confirmer
      v.literal("fixe"),              // date fixe du calendrier camerounais
      v.literal("pascal"),            // calculée par le comput de Pâques
      v.literal("saisi"),             // saisie à la main (Aïd, report administratif)
      v.literal("decrete"),           // décrété en cours d'année (deuil national, report) — N1
    ),
    /**
     * Justification d'un férié décrété en cours d'année (demande N1). Obligatoire pour l'origine
     * `decrete` : un jour qui décale les congés de tout le monde doit dire d'où il vient.
     */
    motif: v.optional(v.string()),
  })
    .index("by_date", ["date"])
    .index("by_annee", ["annee"]),

  // Modèles d'actes RH (lot R11) — les 13 formulaires Word de la responsable RH, devenus des
  // DONNÉES pour qu'elle puisse corriger une formulation sans nous. Datés comme le barème.
  // Voir lib/actes.ts : le corps porte des jetons {{champ}} et chaque champ dit ce qui le remplit.
  modelesActes: defineTable({
    code: v.string(),
    libelle: v.string(),
    famille: v.union(v.literal("attestation"), v.literal("notification"), v.literal("stage"), v.literal("contrat")),
    corps: v.string(),
    champs: v.array(v.object({
      nom: v.string(),
      libelle: v.string(),
      type: v.union(v.literal("texte"), v.literal("date"), v.literal("nombre"), v.literal("montant"), v.literal("zone")),
      obligatoire: v.boolean(),
      // D'où vient la valeur proposée : fiche employé, bulletin de la période, paramètres,
      // date du jour, ou saisie libre.
      source: v.object({ de: v.string(), cle: v.optional(v.string()) }),
      aide: v.optional(v.string()),
    })),
    formatReference: v.optional(v.string()),
    ordre: v.number(),
    actif: v.boolean(),
  }).index("by_code", ["code"]),

  // Actes DÉLIVRÉS. Archivés systématiquement : un acte remis au salarié doit pouvoir être
  // retrouvé à l'identique, et c'est une pièce opposable à l'inspection du travail.
  actes: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    modeleCode: v.string(),
    employeId: v.optional(v.id("employes")),
    nomBeneficiaire: v.string(),      // figé : un acte ne change pas si la fiche change ensuite
    reference: v.optional(v.string()),
    periode: v.optional(v.string()),  // période du bulletin ayant servi au pré-remplissage
    valeurs: v.record(v.string(), v.string()),
    corpsRendu: v.string(),           // le texte EXACT délivré, figé
    genereLe: v.string(),
    genereParId: v.optional(v.id("users")),
    genereParNom: v.optional(v.string()),
    pdfId: v.optional(v.id("_storage")),
    annuleLe: v.optional(v.string()),
    annuleMotif: v.optional(v.string()),
  })
    .index("by_employe", ["employeId"])
    .index("by_modele", ["modeleCode"])
    .index("by_date", ["genereLe"])
    .index("by_entite_date", ["entiteId", "genereLe"]),

  // Journal d'activité : rôles/activations, clôtures, appels API, contrôles du barème (lib/journal.ts).
  journalActivite: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    date: v.string(),                 // ISO
    auteurId: v.optional(v.id("users")),
    auteurNom: v.optional(v.string()),
    action: v.string(),
    cible: v.optional(v.string()),
    detail: v.optional(v.string()),
    statut: v.optional(v.number()),   // code HTTP pour les appels API
    ip: v.optional(v.string()),
  })
    .index("by_date", ["date"])
    .index("by_action", ["action", "date"])
    .index("by_entite_date", ["entiteId", "date"])
    .index("by_entite_action_date", ["entiteId", "action", "date"]),

  // ---- Notifications (lot S1) ----
  // Une ligne PAR DESTINATAIRE, écrite à l'émission (fan-out à l'écriture — voir la spec S1).
  // La ligne est la trace de qui a été prévenu, et quand : elle ne se réécrit pas si le
  // directeur change la matrice des droits ensuite.
  notifications: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    destinataireId: v.id("users"),
    type: v.string(),                 // clé du catalogue (lib/notifications.TYPES)
    titre: v.string(),                // figé à l'émission
    corps: v.optional(v.string()),
    importance: v.union(v.literal("info"), v.literal("a_traiter"), v.literal("urgent")),
    lien: v.string(),                 // route applicative, ex. "/commandes?ref=CMD-2026-012"
    // L'objet concerné : permet de regrouper à l'écran (S2) et de ne pas relancer
    // deux fois la même chose (S5).
    objet: v.object({
      table: v.string(),
      id: v.string(),
      reference: v.optional(v.string()),
    }),
    acteurId: v.optional(v.id("users")),
    acteurNom: v.optional(v.string()),
    lu: v.boolean(),
    luLe: v.optional(v.string()),
    creeLe: v.string(),               // ISO
  })
    .index("by_destinataire_lu", ["destinataireId", "lu"])
    .index("by_destinataire_date", ["destinataireId", "creeLe"])
    .index("by_objet", ["objet.table", "objet.id"])
    .index("by_lu_date", ["lu", "creeLe"])
    .index("by_entite_destinataire_lu", ["entiteId", "destinataireId", "lu"])
    .index("by_entite_destinataire_creeLe", ["entiteId", "destinataireId", "creeLe"]),

  // ---- Journal unifié des envois de notifications (lot S3, réutilisé par S4) ----
  envoisNotifications: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    notificationId: v.optional(v.id("notifications")),
    destinataireId: v.id("users"),
    canal: v.union(v.literal("whatsapp"), v.literal("push")),
    adresse: v.string(),              // numéro +237…, ou jeton d'appareil
    cleIdempotence: v.string(),       // unique par notification métier
    modele: v.optional(v.string()),   // WhatsApp : nom du modèle Meta
    parametres: v.optional(v.array(v.string())),
    statut: v.union(
      v.literal("a_envoyer"),
      v.literal("accepte"),
      v.literal("envoye"),
      v.literal("delivre"),
      v.literal("lu"),
      v.literal("echec"),
      v.literal("simule"),
    ),
    messageId: v.optional(v.string()),
    codeEchec: v.optional(v.string()),
    erreur: v.optional(v.string()),
    essais: v.number(),
    creeLe: v.string(),
    majLe: v.string(),
  })
    .index("by_cle", ["cleIdempotence"])
    .index("by_notification", ["notificationId"])
    .index("by_message", ["messageId"])
    .index("by_statut_date", ["statut", "creeLe"])
    .index("by_entite_creeLe", ["entiteId", "creeLe"]),

  // ---- Appareils enregistrés pour le push Firebase (lot S4) ----
  appareils: defineTable({
    membreId: v.id("users"),
    jeton: v.string(),
    libelle: v.optional(v.string()),
    plateforme: v.optional(v.string()),
    installeEnPwa: v.optional(v.boolean()),
    creeLe: v.string(),
    vuLe: v.string(),
  })
    .index("by_membre", ["membreId"])
    .index("by_jeton", ["jeton"]),

  // ---- Rappels déjà émis — garde-fou d'idempotence (lot S5) ----
  rappelsEmis: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    cle: v.string(),
    destinataireId: v.optional(v.id("users")),
    emisLe: v.string(),
  })
    .index("by_cle", ["cle"])
    .index("by_date", ["emisLe"])
    .index("by_entite_cle", ["entiteId", "cle"]),

  // ---- Pense-bêtes personnels (lot S7) ----
  penseBetes: defineTable({
    entiteId: v.optional(v.id("entites")),   // société (personne morale) — voir la table `entites`
    membreId: v.id("users"),
    texte: v.string(),
    echeance: v.string(),             // ISO
    objet: v.optional(v.object({
      table: v.string(),
      id: v.string(),
      reference: v.optional(v.string()),
    })),
    lien: v.optional(v.string()),
    etat: v.union(v.literal("en_attente"), v.literal("declenche"), v.literal("annule")),
    creeLe: v.string(),
  })
    .index("by_membre_etat", ["membreId", "etat"])
    .index("by_echeance", ["etat", "echeance"])
    .index("by_entite_membre_etat", ["entiteId", "membreId", "etat"]),
});

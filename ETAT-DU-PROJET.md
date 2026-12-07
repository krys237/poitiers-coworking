# État du projet — POITIERS COWORKING

**Arrêté le lundi 7 décembre 2026.** Dernier commit sur `clean` : `604783a`. `dev` et `clean` sont au même
contenu, tout est poussé, arbre propre.

> ⚠️ **Ne jamais travailler depuis `main`** : sa configuration ne déploie pas le backend et son code garde un repli
> codé en dur vers un déploiement de *développement*. Le cycle est `dev` (recette) → `clean` (production), et lui
> seul. Détail dans `app/PASSATION-DEPLOIEMENT.md`, piège n° 12.

| | |
|---|---|
| **Production** | `poitiers-clean.vercel.app` ← branche `clean` ← Convex `focused-chipmunk-580` |
| **Recette** | `poitiers-coworking.vercel.app` ← branche `dev` ← Convex `coordinated-clam-865` |
| Tests | **41 suites**, toutes au vert et **toutes dans le CI** |

**La plateforme est en service.** Relevé en production le 07/12 : **93 fiches employés**, **82 membres**,
**51 journées** au grand livre (du 15/10 au 02/12), **2 appareils** enregistrés pour le push, **0 bulletin** et
**aucun mois clôturé**.

Ce document est **le point d'entrée pour reprendre le travail**. Il se lit avec `app/CLAUDE.md` (guide technique du
dépôt) et `app/DECISIONS.md` (journal des décisions du propriétaire, à compléter à chaque arbitrage).

---

## 1. Où en est le projet

**Achèvement estimé : 93 %.** La bascule en production a eu lieu — elle n'est plus un chantier mais un fait.
Ce qui reste est de la mise en conformité, de la recette, et deux chantiers ouverts nommés ci-dessous.

| Chantier | Avancement | Reste à faire |
|---|---|---|
| Socle & modèle de données | 90 % | Comparaison réelle du barème officiel, agrégats d'audit longue période |
| Paie automatisée | 95 % | Incohérences relevées par l'inventaire (§5) |
| Exploitation & activité | 95 % | Unifier les tuiles de 5 écrans, retirer `legacy.css` |
| Finances & grand livre | 95 % | Incohérences du report de soldes (§5) |
| Accès, rôles & sécurité | 95 % | **Masquage des actions selon les droits** (§4), politique de mot de passe |
| Documents imprimables | 90 % | Validation papier du bulletin par le directeur |
| Paramètres & réglages | 100 % | — |
| Recette & qualité | 70 % | Campagne à dérouler, mise en conformité des écrans, **les 4 validations RH jamais exercées** |
| Mise en production | **95 %** | Faite. Reste : domaine propre, sauvegardes + exercice de restauration |
| Notifications & rappels | **90 %** | Push livré et prouvé ; WhatsApp en attente de l'approbation Meta des 8 modèles |
| Multi-société | **85 %** | **Deux entités en production depuis le 07/12** — voir l'alerte du § 1 bis |
| Pilotage & documentation | 90 % | Rapports de novembre et décembre |

## 1 bis. 🔴 Deux entités en production — la fenêtre de risque est OUVERTE

Relevé le 07/12 : la production porte désormais **deux entités**, `poitiers` et `e-dr-tim`. Jusque-là il n'y en
avait qu'une, et c'est ce qui rendait le chantier multi-société sans danger : le sélecteur ne s'affichait pas et
personne ne pouvait être trompé.

**Ce n'est plus vrai.** Le champ `entiteId` est encore **optionnel** au schéma, délibérément : chaque requête filtre
quand une entité est fournie, et se comporte comme avant sinon. C'est ce qui a protégé l'existant pendant la
migration — mais c'est aussi ce qui **masque les écrans qu'on a oublié de câbler**. Le défaut a déjà été payé deux
fois : `planning.vueAnnuelle` était scopée côté serveur mais l'écran ne lui passait pas l'entité, et la frise a
continué d'afficher les services de POITIERS sous EDR-TIM. Le typecheck ne peut pas voir ce genre d'oubli.

**Constat du 07/12 sur `convex/documents.ts`** : `liste` et `deposer` sont scopées, mais **`obtenirUrl`,
`apercuUrl`, `supprimer` et `destinatairesPossibles` ne vérifient pas l'entité**. Les trois premières exigent un
identifiant de document, qu'on n'obtient normalement que par `liste` (scopée) — l'exposition est donc indirecte.
`destinatairesPossibles`, en revanche, peut révéler les membres d'une autre entité.

**À faire avant d'utiliser réellement la seconde entité** : une passe de vérification écran par écran, **avec de la
donnée dans les deux entités**. Un correctif serveur n'est prouvé que vu à l'écran. Puis rendre `entiteId`
obligatoire au schéma, ce qui transforme tout oubli en erreur de typage — c'est la dernière étape, et elle ne se
fait qu'une fois tous les écrans câblés.

---

## 1 ter. Ce qui a été livré depuis le 12/10

| Chantier | Quand | État |
|---|---|---|
| **RH, lots R0 → R11** | oct.–nov. | livré, en production. ⚠️ Les 4 validations de fond (chevauchement, double ancienneté, deux sociétés → deux bulletins, DIPE par société) **n'ont jamais tourné contre des données** |
| **Import de l'effectif** | 19–24/11 | 93 fiches en production. Repris trois fois, chaque reprise révélant un défaut de la précédente |
| **Notifications & rappels, S1 → S7** | nov. | livré. Cloche en direct, 6 rappels planifiés |
| **Multi-société** | 26–27/11 | livré. Table `entites`, périmètre, sélecteur. Voir l'alerte du § 1 bis |
| **Paie : SESAME et SOFINA sans retenues** | 27/11 | livré — ni cotisation ni impôt pour ces deux déclarants |
| **Récap financier** | 02/12 | frais de retrait (OM, MOMO, bancaires), **solde ADVENS**, brouillon de saisie, retrait de Les Lilas et E DR TIM |
| **Règle de clôture du grand livre** | 02/12 | corrigée — une journée clôturée n'est plus jamais réécrite (voir § 5) |
| **Push Firebase** | 02–07/12 | livré et **prouvé de bout en bout** en recette puis en production |
| **Hub WhatsApp** | 07/12 | clé posée en production, **8 modèles déposés**, en attente d'approbation Meta |
| **Couverture CI** | 02–07/12 | de 22 à **41 suites** — plus aucune suite hors du pipeline |

---

> ⚠️ **La date de mise en service du 10 octobre est dépassée.** Elle n'a pas été tenue : la séance à la Polyclinique
> (vérification des formules et des espaces administratifs) a ouvert une série de mises à jour qui passent avant la
> bascule. **Une nouvelle date est à arbitrer avec le propriétaire** — c'est la première question à lui poser.

---

## 2. Ce qui est fait

### Avant le 28/09
Voir `rapport-du-mois-de-septembre-2026.md` (le mois entier, semaine par semaine) et les rapports hebdomadaires.
En résumé : socle Convex + React, 22 écrans sur la charte « Ocean Breeze », moteur de paie aligné au franc près sur
le modèle du directeur, connexion réelle (e-mail ou téléphone), grand livre, documents, commandes, interventions,
comptes rendus, caisse, audit, API d'export.

### 28/09 — droits configurables et demandes de M. GAMBOU
- **Les droits ne suivent plus la hiérarchie des niveaux.** Le directeur choisit, module par module, qui **voit** et
  qui **fait**, dans Paramètres → Rôles & accès, plus des **exceptions par personne**. Le niveau ne donne que les
  droits *par défaut*. Contrôle côté serveur (`requireDroit`). Garde-fous : super admin garde tout, le DG garde
  Paramètres et Membres.
- **Les 8 demandes de M. GAMBOU sont livrées** : « Mes bulletins » pour l'employé · destinataires nominatifs d'un
  document · verrou d'1 h sur la caisse et les primes · PDF dans Bulletins du mois · courrier par WhatsApp ·
  connexion hors de la Polyclinique (déjà le cas) · auditeur sans les droits du directeur · usage sur téléphone.
- **E-mail réel en service** (Resend, domaine `edoctor-tim.com`, expéditeur `noreply@edoctor-tim.com`).
- **Cahier de recette n°3** et **adaptation au téléphone** (aucun écran ne déborde à 390 px).
- **Tableau de bord composé selon les droits** de chaque membre.

### 02/10 → 05/10 — préparation de la séance et pilotage
- **`mode-intervention-droits.pdf`** (11 pages) : méthode pour définir les droits avec chaque métier, définitions des
  modules, **une grille par rôle** pré-remplie depuis le code.
- **`rapport-du-mois-de-septembre-2026.md`**.
- **`design/bareme/inventaire-calculs.md`** : **110 règles de calcul** en 11 familles — formule, source de chaque
  paramètre, fichier qui la calcule, écrans qui l'affichent. Sections 13 et 14 : valeurs codées en dur à rendre
  réglables, et **24 incohérences** relevées.

### 09/10 — après la séance à la Polyclinique
- **« Caisse & primes médecins » scindé en deux écrans** : *Caisse du mois* (`/caisse`) et *Primes médecins*
  (`/primes-medecins`). Deux entrées de menu, deux modules de droits, chacun avec son droit « modifier après le
  délai ». `/statistiques` redirige vers la caisse.
- **Récapitulatif financier : prendre la main change l'écran.** La saisie devient une **matrice caisses × flux** en
  pleine largeur ; la consultation (encaissements du jour, carte Visa, graphique, notes) et les 8 soldes par canal
  s'effacent au profit de 4 chiffres utiles. Saisie dans la cellule : Tab suit la caisse, ↑ ↓ changent de caisse,
  Ctrl+S enregistre. Maquette des deux options retenues : `design/financier-saisie/propositions.html`.
- **Comptes rendus** : le droit « Faire » (superviser et valider) a été retiré au comptable par le propriétaire,
  directement dans la matrice.

---

## 3. Ce que le propriétaire doit fournir

Rien n'avance sans ces trois éléments. **À demander dès la reprise.**

| Attendu | Pourquoi | Où ça va |
|---|---|---|
| **Les autres mises à jour relevées à la clinique** sur les *interactions entre membres* | Le propriétaire en a annoncé plusieurs ; une seule a été traitée (la scission caisse / primes). Les suivantes n'ont pas encore été données | selon le sujet |
| **Résultats de la campagne de recette** (export CSV du cahier) et **droits arrêtés par rôle** avec le directeur | Le rapport de septembre les attend (`[À COMPLÉTER]`, section 3.7) ; les droits arbitrés doivent devenir les **défauts dans le code**, sinon la production repartira des anciens | `rbac.celluleParDefaut`, `rapport-du-mois-de-septembre-2026.md` |
| **Nouvelle date de mise en service** | Le 10/10 est dépassé | tout le planning |

Autres décisions en attente, moins bloquantes : validation papier du bulletin par le directeur · données réelles
(effectif, soldes J0) · choix sur l'écran Barème (§4) · arbitrage des incohérences de calcul (§5).

---

## 4. Ce qui reste à faire, par ordre de priorité

1. **Masquage des actions selon les droits** — *la règle du propriétaire* : retirer un droit à un rôle ou à une
   personne doit faire **disparaître** les actions qui en dépendent (boutons, liens, saisies). Le menu et l'accès aux
   écrans la respectent déjà, et le serveur refuse toute action non autorisée, mais **plusieurs écrans affichent
   encore des boutons** à qui n'a que « Voir » (Employés pour le comptable, Membres pour l'auditeur, Paramètres,
   Commandes, Financier, Caisse…). Les **18 scénarios marqués `conformite-droits`** du cahier de recette listent les
   cas et échoueront tant que ce n'est pas fait. Outils : `usePeut(module, "faire")`, `<SiDroit module=…>`.
2. **Suite des mises à jour « interactions entre membres »**, dès que le propriétaire les donne.
3. **Refonte de l'écran Barème** — proposition faite, **en attente de validation** : trois onglets (*Taux en
   vigueur* · *Règles de calcul*, le catalogue des 110 règles avec « utilisé dans » · *Par écran*), plus en option un
   **calcul pas à pas** d'un bulletin. Détail dans `design/bareme/inventaire-calculs.md`. À rendre réglables au
   minimum : les paliers **TDL** et **RAV**, aujourd'hui codés en dur et invisibles.
4. **Corriger les incohérences de calcul** arbitrées (§5).
5. **Campagne de recette** avec les huit comptes, puis correction.
6. **Mise en production** : domaine propre et HTTPS, déploiement Convex de production, sauvegardes + exercice de
   restauration, données réelles, guide utilisateur par rôle, procédure de secours, répétition.
7. **Finitions** : unifier les tuiles des cinq écrans refondus en parallèle, retirer `legacy.css`, politique de mot
   de passe (10 caractères), passe accessibilité.

### Chantier RH (lots R0 → R6)

Branche `rh`, poussée sur GitHub le 22/10/2026, puis fusionnée dans `dev` le même jour — le chantier
est en recette. **Aucun écran n'a encore tourné contre des données réelles** : ce qui est garanti,
c'est le typecheck, le build et la logique pure — **478 vérifications réparties sur 17 suites**, dont
346 pour les seuls lots RH. Depuis le 26/10, le CI GitLab lance **les 17 suites** et les deux
typecheck (front et `convex/`) ; il n'en lançait que 11 et ignorait toutes les suites RH.
Le registre détaillé des points ouverts vit dans `app/docs/rh/A-VERIFIER.md` ; les questions
formulées pour la RH et le comptable dans `app/docs/rh/QUESTIONS-A-TRANCHER.md`.

| Lot | Contenu | État | Bloqué par |
|---|---|---|---|
| **R0** | jours fériés + décompte des congés en jours ouvrables | ✅ livré | — |
| **R1** | planning : services, sexe/enfants, statuts, droit calculé, frise annuelle, chevauchements | ✅ livré | — |
| **R2** | table `rubriquesPaie` datée + les quatre assiettes + corrections C1 → C10 | ✅ livré | — |
| **R2 bis** | **multi-société : table `rattachements`, un bulletin par société, un DIPE par déclarant** | ✅ livré | — |
| **R3** | écran DIPE + export CSV + récapitulatif par destinataire + rapport d'écart typé | ✅ livré | — |
| **R4** | allocation de congé (1/16) + liaison planning → paie | ✅ livré | — *(arbitré le 05/11/2026)* |
| **R5** | absences élargies : maternité, AT/MP, chômage technique, permissions, sans solde, mise à pied, formation syndicale | ✅ livré | — |
| **R6** | retenue à la source sur les honoraires des médecins | ✅ livré | — *(arbitré le 05/11/2026)* |
| **R7** | droit à congé proratisé sur l'année, services gérables, impression du planning | ✅ livré | — |
| **R8** | bulletin ou récapitulatif selon l'immatriculation du salarié aux impôts | ✅ livré | — |
| **R9** | « Vue RH » du barème : le calcul expliqué en clair sur un exemple réel | ✅ livré | — |
| **R10** | fonctions, saisie assistée, méthode d'envoi, sociétés dès la création, période de congés, routage ligne à ligne | ✅ livré | — *(complété le 06/11/2026)* |
| **R11** | générateur d'actes RH : 13 modèles, identité juridique par société, impression directe | ✅ livré | — *(en-tête PDF abandonné le 06/11 : pro forma pré-imprimés)* |

**Pourquoi R4 a été sauté et R5 fait à sa place** : R4 dépend de deux inconnues numériques relevées
dans le DIPE d'août 2026 (le facteur 0,9984 et la détermination de N), que seule la RH peut
expliquer. R5 n'était bloqué par rien.

#### Changements de schéma à pousser — note pour l'agent de déploiement

> 📋 **Un dossier de passation complet existe : [`PASSATION-DEPLOIEMENT.md`](PASSATION-DEPLOIEMENT.md).**
> Il reprend ce qui suit, et y ajoute l'état du déploiement Convex, les deux changements de
> comportement à annoncer, les trois correctifs qui changent des montants, et les suites de tests
> qui échappent au CI. **À lire en premier.**

Tout est **additif et optionnel** : aucune donnée existante n'est invalidée, et chaque lecture
retombe sur l'ancien comportement quand le champ est absent. Un push peut donc se faire d'un bloc.

| Lot | Tables créées | Champs ajoutés (tous optionnels) |
|---|---|---|
| R0 | `joursFeries` | — |
| R1 | `services` | `employes` : serviceId, sexe, enfants[], groupeRisqueAt · `absences` : anneeReference, joursOuvrables, dateRetour, observation, commentaire, remplaçant, congeSupp* |
| R2 | `rubriquesPaie` | `baremes` : transportTaxable, atmpPlafonne, cfcPatronalEtFneSurBrut, seuilExoneration, groupeRisqueAtmp · `saisiesMensuelles` : 9 primes du DIPE + ancienneteSeparee |
| R2 bis | `rattachements` | `parametresEntreprise.societes` · `societe` devenue optionnelle sur saisiesMensuelles, primesCharges, envois |
| R5 | — | `absences` : 7 nouveaux types, justificatifFourni, evenementFamilial, rangMois |
| R7 | — | `employes` : **salaireBase**, immatriculeImpots, dateEntreeCnps |
| R9 | — | `baremes` : tdlBareme, ravBareme |
| R10 | `fonctions` | `employes` : methodeEnvoi |
| R11 | `modelesActes`, `actes` | `parametresEntreprise` : **dirigeant**, **registreCommerce** · `parametresEntreprise.societes[]` : **dirigeant**, **registreCommerce** |
| R4 | — | `baremes` : **allocationPlafondMois**, **allocationMoisAvantPremierConge**, **allocationConventionFraction** |
| R6 | `retenuesMedecins` | — |
| N1 | — | `joursFeries` : origine **decrete**, **motif** |
| N5 | `tickets` | — |
| N2 | — | `employes` : **contratRenouvele** · `parametresEntreprise.reglages` : les 3 seuils de rappel |

`dirigeant` et `registreCommerce` ne sont pas cosmétiques : les trois contrats de travail les
lisent au lieu de figer une identité. Les modèles Word de la RH portent **deux numéros de registre
du commerce contradictoires** pour la même société (voir A-VERIFIER **T1**) ; tant que le champ est
vide, les contrats impriment des pointillés plutôt qu'un numéro peut-être faux. Rien à migrer —
mais à renseigner dans *Paramètres → Entreprise & documents* avant le premier contrat délivré.

⚠️ **`parametresEntreprise.societes` était du schéma mort.** Le bloc existait depuis R2 bis et
`dipe.declarantPourSociete` le **lisait déjà**, mais aucune mutation ne l'écrivait et aucun écran ne
l'éditait : il restait vide, et chaque DIPE retombait donc sur l'identité de l'entreprise au lieu de
celle de la société déclarante. La mutation `parametres.enregistrerSocietes` et le bloc « Identité
par société » de l'écran Paramètres comblent ce trou. Conséquence à surveiller au déploiement : dès
que la RH renseignera une identité propre, **les en-têtes de DIPE changeront** — c'est le
comportement attendu, mais il ne l'était plus depuis R2 bis.

⚠️ **Quatre suites de tests échappent au CI.** `.gitlab-ci.yml` vit sur `dev` et sa liste s'arrête
aux suites qui existaient lors du passage à 17 : il ignore `test:vuerh`, `test:immat`, `test:actes`
et `test:identite`, soit **209 vérifications** non gardées. À ajouter au pipeline lors du report de
`rh` → `dev` ; je n'ai pas touché à `.gitlab-ci.yml`, qui n'est pas sur cette branche.

**Deux migrations à lancer APRÈS le push, dans cet ordre :**

1. `employes:migrerSalaireBase` — recopie `salaireBrut` → `salaireBase`. Les deux champs sont
   déclarés optionnels exprès : **inverser l'ordre fait rejeter par Convex les fiches déjà en
   base**. Le champ `salaireBrut` ne se retire du schéma qu'après.
2. `employes:migrerRattachements` — crée une ligne de rattachement par fiche. Sans elle,
   `employes.societe` continue de faire foi : rien ne casse, mais le multi-société reste inactif.

Puis les deux initialisations depuis les bandeaux du Planning annuel : le **calendrier des jours
fériés** de l'année et les **services**. Sans le calendrier, la pose d'un congé est refusée — et
c'est voulu, un décompte sans jours fériés serait faux.

**Préalables avant tout déploiement de `rh`** : reporter `clean` sur `rh` (sans quoi la branche
arrive sans `convex deploy` dans son build, avec le repli Convex codé en dur et sans l'`ErrorBoundary`) ;
pousser son backend sur un déploiement Convex ; puis initialiser le calendrier des jours fériés de
l'année et les services depuis les bandeaux de l'écran Planning annuel. **Cycle impératif :
`rh` → `dev` → validation en recette → `clean`.** Jamais directement sur `clean`.

**Le piège du renommage** `salaireBrut` → `salaireBase`, en trois temps et dans cet ordre :
pousser le schéma avec les deux champs optionnels, lancer `employes:migrerSalaireBase`, puis
seulement retirer l'ancien champ. L'ordre inverse fait rejeter les fiches existantes par Convex.
Ne concerne qu'une base peuplée.

### Backlog non planifié
Comparaison réelle du barème avec la source officielle · agrégats mensuels stockés pour l'audit au-delà de 24 mois ·
réinitialisation de mot de passe (« mot de passe oublié »).

**Performance — `comptesRendus.vueSuperviseur`** (relevé le 22/10/2026, à traiter avant la montée en effectif) :
la vue superviseur fait **une requête par membre actif** pour recalculer son score cumulé
(`by_auteur` + `.collect()` dans la boucle sur les membres), et collecte tout l'historique de chacun à chaque
affichage. L'écran reste fluide sur l'effectif actuel, mais le coût croît avec le produit
*nombre de membres × nombre de comptes rendus déposés*, sans borne. Deux pistes : stocker le score cumulé sur la
fiche du membre et l'incrémenter à l'écriture, ou ne calculer les scores que sur une fenêtre glissante (le mois en
cours) plutôt que depuis l'origine. Même remarque, moindre, pour `convex/commandes.ts` : `derniersAchats` et les
deux boucles d'antécédents font un `.collect()` non borné sur toutes les commandes d'un type à chaque chargement
et à chaque création.

---

## 5. Incohérences de calcul à arbitrer

Relevées par l'inventaire (`design/bareme/inventaire-calculs.md` §14, 24 points). Les plus importantes, parce
qu'elles touchent l'argent :

- **Une absence peut être retenue deux fois** : jours en moins via le planning **et** montant saisi à part.
- ~~**Le report des soldes du grand livre réécrit des journées de mois déjà clôturés.**~~ **CORRIGÉ le 02/12/2026** : la règle vit désormais dans `convex/lib/cloture.ts` — une journée clôturée n'est jamais réécrite, et la chaîne reprend depuis ses soldes stockés. `test:cloture` la verrouille.
- **La recette du jour peut compter la Carte Visa deux fois** — à confirmer avec la DAF.
- Le bulletin et le PDF affichent toujours **« / 30 jours »**, même pour un salarié sur une autre base.
- La tuile « Effectif payé » affiche toujours un **paiement le 5**, quel que soit le réglage.
- ~~**Les trois sociétés ont les mêmes cotisations**, alors que la légende dit « SESAME non déclarés CNPS ».~~ **TRANCHÉ ET APPLIQUÉ le 27/11/2026** : SESAME et SOFINA ne subissent plus aucune taxe ni cotisation (`lib/societes.DECLARANTS_SANS_RETENUES`).
- Les contrôles du barème (taux, tranches, date d'effet) ne sont faits que **dans le navigateur**.

---

## 6. Où se trouve quoi

| Sujet | Fichier |
|---|---|
| Guide technique du dépôt (stack, pièges, conventions) | `app/CLAUDE.md` |
| **Journal des décisions du propriétaire** (datées, avec l'endroit du code qui les applique) | `app/DECISIONS.md` |
| **Cahier de recette n°3** — 153 scénarios, par compte de test, export CSV des résultats | `cahier-de-recette.html` (sources : `design/recette/`, régénérer avec `node design/recette/build.mjs`) |
| **Inventaire des 110 règles de calcul** + incohérences | `design/bareme/inventaire-calculs.md` |
| Mode d'intervention (définir les droits avec chaque métier, grilles par rôle) | `mode-intervention-droits.pdf` (générateur `design/mode-intervention.mjs`) |
| Maquette des deux options de saisie du financier | `design/financier-saisie/propositions.html` |
| Rapports | `rapport-semaine-36.*`, `rapport-de-la-semaine-du-7.md`, `rapport-de-la-semaine-du-14.*`, `rapport-du-21.*`, `rapport-du-mois-de-septembre-2026.md` |
| Backlog Jira (10 epics, 101 tickets) | `jira-backlog-coworking.csv` + `-LISEZMOI.md` |
| Jeu d'impression pour la validation papier | `jeu-impression-directeur-2026-09.pdf` (générateur `design/jeu-impression.mjs`) |
| Accès de test pour les testeurs | `acces-test.pdf` |
| Charte visuelle et règles d'écran | `.agents/skills/poitiers-ui-ux-system/SKILL.md` |

**Générateurs** (dans `design/`) : `recette/build.mjs` (cahier de recette) · `mode-intervention.mjs` ·
`jeu-impression.mjs` · `rapport-pdf.py` (rapport md → PDF) · `rapport-21.pptx.cjs` (PowerPoint) · `jira-backlog.py` ·
`acces-test.html` + `print-file.mjs` · `verif-comptes.mjs` (les 8 comptes un par un) · `verif-droits.mjs` (menu et
accès par compte) · `etat-mobile.mjs` (les écrans à 390 px) · `shot.mjs` / `shot-role.mjs` / `print-png.mjs`.

---

## 7. À savoir avant de reprendre

- **Droits** : jamais de `requireLevel` sur une fonction métier — toujours `requireDroit(ctx, module, "voir"|"faire")`,
  et une entrée dans `rbac.MODULES` pour tout nouvel écran. Contrôles : `npm run test:droits`,
  `node design/verif-droits.mjs`.
- **Le mode développement est coupé** (`AUTH_DEV_BYPASS=false`). Conséquence : `npx convex run` sur une fonction
  métier échoue (« Non authentifié »). Pour une opération en console : mutation *interne*, ou bypass remis
  temporairement à `true`.
- **Comptes de test** : `<role>.test@poitiers.local`, mot de passe commun `Poitiers2026`. Les téléphones ne suivent
  **pas** l'ordre des rôles (voir la table des comptes dans `cahier-de-recette.html`). `employe.test` est relié à la
  fiche employé E001 ; le mot de passe du super administrateur reste inchangé tant qu'on est en mode test.
- **Déploiement dev** : `wonderful-shark-673`. Définies : `JWT_PRIVATE_KEY`, `JWKS`, `SITE_URL`, `FINANCIAL_API_KEY`,
  `RESEND_API_KEY`, `AUTH_EMAIL_FROM`, `ULTRAMSG_INSTANCE_ID`, `ULTRAMSG_TOKEN`. Manquantes : `BAREME_SOURCE_URL`,
  `ANTHROPIC_API_KEY`. ⚠️ **Une clé posée dans `app/.env.local` n'est PAS vue par les fonctions Convex** : il faut
  `npx convex env set`.
- **WhatsApp** : tout est prêt (UltraMsg, clés posées, interrupteur ouvert) mais **l'instance est en veille
  (« standby »)** : les envois restent simulés. Dès qu'elle est reliée au téléphone, faire un premier envoi réel vers
  le numéro du propriétaire (fiche E009).
- **Frontend en ligne** : <https://poitiers-coworking.vercel.app/connexion> (déploiement automatique sur `main`).
- **Serveur de développement** : `npm run dev -- --port 5199` depuis `app/` ; il tombe entre les sessions, le
  relancer avant toute capture Playwright.
- **Travail à deux agents** : ne commiter que ses propres fichiers (`app/CONSIGNES-MULTI-AGENTS.md`).

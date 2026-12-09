# Plateforme unifiée POITIERS COWORKING — guide du dépôt

> **CYCLE DES BRANCHES ET DÉPLOIEMENTS :**
> - **Branche `dev` (Recette) :** Branche de travail actif. Nous y codons et testons en local et sur **`https://poitiers-coworking.vercel.app/`** (où sont exécutés les tests du cahier de recettes).
> - **Branche `clean` (Production) :** Déployée sur **`https://poitiers-clean.vercel.app/`**. **Règle absolue :** on ne pousse sur `clean` que lorsqu'une fonctionnalité est entièrement propre, validée et à jour sur `dev`.
> 
> **Où en est le projet, et que reste-t-il ?** Lire `../ETAT-DU-PROJET.md` (**point arrêté au 07/12/2026** :
> avancement par chantier, ce qui a été livré depuis octobre, reste à faire par priorité) puis `DECISIONS.md`.
>
> 🔴 **Deux priorités, et la première est nouvelle :**
> 1. **La production porte DEUX entités depuis le 07/12** (`poitiers` et `e-dr-tim`). `entiteId` étant encore
>    optionnel au schéma, tout écran non câblé affiche en silence les données de l'autre société. Passe de
>    vérification à faire, écran par écran, avec de la donnée dans les deux — § 1 bis de `../ETAT-DU-PROJET.md`.
> 2. **Masquer les actions dont le membre n'a pas le droit « Faire »** (18 scénarios `conformite-droits`).

> ⚠️ **Le dépôt a plusieurs worktrees** (`git worktree list` fait foi) et des lots sont confiés à des
> sous-agents. Lire `CONSIGNES-MULTI-AGENTS.md` (partage des fichiers, branches, worktrees) **avant** toute
> modification, et donner à chaque exécutant la liste des fichiers qu'il ne doit pas ouvrir.

> 📦 **Un chantier confié à un exécutant qui n'a pas le dépôt** (agent cloud, échange par archive) :
> lire le skill `.agents/skills/lot-agent-externe/SKILL.md`. Il dit comment fabriquer un lot sans y
> glisser de données sensibles, ce que l'exécutant ne peut pas prouver, et les sept pièges
> d'intégration déjà payés — dont `git apply` qui rend un succès en n'appliquant rien.

> 🚀 **Avant de toucher à un déploiement : lire `PASSATION-DEPLOIEMENT.md` en entier.** Il décrit
> l'architecture réelle (projets Vercel et Convex, portée des trois clés de déploiement), le
> chantier en cours, onze pièges déjà payés et les incidents causés en production. Rien de tout
> cela n'est déductible du dépôt : ça vit dans les dashboards.

Plateforme de gestion administrative **+ moteur de paie automatisé** (contexte Cameroun, FCFA).
Reconstruction unifiée dérivée de deux plateformes analysées — voir `../COMPREHENSION-PROJET.md`
(compréhension métier complète) et l'esquisse d'architecture publiée (`../architecture-cible.html`).

## Stack
- **Frontend** : React + TypeScript + Vite, en PWA installable.
- **Backend + base** : **Convex** (réactif). Les requêtes sont des abonnements live → les calculs
  dérivés (bulletins, soldes financiers, totaux) se recomposent automatiquement à chaque écriture.
- **Auth** : **Convex Auth** (mot de passe + code à usage unique par e-mail). La table `users` est
  à la fois la table d'identité et le registre des rôles — voir « Phase 1 bis » plus bas.

## Principe directeur
Combiner la **profondeur d'automatisation de la paie** (barème officiel lu/daté, recalcul temps réel,
génération et envoi de masse) avec l'**étendue d'exploitation + le contrôle d'accès fin**
(grand livre financier journalier, audit confidentiel, RBAC 7 niveaux, API d'export sécurisée).

## Organisation
```
app/
  convex/            # backend Convex (schéma, requêtes, mutations, jobs planifiés)
    schema.ts        # LE modèle de données — source de vérité des entités
    rbac.ts          # rôles, niveaux, matrice de permissions, helpers d'autorisation
    lib/paie.ts      # moteur de paie PUR (brut → cotisations → net) — testable isolément
    bareme.ts        # barèmes datés (CNPS/CGI) + job de lecture officielle
    payroll.ts       # requêtes/mutations paie (s'appuient sur lib/paie.ts + bareme)
    employes.ts      # fiches employés + import Excel/CSV (upsert)
    auth.ts          # Convex Auth : fournisseurs + callbacks (création/rattachement des membres)
    auth.config.ts   # déclaration du fournisseur de jetons (le déploiement lui-même)
  src/               # frontend React (coquille + écrans)
```

## Concepts clés à respecter
1. **Droits VOIR / FAIRE par module, choisis par le directeur** (depuis le 28/09/2026) : `rbac.MODULES` liste les
   modules (Voir = consulter, Faire = saisir/valider/envoyer ; Faire ⇒ Voir). Le **niveau** du rôle ne donne plus que
   les droits *par défaut* (`celluleParDefaut`, = l'ancienne hiérarchie + décisions) ; le DG les change dans
   Paramètres → Rôles & accès (`parametresEntreprise.droitsRoles`, seuls les écarts au défaut sont stockés) et pose
   des exceptions par personne (`users.droitsPerso`). `droitsEffectifs(role, surcharges, exceptions)` calcule le
   résultat, avec garde-fous (super admin : tout ; DG : Paramètres et Membres). Côté serveur : `requireDroit(ctx,
   module, "voir"|"faire")` / `requireUnDesDroits` (plus de `requireLevel` sur une fonction métier) ; côté écran :
   `me.droits` (menu, `<Guard>`, `usePeut(module, action)`, `<SiDroit>`). Tests : `npm run test:droits`.
   Rôles : employé 1, chef d'équipe 2, comptable 3, RH 4, DAF (`da1`) 5, DG 7, **super administrateur 8**
   (technique : seeds, fiche API, état du déploiement). Le niveau 6 (ex-DA2) est **retiré**. L'`auditeur_externe`
   consulte tout sans agir, sauf Paramètres, Journal, Archives, documents et comptes rendus ; il saisit l'audit.
   Le niveau sert encore à `peutAttribuer` / `peutModifierMembre` (nul n'attribue un rôle au-dessus du sien) et au
   niveau de visibilité porté par chaque document.
2. **Barème daté (effective-dated)** : un bulletin référence la version du barème *applicable à sa période*.
   Ne jamais recalculer un mois clôturé avec un barème plus récent.
3. **Recalcul réactif** : les bulletins d'un mois ouvert sont dérivés (query) de `employes` + `saisiesMensuelles`
   + `baremes` + `primesCharges`. Un mois **clôturé** fige ses bulletins (snapshot), comme le verrou du grand livre.
4. **Accès par objet** : documents et lignes financières portent leur propre niveau de visibilité /
   téléchargement / drapeau confidentiel / code — au-delà du rôle.
5. **Multi-société** : chaque employé/membre a une `societe` (SESAME / SOFINA / SGC) qui segmente paie et exports.

## Démarrer
```bash
npm install
npx convex dev      # démarre le backend Convex (crée le déploiement au 1er lancement)
npm run dev         # démarre le front Vite
```
Connexion obligatoire (`AUTH_DEV_BYPASS` est **coupé** depuis le 21/09/2026) : un compte par rôle existe sur le
déploiement dev (`<role>.test@poitiers.local`, voir `DECISIONS.md`), le technique passe par `superadmin.test@…`.
Sur un déploiement vierge : `npx convex env set AUTH_DEV_BYPASS true` le temps de cliquer **« Initialiser les données
de démo »** (barème, entreprise, 8 employés) et de créer un vrai compte super administrateur, puis le remettre à `false`.
Écran de connexion `/connexion` (alias `/login`) : identifiant = e-mail **ou téléphone avec indicatif** + mot de passe.

> **Journal des décisions** : `DECISIONS.md` — toute consigne transverse du propriétaire y est consignée avec sa date
> et l'endroit du code qui l'applique. À lire avant de toucher aux règles métier ; à compléter à chaque décision.
> Consigne à connaître : **un numéro de téléphone porte toujours l'indicatif du pays** (`lib/telephone.ts`).

> **Piège Convex** : `auth.config.ts` est analysé statiquement au push et toute référence à une variable
> d'environnement **non définie** fait échouer le déploiement (→ aucune fonction, page blanche côté client).
> Créer les variables `npx convex env set …` AVANT de les référencer. Ne jamais mettre de fichier de test
> (avec `process.exit` ou effets de bord) dans `convex/` : tout ce dossier est bundlé comme fonctions.

## Feuille de route (voir l'esquisse d'architecture)
- **P0 Fondations** : auth, RBAC, membres, paramètres entreprise. *(en cours)*
- **P1 Paie automatisée** : employés+import, barème, saisie mensuelle, recalcul, bulletins de masse, envoi. *(cœur)*
- **P2** grand livre financier journalier + documents (IA + accès fin).
- **P3** commandes / interventions / comptes rendus / statistiques.
- **P4** audit confidentiel + API d'export sécurisée + observabilité.

## Courrier de paie & e-mail
- `convex/lib/calculBulletins.ts` : **calcul partagé** des bulletins d'une période (forme unifiée `BulletinPeriode`,
  mois ouvert = calcul réactif, mois clôturé = snapshots). Utilisé par `payroll.ts` et `courrier.ts`.
- `convex/courrier.ts` : `apercu` (lettre rendue + bulletin + dernier envoi par employé), `envoyer` (action) via
  l'API HTTP **Resend**, journal dans la table `envois`.
- **Mode simulation automatique** tant que `RESEND_API_KEY` n'est pas défini sur le déploiement : le journal est
  alimenté (statut `simule`) sans envoi réel. Activer l'envoi : `npx convex env set RESEND_API_KEY re_…` et un
  expéditeur sur un domaine vérifié (Paramètres → e-mail expéditeur). `process.env` dans une *fonction* est
  autorisé même si la variable est absente (contrairement à `auth.config.ts`).

> Devise : FCFA (entiers, pas de décimales). Toujours stocker les montants en **entiers FCFA**.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

## Planning des absences → paie
- `convex/lib/absences.ts` : logique PURE (jours calendaires, ventilation par mois, mois de service, acquisition et
  solde de congés). `convex/planning.ts` : `vueMensuelle`, `ajouterAbsence`, `supprimerAbsence`, `synchroniserPaie`.
- **Règles** : un événement est `paye` (congé payé, maladie justifiée) ou non (`absence`, `autre`). Seules les absences
  **non payées** entament `joursTravailles` (= `joursBase` − absences non payées) et remplissent `absencesJours`.
- **Acquisition** : `congesAcquisCumul = congesInitial + congesParMois × moisDeService` (taux par défaut 1,5 j/mois,
  réglable dans les paramètres ; mois de service depuis `dateDebut`, sinon depuis janvier de l'année de la période).
  `soldeConges = acquis − congés payés pris (cumul)`.
- **Alimentation de la paie** : chaque ajout/suppression d'absence recale la saisie mensuelle des mois touchés
  (`joursTravailles`, `absencesJours`), **sauf mois clôturés**. Les autres champs de saisie sont préservés.
  Bouton « Synchroniser la paie du mois » pour recaler tout l'effectif.

## Primes & charges → bulletins
- Table `primesCharges` (index `by_employe_periode`, `by_periode`) : lignes datées par employé/mois, `type` prime|charge.
- `lib/calculBulletins.ts` lit le registre du mois et le passe au moteur (`computeBulletin(..., extras)`) :
  chaque **prime** = ligne de gain nommée (code `PRIME`, soumise aux cotisations, incluse dans le brut) ;
  chaque **charge** = ligne de retenue nommée (code `RETENUE`, déduite du net). Sanctions / dettes de soins / acompte
  de la saisie sont aussi listés (codes `SANCTION`, `DETTE`, `42121`) : `totalRetenues` = somme des lignes listées.
- `convex/primes.ts` : `liste` (lignes + totaux + récap par employé), `ajouter`, `supprimer` — refusés sur mois clôturé.

## PDF, archives & finitions
- `convex/paiePdf.ts` (**"use node"**, pdf-lib) : `buildPdf` (lettre optionnelle en page 1 + bulletin A4),
  `envoyerCourrier` (e-mail HTML + **PDF en pièce jointe** via Resend, ou simulation — le PDF est généré dans les deux cas),
  `archiverPdfs` (stocke le PDF de chaque bulletin figé d'un mois clôturé dans `_storage`, idempotent → `bulletins.pdfId`).
  Les polices standard PDF n'encodent que Latin-1 : `clean()` remplace tirets longs, points de suspension et espaces fines
  (ne jamais passer `toLocaleString("fr-FR")` tel quel : espace insécable fine U+202F non encodable).
- `convex/archives.ts` : `liste` (mois clôturés + agrégats), `bulletinsDuMois` (snapshots + URL du PDF), `snapshotsPourPdf`.
- Règle Convex : un fichier `"use node"` ne contient que des actions ; les queries/mutations restent dans les fichiers V8
  et sont appelées via `ctx.runQuery/runMutation`. Annoter le type de retour des actions (types circulaires).
- Employés : `dateDebut` (embauche) et `congesInitial` éditables (formulaire, inline, import CSV `date_debut`) ;
  le seed complète la date des employés de démo qui n'en ont pas.

## Phase 2 — grand livre financier & documents
- `convex/lib/tresorerie.ts` (PUR) : `BLOCS` (**8 blocs**, clés stables `poitiers|carte_visa|edrtim_finance|medicaments|biodiagnostic|biodiagnostic_advens|med_esthetic|autres`),
  `SOLDES` (**9 au total, 7 principaux**), `calculerSoldes(ouverture, mouvements)` = **J-1 + entrées − retraits** par canal,
  `recetteTotale` = somme de toutes les ENTRÉES (retraits exclus). Test : `npm run test:tresorerie`.
  - **Le bloc `lilas` et le solde `edrtim` ont été RETIRÉS le 02/12/2026** : jamais une seule écriture en 48 journées.
    Ne pas confondre `edrtim` (retiré) et **`edrtim_finance`** (conservé, il porte de la donnée).
  - **Frais de retrait** depuis le 02/12 : `frais_om`, `frais_momo`, `frais_banque`, de sens **retrait** — donc ils
    diminuent le solde du canal **sans jamais entrer dans la recette du jour**. Saisis à la main, jamais calculés.
  - **Solde `advens`** : le bloc « Autres prestations » n'alimentait aucune tuile (76,9 M depuis le 15/10). Il absorbe
    l'apport `biodiagnostic_advens`. ⚠️ `partage` (« Invest ») en est **volontairement exclu** et n'alimente aucun
    solde : le DAF n'a pas encore désigné le sien.
  - **Clôture** : `convex/lib/cloture.ts` — une journée clôturée n'est **jamais** réécrite, et la chaîne reprend
    depuis ses soldes stockés. Test : `npm run test:cloture`.
  - ⚠️ **Après tout changement de `lib/tresorerie.ts`, lancer `financier.recalculerToutesLesJournees`** : le tableau
    de bord lit les soldes *stockés* et l'écran les *recalcule*. Sans rejeu, les deux écrans divergent (constat É4 de
    `docs/coherence/ECARTS-CHIFFRES-DERIVES.md`).
- `convex/financier.ts` : `journee(date)` (journée réelle ou virtuelle, ouverture = J0 saisis sinon soldes de la **dernière journée
  enregistrée avant la date**), `enregistrer` (recalcule en chaîne les journées suivantes), `prendreVerrou`/`libererVerrou`
  (verrou par membre, **expire après 15 min**), `cloturerMois` (journées immuables, table `cloturesFinancieres`), `historique` (14 j),
  justificatifs (`genererUploadUrl` + `attacherPiece`, clé `bloc.ligne` → `_storage`), `kpi`. Niveau 5+.
- `convex/documents.ts` : accès **par objet** via `canView`/`canDownload` (rbac) — `liste` ne renvoie jamais d'URL ;
  `obtenirUrl` (mutation) vérifie niveau de téléchargement **et** code d'accès. Confidentiel = DA1/DA2/DG (dépôt réservé niv. 5+).
- `convex/documentsIa.ts` (`"use node"`, SDK `@anthropic-ai/sdk`, modèle `claude-opus-5`) : `extraireMetadonnees` — IA si
  `ANTHROPIC_API_KEY` est définie (JSON titre/description/catégorie, gestion `stop_reason: "refusal"`), sinon **repli heuristique**
  (titre = nom de fichier, catégorie par mots-clés). Le formulaire affiche le mode utilisé.
- Démo : `npx convex run seed:phase2 '{}'` (action, idempotente) — 3 journées (J-2 avec soldes J0 saisis, J-1, J) et 3 documents
  (procédure niv. 1, contrat niv. 3 avec code `1234`, rapport confidentiel niv. 5).
- Piège : `v.record` pour les mouvements ; index `by_date` interrogé avec `q.lt/gt` + `order("desc")` pour trouver J-1 / recalculer.

## Phase 3 — Activité & suivi
- **Commandes** (`convex/commandes.ts`, `lib/commandes.ts`) : référence `CMD-AAAA-NNN` (séquence par année), lignes {produit, DCI, qté, PU},
  workflow `en_attente → validee | rejetee (niv. 5+, motif requis) → livree` (transitions refusées côté serveur), fil de commentaires,
  **comparaison automatique** avec la commande précédente du même type (clé = produit normalisé : ajoutés / retirés / modifiés / variation).
  CSV : `parseCsvLignes` / `exportCsvLignes` (client). Tests `test:commandes`.
- **Interventions** (`convex/interventions.ts`) : référence `INT-AAAA-NNN`, priorité, photos (`_storage`), lignes chiffrées,
  workflow `ouverte → en_cours (validation) | rejetee ; en_cours → cloturee | rejetee` — niveau 5+ pour toute transition.
- **Comptes rendus** (`convex/comptesRendus.ts`, `lib/fenetre.ts`) : un par membre et par jour (`by_auteur_date`), fenêtre lun–ven
  16h–20h **heure de Douala (UTC+1 fixe)** ; hors fenêtre accepté mais marqué, `points` = 1 dans la fenêtre / 0 sinon (score = cumul) ;
  un compte rendu validé n'est plus modifiable ; vue superviseur (niv. 2+) = taux de soumission sur les membres actifs.
  Côté écran (22/10/2026) le bouton d'en-tête reste un **dépôt** (« Nouveau compte rendu » + sélecteur de jour, remplacement
  annoncé si la date est déjà servie) et la correction d'un dépôt passe par l'action crayon de l'historique. Tests `test:fenetre`.
- **Caisse du mois** (`convex/caisse.ts`) et **Primes médecins** (`convex/primesMedecins.ts`) : **deux modules distincts** depuis le
  09/10/2026 (ils ne relèvent pas des mêmes personnes) ; logique de calcul partagée dans `lib/stats.ts`. Caisse : table `statsCaisse`,
  `totalEspeces` = 8 postes espèces, `chiffreAffaires` = espèces + assurance + TEP (les sorties ne sont pas des recettes). Primes :
  `primesMedecins` avec `contexte: "stats"`, `montant = actes × montantUnitaire` (6 catégories, index `by_contexte_periode_categorie`).
  Verrou de saisie commun : `lib/verrouSaisie.ts`, paramétré par le droit de déverrouillage du module. Graphes SVG sans librairie
  (`Barres.tsx`). Tests `test:stats`.
- Démo : `seed:phase3` (code dans `seedPhase3.ts`, ré-exporté) — 3 membres `demo:*`, 3 commandes, 3 interventions, 15 comptes rendus, 4 lignes de caisse, 6 primes.
- Pièges : un ré-export `export { x } from "./autre"` enregistre bien la fonction sous le module qui ré-exporte ; les pages importent la
  logique pure de `convex/lib/*` (pas de code serveur) ; `/tmp` n'existe pas sous Git Bash + Node Windows (utiliser des variables shell).

## Phase 4 — Contrôle & intégration
- **Audit** (`convex/audit.ts`, `lib/audit.ts`) : 14 catégories, lignes = `primesMedecins` avec `contexte: "audit"`, rapport par
  catégorie/mois (`rapportsAudit`), « Total salaires reçus » = `bulletinsPourPeriode` sur 6 mois (figés ou calculés), graphes.
  **Cloisonnement** : `lib/authz.requireAudit` — `auditeur_externe` ou `dg` uniquement (un niveau 6 est refusé) ; `rbac.canAccess`
  masque le module aux autres. Tests `test:audit`.
- **Membres** (`convex/users.ts`) : `liste` (origine dev / demo / pending / oidc), `modifier` (garde-fous : jamais le **dernier DG actif**
  désactivé ou rétrogradé ; rôle et cible bornés au niveau de l'auteur), changement de rôle en ligne dans l'écran, `creer` = pré-provisionnement `tokenIdentifier: "pending:<email>"` ; `lib/authz.getCurrentUser` **rattache**
  une identité OIDC à la ligne `pending:*` de même e-mail (patch dans une mutation, lecture seule en query).
- **Journal** (`journalActivite`, `lib/journal.ts` `journaliser`) : rôles/activations, clôtures paie & financière, appels API, barème.
  Écran `/journal` (niv. 7). Les HTTP actions écrivent via `internal.journal.ecrire`.
- **API** (`convex/http.ts` + `lib/apiSecurite.ts`) : `GET /api/financial?date&entity` — clé **re-validée en temps constant**
  (`FINANCIAL_API_KEY`), 503 si non configurée, 401/400/404, en-têtes `no-store`/`nosniff`, journalisation avec statut + IP.
  Proxy autonome `api-proxy/` (`server.mjs`, `lib.mjs`, ESM sans dépendance) : allowlist IP, clé, rate-limit glissant 60 s, logs JSON.
  Tests `test:api`, `test:proxy`. Écran `/api-readme` (niv. **8**) — la clé n'est jamais affichée.
- **Barème** (`/bareme`, niv. 4 ; nouvelle version = niv. 7) : versions datées, `verifierMaintenant` planifie
  `controlerBaremeOfficiel` (lit `BAREME_SOURCE_URL` si définie, sinon journalise « source non configurée », met à jour `controleLe`).
  `convex/crons.ts` : contrôle quotidien 06:00 UTC, purge hebdomadaire des verrous financiers (`financier.purgerVerrousExpires`).
- Démo : `seed:phase4` — membre `demo:auditeur` (auditeur externe), lignes d'audit sur 4 catégories × 2 mois, 2 rapports.
- Pièges : dans un remplacement `perl`, `${x}` d'un template literal est interprété comme variable perl (échapper `\$`) ;
  `httpAction` n'a pas de `ctx.db` → passer par `internal.*` ; `crons.ts` doit exporter par défaut `cronJobs()`.
- **Porte de secours** : `npx convex run users:restaurerRole '{"tokenIdentifier":"dev:dg","role":"super_admin"}'` (mutation interne, CLI admin)
  si plus aucun DG actif ne peut agir — un membre rétrogradé ne peut pas se re-promouvoir (`users:modifier` exige le niveau 7).
- Tests Node (`--experimental-strip-types`) : les libs pures importées par les tests doivent importer leurs dépendances avec
  l'extension `.ts` et `import type` pour les types (`convex/tsconfig.json` a `allowImportingTsExtensions`) ; pas de hook de
  résolution (`module.register` plante à la sortie sous Windows).

## Réglages de fonctionnement (Paramètres)
- `convex/lib/reglages.ts` (PUR) : `Reglages`, `REGLAGES_DEFAUT` (= les anciennes constantes), `reglagesDe()`, `validerReglages()`.
  Stockés dans `parametresEntreprise.reglages` (tous optionnels) ; `parametres.lireReglages(ctx)` côté serveur,
  `internal.parametres.reglagesInternes` depuis les actions `"use node"`.
- Câblés : fenêtre des comptes rendus (`lib/fenetre.ts` prend un `Fenetre`), durée du verrou financier, **envoi réel**
  du courrier (= clé `RESEND_API_KEY` **et** interrupteur `envoiReelActive`, sinon simulation), IA documents, PDF à la
  clôture (`payroll.genererEtCloturer` planifie `internal.paiePdf.archiverPdfsPlanifie`), jours de base d'un nouvel
  employé, plafond de saisie mensuelle. Chaque enregistrement est journalisé (`parametres_modification`).
- Écran `/parametres` (niv. 7) : onglets Entreprise & documents / Paie & congés / Courrier & e-mail / Fonctionnement /
  Rôles & accès (matrice dérivée de `rbac.DROITS`) / **Déploiement** (niv. 8 : `parametres.etatDeploiement` dit quelles
  variables d'environnement sont définies, jamais leur valeur). Un seul « Enregistrer » pour toute la page.

## Phase 1 bis — Authentification (Convex Auth)
- `convex/auth.ts` : `convexAuth({ providers: [Password, ResendOTP], callbacks })`. **Deux fournisseurs** :
  mot de passe (10 caractères minimum, lettres + chiffres) et code à usage unique par e-mail.
- `convex/authResendOtp.ts` : code à 6 chiffres tiré de `crypto.getRandomValues` (rejet du biais modulo),
  valable 10 min, envoyé via l'API HTTP **Resend** (même clé `RESEND_API_KEY` que le courrier de paie).
  Sans clé : refus net en production, code écrit dans les logs Convex si `AUTH_DEV_BYPASS=true`.
- **La table `users` EST la table d'identité de Convex Auth** (`schema.ts` : `...authTables` puis
  redéfinition de `users`). Conséquence : l'`_id` de session est directement l'`_id` du membre, donc
  `getCurrentUser` se réduit à `ctx.db.get(await getAuthUserId(ctx))`. Les index **`email`** et **`phone`**
  portent des noms imposés par Convex Auth (`server/implementation/users.js`) — ne pas les renommer.
- **Une inscription ne donne aucun droit.** `callbacks.createOrUpdateUser` est l'unique porte d'entrée :
  e-mail pré-provisionné par le DG (`users.creer`, jeton `pending:<email>`) → le compte reprend son rôle et
  le jeton disparaît ; sinon → membre `role: "employe"`, `isActive: false`, **`enAttente: true`**.
- `enAttente` distingue « jamais autorisé » de « désactivé » : le premier **obtient une session** (pour
  afficher un écran d'attente au lieu d'une erreur opaque) mais `requireLevel` le refuse partout ;
  le second est bloqué dès `callbacks.beforeSessionCreation`. `users.modifier` lève le drapeau à l'activation.
- `users.me` expose `enAttente` et `modeDev` (bypass de développement actif) pour l'interface.
- Connexions journalisées (`connexion`, `connexion_attente`, `membre_rattachement`, `membre_autorisation`).
- **Connexion par téléphone** : le compte Convex Auth est indexé par e-mail ; `users.emailPourIdentifiant` (requête
  publique) traduit un numéro exact (`+237…`, `lib/telephone.ts`) en e-mail avant `signIn("password")`. `users.phone`
  est unique, normalisé, saisi dans Membres. Pas d'inscription ni de code OTP sur l'écran de connexion.
- **Variables à créer sur le déploiement AVANT le push** (sinon application silencieusement déconnectée) :
  `JWT_PRIVATE_KEY`, `JWKS` (générées avec `jose`, cf. `.agents/skills/convex-auth`), `SITE_URL`.
  Ne PAS lancer l'assistant interactif `npx @convex-dev/auth` : il bloque en environnement non interactif.
- `http.ts` appelle `auth.addHttpRoutes(http)` — sans cela, aucun jeton n'est vérifié.

## Déploiement du frontend (Vercel)
Convex n'héberge que le backend ; le frontend React se déploie sur Vercel (`vercel.json` à la racine de `app/`).
- Projet Vercel : **Root Directory = `app`**, framework Vite, sortie `dist` (préréglés par `vercel.json`).
- **Le build déploie aussi le backend** : `vercel.json` utilise `npx convex deploy --cmd 'npm run build'`. Sans cela,
  seul le frontend partait et les nouvelles fonctions Convex n'atteignaient jamais le déploiement visé (constaté le
  20/10/2026 : la prod servait un frontend à jour sur un backend d'avant-veille).
- **`CONVEX_DEPLOY_KEY` est obligatoire**, et **défini par environnement Vercel** : clé de *production* sur le scope
  Production, clé de *preview* sur le scope Preview. Une clé de production laissée sur « All Environments » ferait
  pousser le backend de prod à chaque déploiement de preview.
- **`VITE_CONVEX_URL` n'est plus à saisir à la main** : `convex deploy --cmd` l'injecte dans le build, donc le
  frontend parle toujours au backend qu'il vient de déployer. Il n'y a **plus aucun repli codé en dur** dans
  `src/main.tsx` : variable absente → écran « Erreur de configuration Convex », pas de bascule silencieuse vers une
  autre base (c'est ainsi que la recette a tourné sur le déploiement de dev sans que rien ne le signale).
- Prérequis sur **chaque** déploiement Convex visé (sinon application silencieusement déconnectée) :
  `JWT_PRIVATE_KEY`, `JWKS`, `SITE_URL` — à créer **avant** le premier `convex deploy`.
- Les liens profonds (`/paie/saisie`…) sont réécrits vers `index.html` (SPA) ; `sw.js` n'est pas mis en cache.
- ⚠ Tant que `AUTH_DEV_BYPASS=true` est actif sur le déploiement Convex ciblé, **toute personne ayant le lien est DG** :
  réserver le lien à la présentation, ou brancher l'OIDC avant une diffusion large.

## Format de paie de référence (consignes du directeur, 10/09/2026)
Source : application « PAIE POITIERS COWORKING » du directeur (`Downloads/nouvelle doc/paie-poitiers-coworking`, TanStack Start) ;
son `src/lib/payroll.ts` et `src/components/bulletin-a4.tsx` font foi. Alignement réalisé dans `lib/paie.ts`, `lib/calculBulletins.ts`,
`BulletinCard.tsx`, `paiePdf.ts`, `SaisieMensuelle.tsx` (Récapitulatif salaires), `ListeSalaires.tsx`, `Bulletins.tsx`.
- **Formules** : journalier = brut ÷ 30 ; salaire de base = journalier × jours travaillés ; **indemnité de congés** = journalier × congés pris
  (les congés payés sortent des jours travaillés dans `lib/absences.ts`) ; Total 1 = base + primes (fixes, transport, assiduité, logement,
  registre) + indemnité + heures sup + ancienneté ; **transport exonéré** (base taxable = Total 1 − transport) ; CNPS plafonnée (750 000) ;
  **IRPP annuel** : (base taxable × 0,7 − CNPS − abattement annuel 500 000 ÷ 12) × 12 sur les tranches 2 M / 3 M / 5 M (10/15/25/35 %) ÷ 12 ;
  CAC 10 % de l'IRPP ; **TDL** barème sur le salaire de base, **RAV** barème sur la base taxable (interrupteurs `tdlActif`/`ravActif` du barème) ;
  charges salariales = CNPS + IRPP + CAC + TDL + RAV + CFC ; « Acompte / dette / impôts & CNPS » = acompte + charges salariales ;
  Total 2 = Total 1 − (charges salariales + sanctions + absences (FCFA) + dettes de soins + acompte + mutuelle + charges du registre) ; net = max(0, Total 2).
- **Mutuelle masquée sur le bulletin** (RH, 09/12/2026) : retenue et comptée dans le total des retenues, mais absente des lignes
  affichées (PDF, e-mail, écran) — `lib/paie.ligneVisibleSurBulletin`. Le net ne se retrouve donc plus en additionnant les lignes.
- **Règles datées du 08/12/2026** (barème du 01/12/2026, mois antérieurs inchangés) : **mutuelle = % × salaire de base du mois**
  (et non plus × Total 1, arbitrage RH option B) ; primes de présence **au prorata** des jours travaillés ; primes **reportées** du dernier
  mois saisi. Voir `Bareme.mutuelleSurSalaireBase`, `primesProratisees`, `primesReportees` dans `lib/paie.ts`.
- **Bulletin** : liste FIXE de lignes codées toujours présentes (66111, 66112, 66116, 6613, 66121, 66122, 6631, 66125 ; 43131, 66411, 66412, 66413,
  44721, 44722, 44723, 44724, 64131, 64132, 44725, sanctions, absences, dettes, acompte, mutuelle) + lignes libres PRIME/RETENUE ; en-tête
  « Période du … au … / Paiement le 05 du mois suivant par banque » (`lib/periode.ts`, `parametres.jourPaiement`) ; bloc employeur (NIU, N° CNPS),
  matricule/catégorie/échelon, jours & congés, synthèse, « Payé par : SALAIRE <société> », visa RH (`parametres.responsableRH`),
  « BULLETIN VALIDÉ le … » quand le mois est clôturé, sinon « NON VALIDÉ – document provisoire ». PDF nommé « Entreprise - Nom - période ».
- **Écrans** : Récapitulatif salaires (colonnes de la liste papier + légende Total 1/Total 2/SESAME-SOFINA-SGC), Liste des salaires
  (`/paie/liste`, net dans la colonne de la société), Bulletins du mois (page récapitulative avant les bulletins, filtre `?employe=matricule`).
- Snapshot `bulletins.details` figé à la clôture (format bulletin) ; `saisiesMensuelles` : + `primeAssiduite`, `indemniteLogement`, `absences` (FCFA).

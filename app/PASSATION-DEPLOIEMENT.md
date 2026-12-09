# Passation — agent DÉPLOIEMENT

> Rédigé le 09/11/2026 par l'agent déploiement sortant, **révisé le 10/11/2026** par son
> successeur après exécution du chantier du § 4. Ce document doit suffire : il décrit
> l'architecture réelle (celle des dashboards, invisible dans le dépôt), le chantier mené, les
> pièges déjà payés et ce qui reste ouvert. Lire **en entier** avant de toucher à un déploiement.
>
> Compléments : `CLAUDE.md` § « Déploiement du frontend (Vercel) », `DECISIONS.md`,
> `../ETAT-DU-PROJET.md`, `CONSIGNES-MULTI-AGENTS.md`.

---

## 1. L'état en une page

| | |
|---|---|
| **Production** | `poitiers-clean.vercel.app` ← projet Vercel `poitiers-coworking` ← branche `clean` ← Convex `focused-chipmunk-580` |
| **Recette** | `poitiers-coworking.vercel.app` ← projet Vercel **`poitiers-recette`** ← branche `dev` ← Convex **`coordinated-clam-865`** — déploiement de **production**, donc durable |
| **Chantier RH** | fusionné dans `dev` puis dans `clean`. Les quatre validations de fond (§ 5) restent **non déroulées** |
| **Chantier NOTIFICATIONS** | branches `notif` et `notif-s1s7`, 7 lots + correctifs, **fusionné dans `dev` le 23/11 puis dans `clean`** |
| `clean` | `399a4b3` — 23/11. Porte TOUT, notifications comprises |
| `dev` | `2ff0e5c` — 23/11 |
| `rh` | `cf5b265` — entièrement contenue dans `dev` |
| `notif-s1s7` | `2eb6353` — entièrement contenue dans `dev` |

⚠️ **Dépendance à installer avant tout typecheck/build** : le chantier notifications déclare
`firebase`. Les worktrees partagent un `node_modules` par **jonction** ; `npm install` doit être
lancé depuis le worktree dont le `package.json` la déclare, sinon le typecheck échoue sur
`Cannot find module 'firebase/app'` — un symptôme d'environnement, pas de code.

Les branches mortes ont été retirées le 10/11 : `role` (contenue dans `clean`, `dev` et `rh`) et
`features`, qui portait **un commit absent partout ailleurs** — archivé sous l'étiquette
`archive/features`, poussée, plutôt que perdu.

**Ce que contient réellement la production** (relevé le 10/11 sur `focused-chipmunk-580`,
cible confirmée par `SITE_URL = poitiers-clean.vercel.app`) :

| Table | Lignes |
|---|---|
| `journeesFinancieres` | **25** — le grand livre est réel, toute écriture y est une opération comptable |
| `users` / `commandes` / `documents` / `journalActivite` | 53 / 22 / 20 / 257 |
| **`employes`** / **`bulletins`** / `saisiesMensuelles` / `rattachements` | **88** / **0** / 0 / 1 — *relevé le 24/11, l'effectif a été importé ce jour-là* |

> ⚠️ **Mis à jour le 24/11/2026 : ce paragraphe disait « 0 employé », et c'est désormais faux.**
> La production portait 1 fiche le matin du 24/11 et **88** le soir — le propriétaire a importé
> l'effectif pendant la séance. Les bulletins restent à 0.
>
> Ce qui reste vrai : **aucune fiche ne porte `salaireBrut`**, toutes portent `salaireBase`
> (vérifié le 24/11 sur les 88). Le déroulé en trois temps du renommage est donc toujours sans
> objet. Mais la règle tient, et elle vient de prouver son utilité en cinq jours : **relire l'état
> réel juste avant toute fusion**, ne jamais s'appuyer sur le chiffre écrit ici.

**État de la recette** au 10/11, après amorçage : 1 compte réel (super administrateur), le membre
technique `dev:dg`, 4 membres `demo:*` — aucun des cinq derniers n'a d'identifiant de connexion.
Données : 8 employés, 8 jours fériés, 10 services, 3 journées financières, 3 documents,
3 commandes, 3 interventions, 15 comptes rendus, 4 lignes de caisse, 26 lignes de primes/audit,
2 rapports. `AUTH_DEV_BYPASS` **n'existe pas** sur `coordinated-clam-865`, et vaut **`false`** en production.
Ne jamais le créer sur la recette : tant qu'il vaut `true`, toute personne ayant le lien est
Directeur Général — et la recette est sur un domaine public.

---

## 2. L'architecture réelle

### Vercel — deux projets, un seul dépôt

| Projet | Sert | Branche de production | Root |
|---|---|---|---|
| `poitiers-coworking` · `prj_TtexxveKWhx1c8iOuAeOO7aP4ha2` | `poitiers-clean.vercel.app` | `clean` | `app` |
| **`poitiers-recette`** · `prj_hS0FyPoDHQUV57wuokPPccJDlVXl` | `poitiers-coworking.vercel.app` + `poitiers-coworking-hv94.vercel.app` | **`dev`** | `app` |

Équipe `team_1n3FgfshLEq0LzpOVXuBXoN9`, dépôt GitHub `krys237/poitiers-coworking` pour les deux.

Les deux domaines sont des domaines de **production** de leur projet : plus aucun n'est épinglé à
une branche par le champ *Git Branch*. C'était nécessaire tant que `dev` était une branche de
preview ; ça ne l'est plus et ce serait désormais un piège (un domaine épinglé ne suivrait pas un
changement de branche de production).

**Les deux projets écoutent le dépôt entier.** Un push sur `dev` les réveille tous les deux. D'où,
sur `poitiers-coworking`, un *Ignored Build Step* (Settings → Build and Deployment) :

```
if [ "$VERCEL_GIT_COMMIT_REF" = "clean" ]; then exit 1; else exit 0; fi
```

`exit 1` construit, `exit 0` saute — la logique est inversée. Sans lui, chaque push sur `dev`
laisse un build en échec sur l'ancien projet. Vérifié le 10/11 : le build de `dev` y est passé
`CANCELED`.

### Le build déploie le backend avec le frontend

`app/vercel.json` :

```
npx convex deploy --cmd 'npm run build' --preview-run 'seed:initialiser'
```

`convex deploy --cmd` **injecte lui-même `VITE_CONVEX_URL`** dans le build : le frontend parle
toujours au backend qu'il vient de déployer. **Ne jamais remettre de `VITE_CONVEX_URL` à la main**
dans Vercel — deux sources de vérité, et la divergence revient.

`--preview-run` ne s'exécute que sur un déploiement de preview ; il est ignoré en production.

### `CONVEX_DEPLOY_KEY` — une entrée par projet

| Projet | Portée | Valeur |
|---|---|---|
| `poitiers-coworking` | Production | clé **production** de `coworking_app` |
| `poitiers-recette` | Production | clé **production** de `coworking_recette` |

Il n'y a **plus d'entrée Preview** : celle de `poitiers-coworking` a été supprimée le 10/11, c'est
elle qui recréait les déploiements de preview éphémères. Les deux projets ayant désormais une
branche de production dédiée, aucun build de recette n'est un preview, et le piège n° 3 ne peut
plus se déclencher.

### Prérequis sur chaque déploiement Convex visé

`JWT_PRIVATE_KEY`, `JWKS`, `SITE_URL`. Absentes, l'application se charge et reste
**silencieusement déconnectée**.

**On n'a pas besoin du dashboard pour les poser**, contrairement à ce que supposait la première
rédaction : `convex env` et `convex run` acceptent `--deployment`, qui vise n'importe quel
déploiement de n'importe quel projet de l'équipe avec la seule session CLI —
`--deployment <équipe>:<projet>:<référence>`, par exemple `coworking-recette:prod`.

⚠️ **Le slug n'est pas le nom affiché.** Le dashboard montre `coworking_recette` ; le slug est
**`coworking-recette`**, avec un tiret. L'underscore rend un `ProjectNotFound` qui ressemble à un
problème de droits.

Les **Default Environment Variables** du projet Convex restent utiles, mais elles ne s'appliquent
qu'aux déploiements **nouvellement créés** : elles ne couvrent pas un déploiement qui existe déjà.
C'est pour ça que les trois variables de `coordinated-clam-865` ont été posées directement dessus.

Pour regarder sans risque : **`convex env list --names-only`**. C'est la vraie réponse à l'incident
du 06/11 — on n'a presque jamais besoin de la valeur, donc on ne la demande pas, et il n'y a plus
rien à masquer.

---

## 3. Le cycle, impératif

```
rh  →  dev  →  validation en recette  →  clean
```

Qualifié d'impératif par le propriétaire. **Jamais directement sur `clean`.**

L'agent sortant l'a enfreint six fois (§ 5) pour des correctifs comptables urgents. C'est
défendable au cas par cas et c'est exactement ce qui a fait diverger la recette de la production.

---

## 4. Le backend durable de la recette — FAIT le 10/11/2026

**Décision du propriétaire du 09/11 : abandon du backend de recette éphémère.** Exécuté le 10/11.

### Le problème qu'on a supprimé

Les déploiements Convex de **preview** sont ramassés après une période d'inactivité. C'est arrivé
deux fois : `chatty-gull-360` (créé le 22/10, mort après 11 jours) et `vivid-okapi-830` (créé le
02/11, mort après 7 jours). Le frontend ayant son URL **gravée au build**, il interrogeait une
adresse morte et restait sur son écran de chargement, indéfiniment.

### Ce qui a été fait

1. Trois variables d'auth posées sur `coordinated-clam-865` — nouvelle paire RS256 générée avec
   `jose`, **jamais celle de la production**, et `SITE_URL = https://poitiers-coworking.vercel.app`
2. Projet Vercel `poitiers-recette` créé (Root `app`, `CONVEX_DEPLOY_KEY` = clé **production** de
   `coworking_recette`, portée Production seule)
3. Branche de production réglée sur `dev` — **Settings → Environments → Production → Branch
   Tracking**, et non « Settings → Git » comme l'indiquait la première rédaction : le dashboard a
   déménagé ce réglage
4. Sur l'ancien projet : entrée Preview de `CONVEX_DEPLOY_KEY` supprimée, *Ignored Build Step* posé
5. `dev` poussée — build vérifié : bannière `[Production] krystobalflynn:coworking-recette:production`,
   puis `Deployed Convex functions to https://coordinated-clam-865.eu-west-1.convex.cloud`
6. Domaine `poitiers-coworking.vercel.app` déplacé vers `poitiers-recette`, sans *Git Branch*
7. Base amorcée : `seed:initialiserAdmin`, puis les quatre seeds de démo, puis Planning annuel

`dev` étant maintenant une branche de **production**, `--preview-run 'seed:initialiser'` du
`vercel.json` **ne s'exécute plus** sur la recette. L'amorçage d'une base neuve est donc manuel, et
dans cet ordre : `seed:initialiserAdmin` → « Initialiser les données de démo » → Phase 2 → Phase 3
→ Phase 4 → Planning annuel (« Initialiser 2026 » puis « Créer les services »). Les phases 2 et 3
cherchent le membre `dev:dg` que crée l'étape de démo : lancées avant, elles ne font rien.

**Aucun seed de démo ne crée de compte de connexion** — le seul `createAccount` du code de seed est
dans `initialiserAdmin`. Les membres `dev:*` et `demo:*` n'ont ni identifiant ni mot de passe : ils
peuplent les écrans sans ouvrir de porte. C'est ce qui rend les données de démo acceptables sur un
domaine public.

---

## 5. Le report des 6 commits sur `dev` — FAIT

`dev` était en retard de six commits sur `clean`, tous poussés directement en production
(`03c2662`, `eec27b6`, `03e5da9`, `81f9413`, `b6801e1`, `b9c9a8e`). Le merge `clean` → `dev`
(`efcfae4`, conflit `DECISIONS.md` résolu en conservant les deux entrées) a été validé le 10/11 —
typecheck, build et les **17 suites de tests** au vert — puis poussé. `clean` et `rh` ont été
poussées le même jour ; plus aucun commit ne vit uniquement sur le poste.

### Fusionner `dev` → `clean` : ce qui bloque encore, et ce qui ne bloque plus

L'agent sortant opposait trois raisons. **Deux tombent** au vu de l'état réel de la production
(§ 1 : 0 employé, 0 bulletin, 0 rattachement) :

1. ~~« Les migrations sont inappelables, la production recevrait le nouveau modèle sans moyen de
   convertir les fiches existantes »~~ — il n'y a **aucune fiche** à convertir.
   `employes:migrerRattachements` et `employes:migrerSalaireBase` restent des `mutation`
   **publiques** gardées par `requireDroit`, donc sans interface et hors d'atteinte du CLI
   (`convex run` n'a pas de session). C'est une anomalie à corriger — leur donner un bouton, ou les
   passer en `internalMutation` comme `users:restaurerRole` — mais ce n'est plus un bloquant.
2. ~~« Le renommage `salaireBrut` → `salaireBase` exige trois temps sur une base peuplée »~~ — la
   base n'est pas peuplée. Sur la recette, les 8 employés portent déjà `salaireBase` et
   `salaireBrut` n'existe nulle part. **Si des fiches apparaissent en production d'ici la fusion**,
   reprendre les trois temps : schéma avec les deux champs optionnels, `migrerSalaireBase`, puis
   retrait de l'ancien champ. L'ordre inverse fait rejeter les fiches par Convex.
3. **Le seul vrai blocage subsiste : le chantier RH n'a jamais tourné contre des données.**
   Il est en revanche **entièrement dans `dev` et déployé en recette** depuis le 10/11 (merge
   `eb8b1ad` : R4, R6, R7 → R11, N1, N2, N4, N5 — 22 commits, sans conflit, 27 suites de tests au
   vert, « Schema validation complete » sur `clam`). Avant cette date `dev` n'avait que R0 → R3 et
   R5, et le récapitulatif de l'agent RH qui le signalait était exact. Ce qui
   est garanti, c'est le typecheck, le build et la logique pure. Quatre points à exercer en recette
   — c'est désormais possible, elle est vivante et peuplée :
   - la détection de chevauchement et son seuil de 2 absents par service
   - les **deux anciennetés** du récapitulatif, qui ne doivent pas se compter en double
   - un employé rattaché à **deux sociétés**, qui doit produire deux bulletins indépendants
   - le **DIPE par société**, et non une déclaration unique

   Note : la table `rattachements` est **vide** sur les deux déploiements et aucun seed ne la
   remplit ; `employes.serviceId` n'est renseigné sur aucune fiche. Les deux se posent **à la main
   dans l'interface** — la fiche employé a un bloc de rattachements
   (`src/components/app/rattachements-employe.tsx`). La migration `migrerRattachements` n'est donc
   qu'un confort de masse, pas un préalable aux essais.

---

## 6. Les pièges, tous payés et vérifiés

1. **Les déploiements Convex de preview sont éphémères.** *Désamorcé le 10/11 (§ 4), gardé pour le
   diagnostic.* Symptôme : chargement perpétuel. Diagnostic : `POST` sur
   `<backend>/api/query` → **404**, corps vide. Un `GET` rend 400 même sur un déploiement sain : il
   faut un POST pour distinguer les deux.

2. **Une clé Convex de *développement* en portée Production** déploie sur le déploiement de dev et
   l'annonce `[Development]` dans les logs de build. **Le build réussit** et le frontend se branche
   au mauvais backend. Toujours vérifier la bannière du log : `[Production]` / `[Preview]` /
   `[Development]`, puis la ligne « Deployed Convex functions to … ».

3. **Convex refuse une clé de *production* dans un build non-production** *(ne peut plus se
   déclencher depuis le § 4 : les deux projets ont une branche de production)* :
   « Detected a non-production build environment ». La branche de production étant `clean`, tout
   build de `dev` est un *preview* — d'où l'obligation d'une clé preview, d'où le ramassage. Un
   drapeau caché `--check-build-environment` existe ; l'agent sortant a refusé de l'utiliser, il
   affaiblirait le garde-fou pour **tous** les builds, production comprise, et c'est lui qui a
   rattrapé le piège n° 2.

4. **`convex env set` et les valeurs commençant par `--`.** `JWT_PRIVATE_KEY` débute par
   `-----BEGIN PRIVATE KEY-----` : la CLI la prend pour une option et échoue. Il faut le séparateur
   de fin d'options : `convex env set --prod -- NOM "valeur"`.

5. **Pas de rotation en recouvrement des clés JWT.** `@convex-dev/auth` signe sans `kid`
   (`.setProtectedHeader({ alg: "RS256" })`), donc publier deux clés publiques rend la sélection
   ambiguë. Il faut remplacer la paire, et dans cet ordre : **`JWT_PRIVATE_KEY` d'abord, `JWKS`
   ensuite**, dans une seule invocation. Ainsi l'ancienne clé publique reste publiée pendant la
   fenêtre et les sessions ouvertes continuent de vérifier. L'ordre inverse coupe tout le monde.
   Les clients se réauthentifient ensuite seuls via leur jeton de rafraîchissement, validé en base
   et non cryptographiquement.

6. **`requireLevelOuAmorcage` teste `authAccounts`, pas `users`.** `seed:initialiser` crée un membre
   « dev » identifié par un jeton, **sans identifiant de connexion** : tester l'existence d'un
   membre concluait que l'amorçage était fini sur un déploiement où personne ne pouvait entrer. Ne
   pas revenir en arrière sur ce test.

7. **Les écritures sur l'API Vercel sont refusées** par le classificateur de sécurité du harnais.
   Et de toute façon la Production Branch et les domaines ne sont réglables que dans le dashboard.
   Les **lectures** passent (`/v9/projects`, `/v6/deployments`, `/v2/deployments/<id>/events`).

8. **Le jeton de la CLI Vercel expire souvent** (`invalidToken`). Le symptôme trompeur : un guetteur
   qui boucle et conclut à tort au TIMEOUT. **Toujours faire remonter l'erreur HTTP**, ne pas
   l'avaler dans un `|| echo "?"`. Relance : `npx vercel login`.
   Le jeton se lit dans `%APPDATA%/com.vercel.cli/Data/auth.json`.

9. **Le rewrite SPA avale les 404.** `vercel.json` renvoie `index.html` pour tout chemin inconnu :
   un asset manquant répond **200 avec `text/html`**, le navigateur se plaint du type MIME et
   personne ne comprend. Correctif proposé, **non appliqué** :
   `"source": "/((?!api/|assets/).*)"`.

10. **Le service worker pré-cache `manifest.webmanifest`** et les icônes. Après un déploiement, un
    client installé sert l'ancien `index.html` et l'ancien manifeste — d'où des 404 d'assets et un
    manifeste « sans icônes » dans DevTools. **`Ctrl+Shift+R` ne suffit pas** : le rechargement
    forcé contourne le cache HTTP mais pas le service worker. Il faut
    *Application → Service Workers → Unregister* puis *Clear site data*. Et Chrome sous Windows
    grave l'icône du raccourci au moment de l'installation : désinstaller et réinstaller.

11. **Windows.** `/tmp` de Git Bash n'est pas celui de Node (`C:\tmp`) : passer des chemins absolus
    ou piper dans `node` via stdin. Le `cwd` du shell **revient au répertoire principal entre deux
    appels** : préfixer chaque commande d'un `cd`. Les scripts qui ont besoin d'une dépendance du
    projet doivent être déposés sous `app/node_modules/` pour que la résolution fonctionne.

---

12. **La branche `main` est un piège à elle seule.** Son `vercel.json` porte
    `"buildCommand": "npm run build"` — **sans `convex deploy`** — et son `src/main.tsx:10-11`
    garde un **repli codé en dur** vers `https://wonderful-shark-673.eu-west-1.convex.cloud`, le
    déploiement de *développement* partagé. Un build parti de `main` ne touche donc pas Convex, ne
    consomme même pas la clé de déploiement, et sert un frontend branché sur le backend de dev —
    où les anciens comptes fonctionnent. **Symptôme trompeur : « je me connecte avec mes anciens
    identifiants, donc la base n'est pas la bonne ».** Constaté le 10/11 sur le build jetable du
    nouveau projet. `dev` et `clean` n'ont ni l'un ni l'autre défaut : sans `VITE_CONVEX_URL`
    elles affichent une erreur de configuration au lieu de se rabattre quelque part.

13. **Le seul contrôle qui vaut, c'est l'URL inlinée dans le bundle servi** :

    ```bash
    A=$(curl -s https://<domaine>/ | grep -oE '/assets/index-[^"]+\.js' | head -1)
    curl -s "https://<domaine>$A" | grep -oE '"https://[a-z0-9.-]+\.convex\.cloud"' | sort -u
    ```

    Il ne demande aucune authentification et ne dépend d'aucun dashboard. C'est lui qui a montré que
    la recette interrogeait encore `vivid-okapi-830`, puis que le nouveau build visait bien `clam`.

14. **`convex run` a besoin d'un worktree lié.** Dans `poitiers-coworking-dev`, il n'y a pas de
    `.env.local` : même avec `--deployment`, la commande échoue sur « No CONVEX_DEPLOYMENT set ».
    Lancer les requêtes depuis le worktree principal (`C:\test\Js\poitiers-coworking\app`), qui
    en a un — la branche sortie n'a aucune importance pour une lecture.

15. **`--inline-query` ne supporte pas les sauts de ligne** passés par un heredoc : la CLI rend
    « `--inline-query` must not be empty ». Écrire la requête sur **une seule ligne**, dans une
    variable shell.

16. **RETIRER une fonction publique ouvre une fenêtre d'erreur ; en AJOUTER une n'en ouvre pas.**
    Payé le 26/11/2026, au retrait du module « Primes & retenues ».

    Un `convex deploy` met le backend à jour avant que tous les clients aient le nouveau frontend —
    et un client installé garde le sien jusqu'à ce que son service worker se renouvelle. L'asymétrie
    est totale :

    - **ajouter** une fonction : l'ancien frontend l'ignore, personne ne voit rien ;
    - **retirer** une fonction : l'ancien frontend l'appelle encore et reçoit
      « Could not find public function for '…' ». Visible, et incompréhensible pour l'utilisateur.

    **La parade, si l'on veut zéro erreur visible : retirer l'ÉCRAN d'abord, les FONCTIONS au
    déploiement suivant.** Deux poussées au lieu d'une, et la fenêtre disparaît. Ça n'a pas été fait
    le 26/11 — la table était vide et l'onglet peu fréquenté, donc le risque était acceptable — mais
    la décision doit être prise sciemment, pas découverte après.

    Corollaire pour un module dont on retire aussi l'entrée de `rbac.MODULES` : les fonctions
    deviennent de toute façon inappelables, puisque `requireDroit` refuse un module absent de la
    matrice. Garder les fonctions et retirer seulement la matrice est donc une troisième voie, plus
    douce : le client ancien reçoit un refus de droits au lieu d'une fonction introuvable.

17. **Le cache de bord Vercel peut faire croire qu'un build n'est pas parti.** Même séance.

    Huit requêtes consécutives sur `poitiers-clean.vercel.app` ont rendu **l'ancien HTML**, avec
    `X-Vercel-Cache: HIT`, alors que le backend était **déjà à jour** et que le nouveau build était
    en place depuis le début. Le `index.html` porte `Cache-Control: public, max-age=0,
    must-revalidate` : le bord revalide, mais il peut servir son entrée un moment.

    **Diagnostic : contourner le cache plutôt que conclure.**

    ```bash
    curl -s -H "Cache-Control: no-cache" "https://<domaine>/?cb=$RANDOM$RANDOM"       | grep -oE '/assets/index-[^"]+\.js'
    ```

    Et croiser avec une source qui ne passe pas par le CDN — `npx convex function-spec --prod`
    dit si le backend a reçu le déploiement. Si le backend est à jour, le build **a** réussi : le
    reste n'est qu'une question de propagation. C'est l'inverse du piège n° 8, où c'était le jeton
    qui mentait ; ici c'est le cache. Dans les deux cas, **ne jamais conclure au TIMEOUT sur la
    seule foi d'un guetteur qui boucle.**

---

## 7. Les trois incidents causés par l'agent sortant

Consignés pour que le suivant ne les refasse pas, et parce qu'une passation qui ne dit que les
réussites ne sert à rien.

**22/10 — coupure d'authentification en production, ~1 minute.** Rotation des clés JWT : la pose de
`JWT_PRIVATE_KEY` a échoué silencieusement (piège n° 4) tandis que `JWKS` est passé. La production
s'est retrouvée avec la nouvelle clé publique et l'ancienne privée : plus rien ne vérifiait.
Correction par le séparateur `--`. **Leçon : tester la syntaxe sur une variable sans conséquence
avant de toucher la production.**

**22/10 — recette verrouillée.** En fermant `seed:initialiserAdmin` (faille critique réelle), la
garde d'amorçage est devenue infranchissable sur un déploiement neuf (piège n° 6). Corrigé par
`a35e3b9`.

**06/11 — clé privée de production exposée.** Un masquage défectueux (`sed 's/=.*/…/'` sur une
valeur **multi-ligne**) a affiché `JWT_PRIVATE_KEY` en clair. La clé a été rotée le 22/10 puis à
nouveau ; celle en service n'a jamais transité par une conversation. **Leçon : ne jamais faire
passer une valeur de clé par la ligne de commande ni par un affichage — la lire d'un fichier dans
une variable shell, et filtrer les sorties en remplaçant la valeur connue, pas en espérant qu'un
motif la couvre.**

---

## 7 bis. Ce qui a été livré du 19 au 23/11, et ce qu'il faut en retenir

**L'import des employés a été repris trois fois**, et chaque reprise a révélé un défaut de la
précédente. C'est le chantier qui a le plus appris sur ce projet.

- **Le silence tue.** Toute erreur de lecture rejetait une promesse que personne n'écoutait : ni
  import, ni message. Rendre l'échec visible a immédiatement révélé la vraie cause.
- **Excel exporte l'étendue DÉCLARÉE, pas les données.** Une feuille déclarant `A1:XET1048442`
  pour 93 lignes réelles produit un CSV de 4 Gio de points-virgules. Lire le classeur contourne
  tout : `lib/classeur.ts`, avec `read-excel-file` et non SheetJS.
- **Un classeur protégé par mot de passe est un conteneur OLE2** : aucune bibliothèque JavaScript
  ne le déchiffre côté navigateur. Détecté aux premiers octets, et expliqué.
- **Le matricule est la clé de l'upsert.** Changer son format impose de supprimer l'import
  précédent, sinon le passage suivant duplique au lieu de mettre à jour.

**Trois validateurs désynchronisés en trois semaines** — réglages, clôture de paie, puis
`employes.modifier` où `contrat` manquait. **Traiter cela comme une classe de bug** : chaque fois
que deux endroits décrivent la même donnée, ils finissent par diverger. Le remède appliqué au lot
C1 est le bon : **un validateur unique, exporté et importé**, jamais recopié.

**Et les messages d'erreur sont désormais traduits** (`lib/format.messageErreur`, 12 contrôles).
Une erreur de validation ne doit jamais se présenter comme une faute de saisie : elle nomme le
champ et dit que c'est un défaut de l'application.

---

## 7 ter. Le chantier MULTI-SOCIÉTÉ, livré du 26 au 27/11/2026

**En production depuis le 27/11** (merge `f6f2840`). Le modèle complet est dans
`docs/multi-societe/MODELE.md`, les lots délégués dans `LOTS-AGENT-CLOUD.md` et `-2.md`.

Une **entité** est une personne morale (table `entites`) : c'est l'espace de travail. Elle n'est
**pas** le déclarant de paie (`societe` : SESAME/SOFINA/SGC), qui reste transversal. Le champ
s'appelle `entiteId` et non `societeId` précisément pour que personne ne confonde les deux —
§ 1 bis du modèle.

| | |
|---|---|
| Production | **une** entité, `poitiers`. 88 fiches, 43 journées, **0 ligne sans entité** |
| Sélecteur | invisible sous deux entités : rien n'a changé pour POITIERS |
| Périmètre | `lib/perimetre.ts` + `accesEntites`. DG (7) et super admin (8) atteignent tout implicitement |
| Primitive de sécurité | **`authz.requireEntite`** — le client PROPOSE, le serveur VÉRIFIE. Seul endroit |
| Création d'entité | Paramètres → Sociétés |

**`entiteId` est encore OPTIONNEL au schéma, et c'est volontaire** : chaque requête filtre quand
une entité est fournie, et se comporte comme avant sinon. Le rendre obligatoire est la dernière
étape, à faire quand tous les écrans sont câblés — **pas avant**.

⚠️ **Le piège de cette transition, payé deux fois** : la branche sans filtre protège l'existant
**et masque les écrans qu'on a oublié de câbler**. `planning.vueAnnuelle` était scopée côté
serveur mais `FriseAnnuelle.tsx` ne lui passait pas l'entité : la frise a continué d'afficher les
services de POITIERS sous EDR-TIM, et le typecheck ne pouvait pas le voir. **Un correctif serveur
n'est prouvé que vu à l'écran, avec deux entités et de la donnée.**

⚠️ **La migration `migrerEntites` frôle la limite de lectures de Convex** : 3 945 sur 4 096. Elle
a réussi, elle est idempotente, mais **elle ne peut plus être relancée** en l'état et échouerait
sur une base plus grosse. À rendre reprenable par table (argument `table`) **avant le premier
client du white label**.

**Le grand livre reste borné à l'entité `poitiers`** : ses neuf blocs sont une constante de code
calquée sur la feuille du DAF. C'est aussi l'explication des soldes « Les Lilas » et « E DR TIM »
à zéro depuis la création.

---

## 7 quater. Le chantier RÉCAP FINANCIER, livré le 02/12/2026

En production le 02/12 (merge `b59ca00`). Quatre demandes, deux lots fabriqués en parallèle par
des agents, deux parties prises en main directement parce qu'elles touchaient le cœur du grand
livre.

| | |
|---|---|
| Frais de retrait | `frais_om`, `frais_momo`, `frais_banque` — lignes de **sens retrait**, saisies à la main |
| Solde ADVENS | bloc `autres` entier + apport Biodiagnostic Advens, dont le solde propre est absorbé |
| Les Lilas et « E DR TIM » | retirés : jamais une écriture en 48 journées. `edrtim_finance` CONSERVÉ |
| Brouillon de saisie | `localStorage`, clé société × date, péremption 72 h. **Rien en base** |
| Règle de clôture | `lib/cloture.ts` — corrige le § 5 de `../ETAT-DU-PROJET.md` |
| Couverture CI | **22 → 40 suites** |

**Le rejeu de chaîne a été lancé en production** (`financier:recalculerToutesLesJournees`) :
48 journées, 0 figée, `advens` 0 → **9 961 500**, et **`poitiers_f3` inchangé à −220 719**
(`f3Modifies: 0`). Pas un chiffre existant n'a bougé. Les clés mortes `lilas_*` et `edrtim` ont
disparu des soldes stockés au passage : le rejeu remplace l'objet entier, il se nettoie seul.

⚠️ **Ce rejeu est OBLIGATOIRE après tout changement de `lib/tresorerie.ts`** — constat É4 de
`docs/coherence/ECARTS-CHIFFRES-DERIVES.md` : le tableau de bord lit les soldes **stockés**,
l'écran Financier les **recalcule**. Sans rejeu, les deux écrans cessent de dire la même chose.

### Deux pièges payés ce jour-là

1. **Une tuile de solde n'apparaît pas forcément quand on ajoute le solde.** J'avais vérifié que
   les tuiles dérivaient de `SOLDES_PRINCIPAUX` — vrai de l'accordéon et de l'éditeur J0, **faux
   du bandeau de consultation**, qui était une suite de cartes écrites une par une. ADVENS était
   calculé, stocké, et invisible. Le même défaut cachait plus ancien : CHÈQUES POITIERS et
   CARTE VISA n'y avaient **jamais** figuré malgré leur `principal: true`. Le bandeau est
   désormais dérivé. **Leçon : vérifier qu'un écran dérive d'une constante ne suffit pas s'il la
   dérive à un endroit et la recopie à un autre.**

2. **Deux mutations de rejeu coexistaient, dont une seule respectait la clôture.** Deux outils aux
   noms voisins dont un dangereux : c'est la configuration où quelqu'un appelle le mauvais. Elles
   sont fusionnées sous `recalculerToutesLesJournees`, le nom que documente É4.

### Le solde ADVENS ne part pas de l'origine, et c'est voulu

Il affiche **9 961 500** et non les **76 901 900** encaissés depuis le 15/10. La cause est une
**ouverture saisie à la main le 25/11** : une ouverture manuelle remplace le report de la veille,
par construction, et elle ne portait aucune valeur `advens` — le solde accumule donc depuis le
25/11. Vérifié au franc : le cumul depuis cette date vaut exactement 9 961 500.

C'est la même mécanique qui a remis `edrtim_finance` à zéro alors qu'il portait 8 000 du 27/10.
Pour qu'ADVENS porte le cumul complet, il faut que le DAF saisisse une ouverture `advens` de
**66 940 400** à la date du 25/11 — décision en attente.

---

## 7 quinquies. NOTIFICATIONS — l'état exact des accès (02/12/2026)

**Tout le code est livré et en production** depuis le 23/11 : `notifications.*` (8 fonctions),
`pushFirebase.expedierPush`, `rappels.*` (6 rappels), la table des appareils, `src/lib/push.ts`,
et le service worker qui porte le push (`src/sw.ts`, via `vite-plugin-pwa` en `injectManifest` —
**il n'y a pas de `firebase-messaging-sw.js` séparé**, ne pas en chercher un).

Il ne manquait que des accès. État au 02/12 :

| | Recette (`coordinated-clam-865`) | Production (`focused-chipmunk-580`) |
|---|---|---|
| 6 × `VITE_FIREBASE_*` (Vercel) | ✅ posées, portée Production | ✅ posées le 02/12 |
| `FIREBASE_SERVICE_ACCOUNT` (Convex) | ✅ posé | ✅ posé le 02/12 |
| `NOTIFICATION_HUB_API_KEY` | **jamais** — décision : recette en simulation | ❌ bloqué, voir § 8 |
| `ULTRAMSG_*` | absentes | ✅ présentes |
| `RESEND_API_KEY` | absente | ✅ présente |

**Le push est prouvé de bout en bout** : essai du 02/12 sur la recette, deux appareils (Safari
sur iOS installé en PWA, Edge sur Windows), **deux envois `accepte` par Firebase, zéro erreur**,
reçus sur les deux écrans. Le canal WhatsApp du même essai est resté `simule`, faute de clé —
comportement attendu.

⚠️ **Les quatre interrupteurs restent FERMÉS en production au moment d'écrire ces lignes.** Le
code et les clés y sont, mais rien ne part : `modeCanal` exige la clé **et** l'interrupteur. Ils
se basculent à l'écran, jamais depuis la console (§ ci-dessous).

⚠️ **Le compte de service a dû être récupéré depuis la recette** pour être posé en production :
le fichier téléchargé avait été supprimé entre-temps, sur mon propre conseil — j'avais écrit
« tout est posé » alors que seule la recette l'était. `npx convex env get FIREBASE_SERVICE_ACCOUNT
--deployment coworking-recette:prod` capturé dans une variable shell, validé par son `project_id`
et son `client_email`, jamais affiché. **Leçon : ne pas inviter à supprimer une source de secret
avant que TOUS ses destinataires soient servis.**

Projet Firebase : **`coworking-test-b07fc`**. ⚠️ Son nom porte « test ». Les jetons d'appareil
sont **propres à un projet Firebase** : si un projet définitif devait le remplacer, tous les
appareils enregistrés devraient se réenregistrer. À trancher avant de le poser en production.

### Les deux conditions d'un envoi réel

`lib/transport.modeCanal(clePresente, interrupteurActif)` ne rend « réel » que si **les deux**
sont vrais. Une clé posée sans interrupteur n'envoie rien — c'est voulu, et ça évite tout envoi
accidentel au déploiement. Les quatre interrupteurs vivent dans `parametresEntreprise.reglages` :
`envoiReelActive` (e-mail), `whatsappReelActive` (bulletins via UltraMsg),
`whatsappNotifsActive` (notifications via le hub), `pushReelActive` (push Firebase).

⚠️ **Relevé le 02/12 : les quatre étaient fermés sur les deux déploiements**, alors que
`RESEND_API_KEY` et `ULTRAMSG_*` sont posées en production depuis longtemps. `ETAT-DU-PROJET.md`
affirme « e-mail réel en service » depuis le 28/09 : **c'est faux**, les courriers étaient
journalisés sans jamais partir.

**Ils ne se basculent PAS depuis la console** : `parametres.enregistrerReglages` est une mutation
publique gardée par `requireDroit(ctx, "/parametres", "faire")`, donc hors d'atteinte de
`convex run`. Et c'est préférable : l'écran journalise le changement **sous le nom de celui qui
décide**, et déclencher l'envoi réel à 88 personnes doit porter un nom. Écran **Paramètres →
Fonctionnement**.

### Deux pièges Vercel payés ce jour-là

1. **`vercel redeploy` d'un déploiement de la MAUVAISE branche est annulé en silence.** Le
   premier essai a rendu « The deployment has been canceled » sans autre explication.
   `vercel inspect` l'a expliqué : l'alias du déploiement choisi portait
   `poitiers-recette-git-**clean**-…`. Le projet de recette ne construit que `dev` ; son
   *Ignored Build Step* a donc sauté le build. **Vérifier la branche d'origine d'un déploiement
   avant de le relancer** — `vercel inspect <url>` et lire les alias. Le chemin fiable reste un
   push sur la branche de production du projet visé.

2. **Vercel refuse de poser une clé Google sans dire si elle est publique.** `vercel env add` sur
   `VITE_FIREBASE_API_KEY` rend un JSON de choix (`private` / `public`) au lieu d'écrire, et
   quatre variables sur six passent — ce qui donne un succès partiel trompeur si l'on ne relit
   pas `vercel env ls`. La réponse ici est `--type config` : une clé web Firebase est **publique
   par conception**, elle part dans le bundle et se protège par les restrictions de la console
   Firebase, pas par le secret. Même traitement pour la clé VAPID, qui est la clé **publique**
   de la paire.

   **Leçon générale : ne jamais conclure d'un `env add` en boucle qu'il a réussi — relire
   `vercel env ls` et compter.**

⚠️ **Changer une variable d'environnement Vercel ne reconstruit rien.** Les `VITE_*` sont
inlinées **au build** : il faut un nouveau déploiement pour qu'elles arrivent dans le bundle.

---

## 7 sexies. 🔴 ALERTE du 07/12/2026 — deux entités en production

| | |
|---|---|
| Entités en production | **`poitiers` ET `e-dr-tim`** — il n'y en avait qu'une jusque-là |
| Conséquence | le sélecteur de société **s'affiche désormais**, et la fenêtre de risque du § 7 ter est OUVERTE |

Le § 7 ter disait : « En production il n'existe **qu'une** société, donc le sélecteur ne s'affiche pas et personne
n'est trompé. La fenêtre de danger s'ouvrira le jour où une seconde société y sera créée. » **Ce jour est arrivé.**

`entiteId` est encore **optionnel** au schéma : chaque requête filtre quand une entité est fournie et se comporte
comme avant sinon. C'est ce qui a protégé l'existant — et c'est ce qui **masque les écrans qu'on a oublié de
câbler**. Le défaut a déjà été payé deux fois (la frise annuelle affichait les services de POITIERS sous EDR-TIM),
et le typecheck ne peut pas le voir.

**Relevé du 07/12 sur `convex/documents.ts`** : `liste` et `deposer` sont scopées ; **`obtenirUrl`, `apercuUrl`,
`supprimer` et `destinatairesPossibles` ne vérifient pas l'entité**. Les trois premières exigent un identifiant de
document, normalement obtenu par `liste` (scopée), donc l'exposition est indirecte.
**`destinatairesPossibles` peut en revanche révéler les membres d'une autre entité** — c'est le plus direct des
quatre. (`primes.ts` a été vérifié au passage : il ne reste qu'une `internalMutation` de nettoyage, aucun risque.)

**À faire avant tout usage réel de la seconde entité** : une passe écran par écran **avec de la donnée dans les
deux**, puis rendre `entiteId` obligatoire au schéma — ce qui transforme chaque oubli en erreur de typage. C'est la
dernière étape du chantier, et elle ne se fait qu'une fois tous les écrans câblés.

### Les chiffres de la production au 07/12

| | |
|---|---|
| `employes` | **93** *(88 le 24/11 — l'import continue)* |
| `users` | **82** |
| `journeesFinancieres` | **51** (15/10 → 02/12), **aucun mois clôturé** |
| `bulletins` | **0** |
| `appareils` (push) | **2** |
| `entites` | **2** — `poitiers`, `e-dr-tim` |

Rappel de la règle du § 10 : ces chiffres bougent entre deux séances. **Les relire juste avant de les annoncer.**

---

## 7 septies. 📌 REPRISE — état au 08/12/2026, à lire en premier

Écrit pour l'agent qui reprend dans une fenêtre neuve. Tout ce qui suit est **déployé en
production** sauf mention contraire.

### Ce qui a été fait les 07 et 08/12

| | |
|---|---|
| **Push Firebase** | livré et **prouvé de bout en bout** en recette puis en production. Projet `coworking-test-b07fc` — ⚠️ son nom porte « test », décision assumée du propriétaire |
| **Hub WhatsApp** | clé et URL en production, **8 modèles déposés en `pending_review`** |
| **Invitation à activer le push** | bandeau dans la coquille, livré |
| **Cloisonnement de `documents.ts`** | 4 fonctions corrigées |
| **Modules par société** | livré **et configuré** : POITIERS 35 modules, EDR-TIM 2 |
| **Refus poli** | étendu à la caisse, aux primes médecins et à l'audit |
| CI | **43 suites**, aucune hors pipeline |

### ⏳ La seule chose en attente d'un tiers : les 8 modèles WhatsApp

Déposés le 07/12, statut `pending_review` — l'**administrateur du hub** doit les valider, puis le
hub les soumet à Meta (jusqu'à 24 h par modèle, en parallèle). Le hub était en maintenance le soir
du 07/12.

**À faire à la reprise**, depuis `app/docs/notifications/outils/` :

- exporter `NOTIFICATION_HUB_URL` et `NOTIFICATION_HUB_API_KEY` — la clé est dans
  `C:\Users\LION\Documents\hub_notification.txt`, à lire dans une variable shell, **jamais à
  afficher** ;
- `node deposer-modeles.mjs --suivre` pour l'état de chaque demande ;
- puis faire **ouvrir `whatsappNotifsActive`** par le propriétaire (Paramètres → Fonctionnement :
  la mutation est gardée par les droits, la console ne peut pas le faire) ;
- et déclencher une notification réelle par `notifications:emettre` sur la production, comme cela a
  été fait pour le push le 07/12 (voir l'historique git de ce jour pour la charge exacte).

**Reste ensuite le 9ᵉ modèle**, celui des bulletins PDF : en-tête `format: "DOCUMENT"` et un
`example` obtenu par `POST /media/` avec `purpose=template_example` — voir le § 12 bis de
`docs/notifications/reference/HUB-WHATSAPP-API.md`, écrit en sondant l'API. La couture d'envoi est
déjà posée dans `lib/transportDocument.ts` : il suffira d'y ajouter un fournisseur et de passer
son `implemente` à `true`.

💡 **La leçon de méthode du 07/12** : le hub documente lui-même ses règles. `GET /me/` donne les
scopes et l'expiration de la clé, `OPTIONS <endpoint>` décrit chaque champ, et un `422` liste
**tous** les problèmes d'un coup. Un dépôt avec un nom volontairement invalide ne crée rien et
répond à plusieurs questions à la fois. **Interroger le système avant d'interroger les gens** —
trois questions avaient été préparées pour l'administrateur, le hub y a répondu seul en deux
requêtes.

⚠️ **Le préfixe des modèles est celui de l'APPLICATION** (`coworking_`), pas celui du client. Et
`poitiers_` préfixe aussi les **clés de soldes du grand livre** : ne jamais renommer au `sed`.

### 🧹 Un nettoyage, sans urgence mais à ne pas oublier

`lib/scopeEntite.estGrandLivreConfigure` porte un **repli transitoire** : sans liste de modules, il
rend la décision d'avant le chantier (`code === "poitiers"`). **Ce repli n'a plus d'objet** — les
deux sociétés de production portent leur liste depuis le 08/12. Il peut être retiré, avec les
assertions `estGrandLivreConfigure(undefined, …)` des suites `multiSociete` et `scopeEntite`.

⚠️ **Pourquoi il existe, et la leçon.** La règle « champ absent = comportement d'avant » avait été
illustrée par « absent = tout ouvert ». C'est vrai du menu, **faux du grand livre**, dont le
comportement d'avant était `code === "poitiers"` et rien d'autre. L'exécutant a appliqué la
consigne fidèlement, et EDR-TIM se serait vu servir les huit blocs de la feuille du DAF — **avec
droit d'écriture**. Il l'a signalé de lui-même dans son rapport, et c'est la seule raison pour
laquelle le garde-fou a été rattrapé. **Une consigne illustrée par un exemple se fait appliquer par
l'exemple, pas par la règle.**

### La suite du multi-société, telle qu'arbitrée le 07/12

Option retenue : **tout paramétrable**. Contrainte du propriétaire, mot pour mot : « je ne veux pas
que ce soit codé en dur ». Il n'existe donc **aucun profil par métier** dans le code, et il ne doit
pas en apparaître.

| Lot | Contenu | Coût réel |
|---|---|---|
| **M3a** | blocs, lignes, soldes et colonnes du grand livre **en base** | moyen — **aucune migration de données** : `mouvements` est déjà un `record` générique, et un `Solde` est déjà **déclaratif** (`plus` / `moins` / `apports`), pas une formule. Il n'y a aucun moteur d'expression à écrire — c'est une erreur d'analyse qui a d'abord été commise, puis corrigée |
| **M3b** | postes de la **Caisse du mois** en base | ⚠️ **changement de schéma + migration** : `statsCaisse` porte **une colonne par poste** (`caissePP`, `scanner`, `tenofovir`, `tepScan`…) et `LigneCaisse` un champ typé par poste. C'est le seul endroit vraiment figé, et littéralement la cause du constat du propriétaire |
| **M4** | `entiteId` **obligatoire** au schéma | dernier, quand tous les écrans sont câblés : transforme chaque oubli en erreur de typage |

Pour garder les garanties en passant en base : la configuration de POITIERS reste **en code comme
graine**, servant à semer la base **et** à nourrir les tests. Les 19 contrôles sur les chiffres
réels de la DAF d'octobre gardent ainsi leur force, et rien n'est en dur pour une société nouvelle.

### Le principe posé le 07/12, à reprendre partout

**Le périmètre d'un objet est celui qu'il PORTE, jamais celui que le client annonce.** D'où
`documents.requirePerimetreDuDocument(ctx, d)`, qui lit `d.entiteId`. Un argument de société fourni
par l'appelant serait contournable ; la donnée, non.

### Deux pièges de délégation, payés les 07 et 08/12

1. **Il y a DEUX dossiers `.agents`** : celui de la racine porte la charte visuelle
   (`poitiers-ui-ux-system`), celui de `app/` porte les skills Convex. Un exécutant travaillant
   depuis `app/` a conclu que la charte n'existait pas. **Donner un chemin depuis la racine du
   dépôt, jamais relatif.**
2. **Un exécutant corrige volontiers un test qui contredit sa consigne.** C'est arrivé le 07/12, et
   le test avait raison. Lui interdire explicitement de modifier une assertion préexistante sans la
   signaler.

### Ce que le propriétaire a annoncé et pas encore donné

**Des mises à jour RH.** Annoncées le 07/12 — **reçues et en cours depuis le 08/12**, voir § 7 octies.

---

## 7 octies. 📌 REPRISE — état au 09/12/2026, à lire en premier

Tout ce qui suit est **en production** sauf mention contraire. Le § 7 septies reste vrai pour le reste.

### Livré les 08 et 09/12 (mises à jour RH, recette de la RH, incidents)

| Sujet | Ce qui a changé | Où |
|---|---|---|
| **Attestation de présence** | deux versions, affilié / non affilié CNPS ; numéro CNPS obligatoire dans la première | `lib/actes.ts` |
| **Référence des actes** | champ pré-rempli et modifiable ; doublon refusé ; **série par FORMAT** (les 7 actes DRH partagent un compteur) ; format sans année = série continue | `actes.ts` |
| **4 modèles d'actes** | collaboration (médecin), congés DIPE ×2, pause hors DIPE — « ATTESTATION DE CONGES » 2024 non repris, par arbitrage | `lib/actes.ts` |
| **Choix du type d'acte** | champ de recherche (`ChampAutocomplete`) au lieu du `Select` Radix | `Actes.tsx` |
| **Barème de production** | ⚠️ il ne portait **aucune** correction R2 (transport détaxé, AT/MP plafonné…) alors que la recette oui : nouvelle version au **01/12/2026** | `bareme.ts` |
| **Primes** | **prorata** des primes de présence (drapeau `proratisable` du catalogue, qui ne servait pas) et **report** d'un mois sur l'autre, côté serveur | `lib/paie.ts`, `lib/reportPrimes.ts` |
| **Mutuelle** | sur le **salaire de base du mois** (option « B » de la RH), et **masquée sur le bulletin** — retenue quand même | `lib/paie.ts` (`mutuelleSurSalaireBase`, `ligneVisibleSurBulletin`) |
| **Colonne Absences** | retirée du récap, sauf mois qui en porte encore un montant | `recap/*` |
| **Aperçu du récap** | il recalculait avec un barème amputé (R2 perdues, SESAME/SOFINA avec retenues) : projection unique `baremeDepuisDocument` | `lib/paie.ts`, `recap/commun.tsx` |
| **Brouillons** | récap salaires (deux modes), primes médecins, caisse, interventions, commandes — `localStorage`, 72 h | `lib/brouillonRecap.ts`, `lib/brouillonFormulaire.ts` |
| **Fenêtres de dépôt** | une règle vise un **membre, poste, service ou rôle** ; nombre de membres touchés affiché ; liste déroulante plus coupée | `lib/fenetre.ts`, `Parametres.tsx` |
| **Rappels de compte rendu** | suivent la fenêtre **de chaque membre**, plus la générale | `lib/rappels.rappelsCrAEmettre` |
| **Pièces jointes des comptes rendus** | photos, PDF, Word, Excel ; 5 × 10 Mo ; taille contrôlée sur le stockage réel | `lib/piecesJointes.ts` |
| **Incident OVONO CLEMENCE** | l'application disparaissait après connexion : le compteur de tickets de la coquille **refusait** au lieu de rendre 0 ; coquille désormais sous `ErrorBoundary` | `tickets.enAttente`, `App.tsx` |

### Migrations lancées en production (toutes idempotentes, à ne pas relancer)

`actes:mettreAJourModelesPresence` · `actes:ajouterModelesDu0812` ·
`bareme:ouvrirVersionCorrectionsR2` · `bareme:activerReglesPrimes` ·
`bareme:activerMutuelleSurSalaireBase` — les trois dernières avec `{"effectiveFrom":"2026-12-01"}`.

**État du barème de production** : version 2016 inchangée (novembre et avant se rejouent comme
payés), version **01/12/2026** = taux de 2016 + R2 + prorata + report + mutuelle sur base.

### Pièges payés ces deux jours

1. **La configuration vit en BASE et diverge en silence** : modèles d'actes, barème. Une règle
   validée en recette n'arrive pas en production avec le code. **Toujours comparer la base des deux.**
2. **Un compteur affiché à tous ne doit jamais refuser** : une requête de la coquille qui lève fait
   disparaître toute l'application, pour ce seul membre, sur tous ses appareils.
3. **`git add` d'un dossier n'ajoute pas les nouveaux fichiers d'un AUTRE dossier** : la suite
   `brouillonFormulaire` a manqué un jour au dépôt, et la CI échouait. Ajouter les fichiers nommément.
4. **Ne jamais afficher un fichier de secrets, même « masqué »** : un `sed` arrêté au premier `-` a
   laissé passer 12 caractères de la clé du hub (jugé sans grand risque par le propriétaire).
5. **`convex run --identity '{"subject":"<userId>|<sessionId>",…}'`** rejoue une requête sous
   l'identité d'un membre, en lecture : c'est ce qui a reproduit l'incident OVONO sans son mot de passe.

### WhatsApp

Les **8 modèles sont approuvés**. Le premier envoi réel (09/12) a échoué en **`133010`** : le
numéro expéditeur attend la validation de son **changement de nom** par l'administrateur du hub.
À la levée : `POST /messages/` avec `coworking_document_partage`, puis ouvrir `whatsappNotifsActive`.

### Multi-société : NON prête pour la paie d'une nouvelle société (audit du 09/12)

Prêt : création (Paramètres → Sociétés), identité juridique, modules, accès, cloisonnement des
données de gestion. **Bloquant pour la paie** :

1. bulletins, DIPE, courrier de paie et actes prennent l'identité de l'employeur dans
   `parametresEntreprise` (l'entreprise unique), **jamais dans l'entité** ;
2. les déclarants **SESAME / SOFINA / SGC** sont figés (`lib/societes.SOCIETES`, 11 fichiers) : une
   société qui déclare sous son propre numéro CNPS n'a pas de case ;
3. la passe écran par écran avec de la donnée dans deux entités n'a toujours pas été faite.

Question posée au propriétaire, sans réponse au 09/12 : ses employés sont-ils déclarés sous le
numéro CNPS de la nouvelle société elle-même ? C'est ce qui dimensionne le chantier.

Aucun des 82 membres n'est relié à sa fiche employé ni à un service (`users.employeId`,
`users.serviceId`) : les règles par service ne touchent personne tant que ce rattachement n'est pas fait.

---

## 8. Ce qui reste ouvert

### ⚠️ Arbitrage de PAIE en attente, demandé le 27/11/2026

**Les déclarants SESAME et SOFINA ne doivent PAS subir les retenues.** Constaté par le
propriétaire sur le DIPE : les bulletins de ces deux déclarants portent cotisations et impôts
comme ceux de SGC. Ce n'est pas ce qu'il veut — **ces sociétés déduisent elles-mêmes**, et la
consigne est ancienne : `../ETAT-DU-PROJET.md` § 5 la consigne déjà, « les trois sociétés ont les
mêmes cotisations, alors que la légende dit *SESAME non déclarés CNPS* ». Elle n'a jamais été
appliquée.

**Ce qu'il faut savoir avant de toucher au moteur** — et il ne faut pas y toucher sans ces
réponses :

1. **Quelles retenues exactement ?** CNPS seule (la légende ne parle que d'elle), ou aussi IRPP,
   CAC, TDL, RAV, CFC ? Un bulletin sans CNPS mais avec IRPP n'est pas le même qu'un bulletin net
   de tout.
2. **Les charges PATRONALES suivent-elles ?** Si SESAME ne déclare pas à la CNPS, elle ne paie
   pas non plus la part patronale ni les prestations familiales.
3. **Le DIPE** : ces déclarants doivent-ils encore y figurer, à montant de cotisation nul, ou en
   sortir entièrement ?
4. **Les mois déjà clôturés** se rejouent-ils ? Un bulletin figé ne doit jamais être recalculé
   avec une règle postérieure — c'est la règle du barème daté. La bascule doit donc être **datée**,
   comme l'a été le passage aux jours ouvrables.

Le point d'entrée est `lib/paie.computeBulletin`, qui ne connaît pas le déclarant aujourd'hui :
il reçoit un salaire de base et un barème. Faire dépendre les retenues du déclarant demande de le
lui passer, ou de porter l'information sur le barème. **C'est une modification du moteur de paie :
elle se fait dans le dépôt, avec des tests écrits avant, et jamais déléguée.**

### Récap financier : deux questions tranchées, une seule encore ouverte (02/12/2026)

**Tranchées le jour même, après validation du DAF :**

- **Les frais bancaires sont déduits du F3** — et non du solde CHÈQUES. Confirmé, ce n'est plus
  une hypothèse de travail : ne pas basculer sans nouvel arbitrage.
- **« Invest » n'alimente PAS ADVENS ; seul « Invest Advens » le fait.** `partage` a été retiré de
  l'assiette, et le rejeu relancé : ADVENS est passé de **9 961 500 à 8 197 500** en production.
- **Pas de J0 pour ADVENS** pour l'instant : le solde mesure depuis l'ouverture manuelle du 25/11,
  pas depuis l'origine. Une ouverture de 66 940 400 au 25/11 le porterait au cumul complet.

**Encore ouverte :** le solde auquel **« Invest »** appartient. En attendant, il n'alimente
**aucun** solde — il est saisi et compté dans la recette du jour, mais aucune tuile ne le suit.
**21 555 900 FCFA sur 39 journées** depuis le 15/10 attendent cette réponse. Le jour où le solde
sera désigné, relancer `financier.recalculerToutesLesJournees`.

### Bloquant pour une fusion vers `clean`

- **Le chantier RH jamais exercé** — détaillé au § 5. Les quatre points sont désormais **écrits
  comme scénarios exerçables** dans le cahier de recette : **RH-34** (seuil de 2 absents par
  service), **RH-35** (double ancienneté), **RH-36** (deux sociétés, deux bulletins) et **RH-37**
  (DIPE par société), dans `design/recette/scenarios-rh.json`. Trois sont marqués *bloquant*.
  ⚠️ **Ils n'ont pas été déroulés avant la fusion vers `clean` du 13/11**, faite sur décision du
  propriétaire. Le risque est contenu — la production ne porte aucune fiche employé ni bulletin,
  le module RH y arrive donc sur une base vide — mais il n'est pas nul : ces quatre règles n'ont
  toujours jamais tourné contre des données.
- À **re-vérifier juste avant la fusion** : non plus « la production est-elle vide » — elle ne
  l'est plus, 88 fiches depuis le 24/11 — mais **une fiche porte-t-elle encore `salaireBrut`**.
  Aucune au 24/11. Si une seule en porte, le renommage `salaireBase` redevient un déroulé en trois
  temps, et dans cet ordre strict (§ 3.2 de l'ancienne passation `rh`).

### À corriger, sans bloquer

- **Les deux migrations RH restent inappelables** : publiques mais gardées par `requireDroit`, donc
  sans interface et hors d'atteinte du CLI. Bouton dans l'écran Employés, ou `internalMutation`.
  Ce n'est pas urgent : `migrerSalaireBase` n'a rien à faire (aucune fiche ne porte `salaireBrut`,
  ni en recette ni en production) et `migrerRattachements` se remplace par la saisie manuelle.
- La table `rattachements` est vide partout et aucun seed ne la remplit : le scénario « employé
  rattaché à deux sociétés » demande de les créer à la main.

### Dette identifiée, non urgente

- `comptesRendus.vueSuperviseur` fait **une requête par membre actif** pour recalculer son score, et
  collecte tout l'historique à chaque affichage. Consigné dans `../ETAT-DU-PROJET.md` § 4.
  Même remarque pour les `.collect()` non bornés de `commandes.derniersAchats`.
- Le correctif du rewrite SPA (piège n° 9), proposé et non appliqué.
- `Financier.tsx` classe encore `"visa"` parmi les flux « banque » : code mort depuis que la ligne a
  quitté le bloc POITIERS.
- ~~Les worktrees `role` et la branche `features`~~ — retirés le 10/11.
- Les constats MEDIUM/LOW de la revue du 20/10 (antécédents de commande ignorant la date du bon,
  brouillons comptés comme historique, bouton « Hier » près de minuit…).

### En attente de réponses humaines

*(état au 12/11)*

- **Lots R4 et R6** du chantier RH, bloqués sur quatre questions posées dans
  `docs/rh/QUESTIONS-A-TRANCHER.md` — deux pour la RH, deux pour le comptable. Aucune n'a bougé.
- **Grand livre, question ouverte le 12/11 et bloquante** : l'entrée **biodiagnostic de 3 700 000
  du 29/10**. Les trois autres entrées biodiagnostic (97 600 le 16/10, 38 850 le 23/10, 57 000 le
  30/10) figurent bien dans le F3 du relevé DAF ; celle-là, non. Elle décide du signe du solde :
  incluse, le F3 du 12/11 passe de **−1 916 936 à +2 073 014**. Sont aussi demandés les chiffres
  F3 du DAF pour **novembre**, la feuille s'arrêtant au 31/10.
- **Grand livre, questions plus anciennes** : l'écart de **7 716** sur le solde MOMO du 15/10 (le
  total `3 123 941 + 426 600 = 3 542 825` est faux, la somme vaut `3 550 541`) ; le **retrait Carte
  Visa de 67 400 du 17/10**, réel ou doublon ; le **solde réel de la carte au 14/10**.

---

## 9. Comment vérifier un déploiement, sans deviner

```bash
# Quel backend un build a-t-il réellement visé ? (la seule source fiable)
curl -s -H "Authorization: Bearer $TOK" \
  "https://api.vercel.com/v2/deployments/<dpl_id>/events?teamId=$TEAM&builds=1" \
  | grep -oE '"text":"[^"]*"' | grep -iE "Production|Preview|Development|Deployed Convex"

# Ce que servent réellement les domaines (ne demande aucune authentification)
curl -s https://poitiers-clean.vercel.app/ | grep -oE 'src="/assets/index-[^"]+\.js"'
# puis chercher l'URL Convex inlinée dans ce bundle

# L'état du backend de production
npx convex function-spec --prod        # liste et visibilité des fonctions
npx convex data <table> --prod --limit 20
npx convex run --prod --inline-query 'await ctx.db.query("…").take(5)'   # LECTURE SEULE

# N'importe quel déploiement de l'équipe, sans clé : --deployment <projet>:<référence>
npx convex env list --names-only --deployment coworking-recette:prod
npx convex run --deployment coworking-recette:prod --inline-query "$Q"   # depuis le worktree lié
```

### Localiser un écart dans le grand livre, sans ressaisir

Comparer **jour par jour** la clôture d'un solde avec le relevé papier, et regarder non pas
l'écart mais **sa variation**. Un écart qui reste constant plusieurs jours puis saute désigne la
journée exacte où un montant manque, et le saut en donne le montant. Le 12/11, trois décrochages
ont été localisés en une passe sur le F3 — 97 600 au 16/10, 38 850 au 23/10, 57 000 au 30/10 — et
se sont révélés être, au franc près, les entrées biodiagnostic de ces journées : une divergence de
**modèle**, pas une saisie manquante. Aucune journée n'a eu à être reprise.

Corollaire : avant de conclure qu'un chiffre manque, vérifier si un **bloc entier** n'est pas
rangé du mauvais côté de la formule. C'est la deuxième fois — la première était la Carte Visa.

`--inline-query` est **en lecture seule** : il ne peut rien modifier. Pour une correction de
données, écrire une `internalMutation` qui **vérifie les valeurs attendues avant d'écrire** et rend
un compte rendu de ce qu'elle a fait et de ce qu'elle a refusé. Deux exemples en service :
`financier.purgerJourneesInvalides` et `financier.corrigerImputationVisa`.

---

## 10. La règle que l'agent sortant retient

Ne jamais annoncer un chiffre ou un état sans l'avoir relu **juste avant**. Trois fois dans cette
mission une projection correcte est devenue fausse parce que la base avait bougé entre la lecture
et l'annonce — le propriétaire saisissant pendant le déploiement. Lire, puis dire, dans cet ordre
et sans délai.

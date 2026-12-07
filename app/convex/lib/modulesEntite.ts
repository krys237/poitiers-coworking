// Logique PURE : quels modules une société donne accès, et ce que ça croise avec les droits.
//
// Besoin du propriétaire, 07/12/2026 : *« lorsque nous passons de la société Poitiers à EDR-TIM,
// nous ne savons pas quelle caisse cette société doit utiliser, quelle société de paiement elle
// doit utiliser, quelle carte de statistiques est la plus adaptée. »* POITIERS est une structure
// sanitaire ; les sociétés à venir sont d'autres métiers — la pharmacie LILAS, par exemple. Une
// pharmacie n'a que faire des « Primes médecins » ni des actes de TEP-scan.
//
// ⚠️ **Et la contrainte qu'il a posée explicitement : rien ne doit être codé en dur.** La liste
// des modules d'une société est donc une DONNÉE (`entites.modulesActifs`), saisie à l'écran par
// la direction, pas une constante par métier. Il n'existe aucun profil « pharmacie » dans ce
// fichier, et c'est volontaire : le jour où un métier inattendu arrive, il n'y a rien à déployer.
//
// ─────────────────────────────────────────────────────────────────────────────
// LES DEUX RÈGLES, et pourquoi elles sont dans cet ordre
// ─────────────────────────────────────────────────────────────────────────────
//
// 1. **Champ ABSENT = toutes les sociétés d'avant continuent comme avant.** C'est le patron que
//    ce projet applique à chaque transition (`entiteId` optionnel, `salaireBase`, les réglages).
//    Sans lui, poser ce champ **éteindrait POITIERS** — 93 fiches et 51 journées derrière un menu
//    vide. Une liste absente n'est pas une liste vide.
//
// 2. **Liste VIDE = aucun module.** C'est l'état d'une société qui vient d'être créée : décision
//    du propriétaire du 07/12, « aucun par défaut, à cocher ensuite ». Combiné au refus poli côté
//    serveur, une société neuve ne peut donc afficher aucun écran qui ne la concerne pas — elle
//    annonce qu'elle attend sa configuration. C'est le seul défaut qui ne peut pas tromper.
//
// Le croisement avec les droits est une INTERSECTION, jamais une substitution : la société dit ce
// qui existe chez elle, les droits disent ce que CETTE personne y fait. Aucune des deux ne peut
// élargir l'autre — un module ouvert sur la société ne donne aucun droit, et un droit ne fait
// apparaître aucun module absent de la société.

/** Les modules d'une société. `undefined` = non configurée, donc tout (voir règle 1). */
export type ModulesEntite = string[] | undefined;

/**
 * Ce module est-il ouvert sur cette société ?
 *
 * Toujours vrai quand la société n'est pas configurée — c'est la règle 1, et c'est ce qui protège
 * POITIERS et EDR-TIM, créées avant ce champ.
 */
export function moduleOuvertSurEntite(modules: ModulesEntite, module: string): boolean {
  if (modules === undefined) return true;
  return modules.includes(module);
}

/** Une société est « configurée » dès qu'elle porte une liste, même vide. */
export function entiteConfiguree(modules: ModulesEntite): boolean {
  return modules !== undefined;
}

/**
 * Les droits effectifs d'un membre DANS une société : l'intersection des deux.
 *
 * `droits` est la matrice du membre telle que `rbac` la calcule — `{ "/caisse": { voir, faire } }`.
 * Un module fermé sur la société disparaît entièrement, plutôt que de rendre `{ voir: false }` :
 * un écran absent est plus clair qu'un écran présent et vide.
 */
export function droitsDansEntite<T>(
  droits: Record<string, T>,
  modules: ModulesEntite,
): Record<string, T> {
  if (modules === undefined) return droits;
  const ouverts = new Set(modules);
  const out: Record<string, T> = {};
  for (const [cle, valeur] of Object.entries(droits)) {
    // Les clés dérivées (`/membres/mot-de-passe`, `/tickets/arbitrage`…) suivent leur module
    // parent : fermer « Membres » sur une société ferme aussi ses cases dérivées, sans qu'il
    // faille les énumérer une par une.
    if (ouverts.has(cle) || ouverts.has(modulePrincipal(cle))) out[cle] = valeur;
  }
  return out;
}

/** « /membres/mot-de-passe » → « /membres ». Une clé sans sous-chemin se rend elle-même. */
export function modulePrincipal(cle: string): string {
  const parties = cle.split("/").filter(Boolean);
  if (parties.length <= 1) return cle;
  return "/" + parties[0];
}

/**
 * Les modules qu'une société ne peut pas fermer.
 *
 * Sans eux, une société configurée à vide serait une impasse : plus de tableau de bord pour
 * entrer, et surtout plus de Paramètres pour se configurer. C'est le même garde-fou que celui du
 * `rbac` sur le DG, et pour la même raison — ne jamais produire un état dont on ne peut pas sortir.
 */
export const MODULES_INCOMPRESSIBLES = ["/", "/parametres"] as const;

/** Applique les incompressibles à une liste choisie à l'écran. */
export function normaliserModules(choisis: string[]): string[] {
  const s = new Set(choisis);
  for (const m of MODULES_INCOMPRESSIBLES) s.add(m);
  return [...s].sort();
}

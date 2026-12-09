import { LIBELLE } from "../rbac.ts";
// Fenêtre de soumission des comptes rendus (logique PURE).
// Jours ouvrables lundi–vendredi, 16h00–20h00, heure de Douala (UTC+1, pas d'heure d'été).
export const OFFSET_DOUALA_MIN = 60;
export const HEURE_OUVERTURE = 16;
export const HEURE_FERMETURE = 20; // exclu
export const POINTS_DANS_FENETRE = 1; // 1 point de présence par compte rendu soumis dans la fenêtre
export const POINTS_HORS_FENETRE = 0;

// Décision du 19/10/2026 : les postes de niveau 5 et supérieur (DAF, DG, Super Admin)
// ne sont plus encadrés par le créneau horaire ; dépôt libre en permanence.
export const NIVEAU_DISPENSE_FENETRE = 5;
export const dispenseDeFenetre = (niveau: number): boolean => niveau >= NIVEAU_DISPENSE_FENETRE;

export interface HeureLocale { y: number; m: number; d: number; h: number; min: number; dow: number; iso: string; }

// Composantes locales (Douala) d'un instant.
export function heureDouala(d: Date): HeureLocale {
  const t = new Date(d.getTime() + OFFSET_DOUALA_MIN * 60000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), min: t.getUTCMinutes(), dow: t.getUTCDay(), iso: t.toISOString().slice(0, 10) };
}

// Instant UTC correspondant à une heure locale de Douala.
export function instantDouala(y: number, m: number, d: number, h = 0, min = 0): Date {
  return new Date(Date.UTC(y, m - 1, d, h, min) - OFFSET_DOUALA_MIN * 60000);
}

// Date du jour "YYYY-MM-DD" à Douala.
export const dateDouala = (d: Date = new Date()) => heureDouala(d).iso;

// Fenêtre paramétrable (Paramètres → Fonctionnement) ; les défauts sont les constantes historiques.
export interface Fenetre { ouverture: number; fermeture: number; samedi: boolean }
export const FENETRE_DEFAUT: Fenetre = { ouverture: HEURE_OUVERTURE, fermeture: HEURE_FERMETURE, samedi: false };

export function estJourOuvrable(d: Date, f: Fenetre = FENETRE_DEFAUT): boolean {
  const dow = heureDouala(d).dow;
  return (dow >= 1 && dow <= 5) || (f.samedi && dow === 6);
}

export function estDansFenetre(d: Date, f: Fenetre = FENETRE_DEFAUT): boolean {
  const h = heureDouala(d);
  return estJourOuvrable(d, f) && h.h >= f.ouverture && h.h < f.fermeture;
}

// Fin de la fenêtre en cours (fermeture Douala) si l'instant est dans la fenêtre, sinon null.
export function finFenetre(d: Date, f: Fenetre = FENETRE_DEFAUT): Date | null {
  if (!estDansFenetre(d, f)) return null;
  const h = heureDouala(d);
  return instantDouala(h.y, h.m, h.d, f.fermeture);
}

// Prochaine ouverture (heure d'ouverture Douala d'un jour ouvrable) strictement postérieure à l'instant.
export function prochaineOuverture(d: Date, f: Fenetre = FENETRE_DEFAUT): Date {
  const h = heureDouala(d);
  if (estJourOuvrable(d, f) && h.h < f.ouverture) return instantDouala(h.y, h.m, h.d, f.ouverture);
  let cand = instantDouala(h.y, h.m, h.d + 1, f.ouverture);
  for (let i = 0; i < 7 && !estJourOuvrable(cand, f); i++) cand = new Date(cand.getTime() + 86400000);
  return cand;
}

export const pointsPour = (horsFenetre: boolean) => (horsFenetre ? POINTS_HORS_FENETRE : POINTS_DANS_FENETRE);

// Décision du 22/10/2026 : avec le droit « Comptes rendus : plusieurs par jour », un membre peut
// déposer plusieurs comptes rendus pour la même journée — mais la journée ne vaut qu'UN point de
// présence. Le point revient au premier dépôt réalisé dans le créneau (ordre chronologique) ; si
// aucun ne l'est, la journée vaut 0. Les points sont donc RECALCULÉS à chaque écriture et jamais
// figés au dépôt : l'ordre des dépôts (hors créneau puis dans le créneau, ou l'inverse) ne change
// rien au total de la journée.
export function pointsDuJour(horsFenetre: boolean[]): number[] {
  const credite = horsFenetre.findIndex((h) => !h);
  return horsFenetre.map((_, i) => (i === credite ? POINTS_DANS_FENETRE : POINTS_HORS_FENETRE));
}

// Durée lisible "1h 46min".
export function dureeLisible(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(total / 60), m = total % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}min` : `${m}min`;
}

// --- Lot C1 : fenêtre réglable par poste ----------------------------------------------------
// Jusqu'ici la fenêtre était unique pour toute l'entreprise. Le propriétaire veut qu'un poste
// puisse avoir son propre créneau (un agent d'accueil et un technicien de garde n'ont pas les
// mêmes horaires) sans perdre la dispense de niveau, qui doit continuer à primer sur tout.

/**
 * Une fenêtre horaire propre à une cible. `poste` porte toujours le LIBELLÉ affiché (texte libre
 * historique, voir normaliserPoste). Depuis le 09/12/2026, `cible` dit ce qu'il désigne — un
 * membre, un poste, un service ou un rôle — et `cibleId` l'identifiant du membre ou du service.
 * Sans `cible`, la règle garde son comportement d'avant : comparée au poste, puis au rôle.
 */
export type CibleFenetre = "membre" | "poste" | "service" | "role";
export interface RegleFenetrePoste {
  poste: string; ouverture: number; fermeture: number; samedi: boolean;
  cible?: CibleFenetre; cibleId?: string;
}

/** Ce qu'il faut savoir d'un membre pour lui trouver sa règle. */
export interface MembreFenetre { poste?: string | null; role?: string | null; membreId?: string | null; serviceId?: string | null }

/** Clé d'unicité d'une règle : deux règles de même clé se disputeraient la priorité. */
export function cleRegle(r: RegleFenetrePoste): string {
  if (r.cible === "membre" || r.cible === "service") return `${r.cible}:${r.cibleId ?? normaliserPoste(r.poste)}`;
  return `${r.cible === "role" ? "role" : "poste"}:${normaliserPoste(r.poste)}`;
}

/**
 * L'index de la règle qui s'applique à un membre, ou -1. Du plus précis au plus large :
 * MEMBRE, puis POSTE, puis SERVICE, puis RÔLE. Une règle historique (sans `cible`) compte comme
 * poste ET comme rôle, à ces deux rangs — exactement son comportement d'avant.
 */
export function regleApplicable(m: MembreFenetre, regles: RegleFenetrePoste[]): number {
  const poste = normaliserPoste(m.poste);
  const libelleRole = normaliserPoste(m.role ? (LIBELLE as Record<string, string>)[m.role] : "");
  const rangs: ((r: RegleFenetrePoste) => boolean)[] = [
    (r) => r.cible === "membre" && !!m.membreId && r.cibleId === m.membreId,
    (r) => (r.cible === "poste" || !r.cible) && !!poste && normaliserPoste(r.poste) === poste,
    (r) => r.cible === "service" && !!m.serviceId && r.cibleId === m.serviceId,
    (r) => (r.cible === "role" || !r.cible) && !!libelleRole && normaliserPoste(r.poste) === libelleRole,
  ];
  for (const correspond of rangs) {
    const i = regles.findIndex(correspond);
    if (i >= 0) return i;
  }
  return -1;
}

// `users.poste` est un texte libre saisi à la main, sans référentiel : deux saisies comme
// "Agent d'accueil" et "agent d’accueil" (apostrophe typographique) doivent désigner la même
// règle. On normalise donc avant toute comparaison plutôt que d'imposer une liste fermée de postes.
export function normaliserPoste(s: string | undefined | null): string {
  if (!s) return "";
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // accents retirés (décomposés par normalize("NFD") ci-dessus)
    .replace(/’/g, "'") // apostrophe typographique -> apostrophe droite
    .replace(/\s+/g, " ") // espaces multiples réduits à un seul
    .trim();
}

// La fenêtre applicable à un membre : la règle de son POSTE si elle existe, sinon celle de son RÔLE,
// sinon la fenêtre générale. Un poste ou un rôle vide ne correspond à aucune règle (§2.3 de la fiche).
//
// Le rôle est accepté depuis le 09/12/2026 : le propriétaire cherchait « Chef d'équipe » pour décaler
// son créneau, et ne le trouvait pas. C'est un RÔLE (`chef_equipe`), pas un poste — et 59 membres
// actifs sur 82 n'ont aucun poste renseigné, donc aucune règle de poste ne pouvait les viser. Une
// règle désigne toujours un texte (`RegleFenetrePoste.poste`) : il est comparé au poste du membre,
// puis au LIBELLÉ de son rôle. Le poste prime : il est plus précis.
export function fenetrePour(
  poste: string | undefined | null, defaut: Fenetre, regles: RegleFenetrePoste[],
  role?: string | null, extra?: { membreId?: string | null; serviceId?: string | null },
): Fenetre {
  const i = regleApplicable({ poste, role, ...extra }, regles);
  const regle = i >= 0 ? regles[i] : undefined;
  return regle ? { ouverture: regle.ouverture, fermeture: regle.fermeture, samedi: regle.samedi } : defaut;
}

// Point d'entrée UNIQUE de la décision fenêtre + dispense : toute la précédence du §2.1 (le
// niveau prime sur toute règle de poste) vit ICI, pour qu'un futur appelant ne puisse pas, par
// erreur, évaluer la fenêtre de poste avant la dispense de niveau.
export function evaluerFenetre(
  d: Date,
  membre: { niveau: number } & MembreFenetre,
  reglage: { defaut: Fenetre; regles: RegleFenetrePoste[] },
): { dispense: boolean; fenetre: Fenetre; horsFenetre: boolean } {
  const fenetre = fenetrePour(membre.poste, reglage.defaut, reglage.regles, membre.role,
    { membreId: membre.membreId, serviceId: membre.serviceId });
  if (dispenseDeFenetre(membre.niveau)) return { dispense: true, fenetre, horsFenetre: false };
  return { dispense: false, fenetre, horsFenetre: !estDansFenetre(d, fenetre) };
}

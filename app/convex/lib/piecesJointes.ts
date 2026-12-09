// Pièces jointes des comptes rendus — demandées par le propriétaire le 09/12/2026.
//
// Arbitrages du même jour : photos, PDF, Word et Excel ; 5 fichiers de 10 Mo au plus par compte
// rendu. Elles suivent les règles du texte : l'auteur seul les ajoute ou les retire, jusqu'à la
// validation par la hiérarchie, après quoi elles sont figées avec le compte rendu.
//
// PUR : aucun import serveur. Le serveur applique ces règles à la taille et au type RÉELLEMENT
// stockés (`_storage`), jamais à ceux que l'écran déclare.

export const MAX_PIECES_JOINTES = 5;
export const TAILLE_MAX_PIECE = 10 * 1024 * 1024; // 10 Mo

/** Types acceptés, par extension — la seule information fiable côté navigateur ET serveur. */
export const TYPES_PIECES: Record<string, string[]> = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"],
  pdf: ["pdf"],
  word: ["doc", "docx", "odt", "rtf"],
  excel: ["xls", "xlsx", "ods", "csv"],
};
const EXTENSIONS = new Set(Object.values(TYPES_PIECES).flat());

/** `accept` du champ fichier de l'écran. */
export const ACCEPT_PIECES = [...EXTENSIONS].map((e) => "." + e).join(",");

export const extensionDe = (nom: string) => (/\.([A-Za-z0-9]+)$/.exec(nom.trim())?.[1] ?? "").toLowerCase();

export function famillePiece(nom: string): keyof typeof TYPES_PIECES | null {
  const ext = extensionDe(nom);
  for (const [famille, liste] of Object.entries(TYPES_PIECES)) if (liste.includes(ext)) return famille as keyof typeof TYPES_PIECES;
  return null;
}

export const tailleLisible = (octets: number) =>
  octets < 1024 * 1024 ? `${Math.max(1, Math.round(octets / 1024))} Ko` : `${(octets / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;

/**
 * Motif de refus d'une pièce, ou `null` si elle est acceptable. `dejaJointes` compte les pièces
 * déjà portées par le compte rendu (le plafond porte sur le total).
 */
export function refusPieceJointe(p: { nom: string; taille: number }, dejaJointes: number): string | null {
  if (!p.nom.trim()) return "Fichier sans nom.";
  if (!famillePiece(p.nom)) return `« ${p.nom} » : format non accepté (photos, PDF, Word ou Excel).`;
  if (!(p.taille > 0)) return `« ${p.nom} » est vide.`;
  if (p.taille > TAILLE_MAX_PIECE) return `« ${p.nom} » pèse ${tailleLisible(p.taille)} : 10 Mo au plus par fichier.`;
  if (dejaJointes >= MAX_PIECES_JOINTES) return `${MAX_PIECES_JOINTES} pièces jointes au plus par compte rendu.`;
  return null;
}

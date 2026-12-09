// Pièces jointes des comptes rendus : `npm run test:piecesJointes`
import { ACCEPT_PIECES, MAX_PIECES_JOINTES, TAILLE_MAX_PIECE, famillePiece, refusPieceJointe, tailleLisible } from "../convex/lib/piecesJointes.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => {
  if (cond) console.log("  ok  " + nom);
  else { console.error("  KO  " + nom, d ?? ""); echecs++; }
};
const Mo = 1024 * 1024;

check("photo de téléphone acceptée", refusPieceJointe({ nom: "IMG_2041.JPG", taille: 3 * Mo }, 0) === null);
check("photo iPhone (HEIC) acceptée", famillePiece("photo.heic") === "image");
check("PDF accepté", famillePiece("releve.pdf") === "pdf");
check("Word accepté", famillePiece("rapport.docx") === "word" && famillePiece("ancien.doc") === "word");
check("Excel accepté", famillePiece("stock.xlsx") === "excel" && famillePiece("export.csv") === "excel");
check("exécutable refusé", refusPieceJointe({ nom: "setup.exe", taille: Mo }, 0)?.includes("format non accepté") === true);
check("fichier sans extension refusé", refusPieceJointe({ nom: "notes", taille: Mo }, 0) !== null);
check("10 Mo pile : accepté", refusPieceJointe({ nom: "a.pdf", taille: TAILLE_MAX_PIECE }, 0) === null);
check("10 Mo + 1 octet : refusé, avec la taille dans le motif",
  refusPieceJointe({ nom: "lourd.pdf", taille: TAILLE_MAX_PIECE + 1 }, 0)?.includes("10 Mo au plus") === true);
check("fichier vide refusé", refusPieceJointe({ nom: "a.pdf", taille: 0 }, 0) !== null);
check("4 déjà jointes : la 5e passe", refusPieceJointe({ nom: "a.pdf", taille: Mo }, MAX_PIECES_JOINTES - 1) === null);
check("5 déjà jointes : la 6e est refusée", refusPieceJointe({ nom: "a.pdf", taille: Mo }, MAX_PIECES_JOINTES)?.includes("au plus") === true);
check("l'attribut accept du champ couvre les quatre familles",
  [".jpg", ".pdf", ".docx", ".xlsx"].every((e) => ACCEPT_PIECES.split(",").includes(e)));
check("tailles lisibles", tailleLisible(2048) === "2 Ko" && tailleLisible(3.5 * Mo) === "3,5 Mo");

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

// Brouillon local du récapitulatif des salaires : `npm run test:brouillonRecap`
import {
  cleBrouillonRecap, ecrireBrouillonRecap, effacerBrouillonRecap, lireBrouillonRecap, nettoyerLignes,
} from "../src/lib/brouillonRecap.ts";
import { PEREMPTION_BROUILLON_MS } from "../src/lib/brouillonLocal.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => {
  if (cond) console.log("  ok  " + nom);
  else { console.error("  KO  " + nom, d ?? ""); echecs++; }
};
const memoire = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

const ls = memoire();
const T = 1_000_000;
ecrireBrouillonRecap("e1", "2026-12", { "emp:SGC": { transport: 4000 } }, T, ls);
check("relu à l'identique", lireBrouillonRecap("e1", "2026-12", T + 1, ls)?.lignes["emp:SGC"]?.transport === 4000);
check("une autre PÉRIODE ne le voit pas", lireBrouillonRecap("e1", "2026-11", T + 1, ls) === null);
check("une autre SOCIÉTÉ ne le voit pas", lireBrouillonRecap("e2", "2026-12", T + 1, ls) === null);
check("périmé après 72 h, et purgé",
  lireBrouillonRecap("e1", "2026-12", T + PEREMPTION_BROUILLON_MS + 1, ls) === null && !ls.m.has(cleBrouillonRecap("e1", "2026-12")));

ecrireBrouillonRecap("e1", "2026-12", { "a:SGC": { transport: 1 } }, T, ls);
ecrireBrouillonRecap("e1", "2026-12", {}, T, ls);
check("plus rien en attente → la clé disparaît", !ls.m.has(cleBrouillonRecap("e1", "2026-12")));

ls.setItem(cleBrouillonRecap("e1", "2026-12"), "{pas du json");
check("JSON corrompu → pas de brouillon, et purgé", lireBrouillonRecap("e1", "2026-12", T, ls) === null && !ls.m.has(cleBrouillonRecap("e1", "2026-12")));

check("les valeurs non numériques sont écartées",
  JSON.stringify(nettoyerLignes({ a: { x: 1, y: NaN as any, z: "3" as any }, b: {} })) === JSON.stringify({ a: { x: 1 } }));

ecrireBrouillonRecap("e1", "2026-12", { "a:SGC": { transport: 1 } }, T, ls);
effacerBrouillonRecap("e1", "2026-12", ls);
check("effacer retire la clé", !ls.m.has(cleBrouillonRecap("e1", "2026-12")));

const casse = { getItem: () => { throw new Error("refusé"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("x"); } };
let leve = false;
try { ecrireBrouillonRecap("e1", "p", { a: { x: 1 } }, T, casse as any); lireBrouillonRecap("e1", "p", T, casse as any); effacerBrouillonRecap("e1", "p", casse as any); } catch { leve = true; }
check("un stockage qui refuse ne fait jamais planter la saisie", !leve);
check("sans stockage du tout → pas de brouillon", lireBrouillonRecap("e1", "p", T, null) === null);

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

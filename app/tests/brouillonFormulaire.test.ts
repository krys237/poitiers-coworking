// Brouillon local d'un formulaire : `npm run test:brouillonFormulaire`
import {
  cleFormulaire, ecrireBrouillonFormulaire, effacerBrouillonFormulaire, lireBrouillonFormulaire,
} from "../src/lib/brouillonFormulaire.ts";
import { PEREMPTION_BROUILLON_MS } from "../src/lib/brouillonLocal.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => {
  if (cond) console.log("  ok  " + nom);
  else { console.error("  KO  " + nom, d ?? ""); echecs++; }
};
const m = new Map<string, string>();
const ls = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
const T = 5_000_000;
const vierge = { medecin: "", actes: 0, lignes: [] as { d: string }[] };

ecrireBrouillonFormulaire("primes:e1:2026-12:nouvelle", { ...vierge, medecin: "Dr X", lignes: [{ d: "gants" }] }, vierge, T, ls);
const lu = lireBrouillonFormulaire<typeof vierge>("primes:e1:2026-12:nouvelle", T + 1, ls);
check("relu à l'identique, lignes comprises", lu?.valeur.medecin === "Dr X" && lu?.valeur.lignes[0].d === "gants", lu);
check("une autre clé ne le voit pas", lireBrouillonFormulaire("primes:e1:2026-11:nouvelle", T, ls) === null);
ecrireBrouillonFormulaire("primes:e1:2026-12:nouvelle", vierge, vierge, T, ls);
check("revenu à l'état de départ → plus de brouillon", !m.has(cleFormulaire("primes:e1:2026-12:nouvelle")));
ecrireBrouillonFormulaire("k", { ...vierge, actes: 3 }, vierge, T, ls);
check("périmé après 72 h, et purgé", lireBrouillonFormulaire("k", T + PEREMPTION_BROUILLON_MS + 1, ls) === null && !m.has(cleFormulaire("k")));
m.set(cleFormulaire("k"), "{cassé");
check("JSON corrompu → rien, et purgé", lireBrouillonFormulaire("k", T, ls) === null && !m.has(cleFormulaire("k")));
ecrireBrouillonFormulaire("k", { ...vierge, actes: 3 }, vierge, T, ls);
effacerBrouillonFormulaire("k", ls);
check("effacer retire la clé", !m.has(cleFormulaire("k")));
const casse = { getItem: () => { throw 1; }, setItem: () => { throw 1; }, removeItem: () => { throw 1; } } as any;
let leve = false;
try { ecrireBrouillonFormulaire("k", { a: 1 }, {}, T, casse); lireBrouillonFormulaire("k", T, casse); effacerBrouillonFormulaire("k", casse); } catch { leve = true; }
check("un stockage qui refuse ne fait jamais planter la saisie", !leve);

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

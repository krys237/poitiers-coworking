// Tests de la sécurité et de la forme de l'API d'export : `npm run test:api`.
import { comparaisonConstante, dateValide, parseEntites, reponseApi, ENTITES } from "../convex/lib/apiSecurite.ts";
import { BLOCS, SOLDES } from "../convex/lib/tresorerie.ts";

let echecs = 0;
const check = (nom: string, cond: boolean, d?: unknown) => { if (cond) console.log(`  ok  ${nom}`); else { console.error(`  KO  ${nom}`, d ?? ""); echecs++; } };

check("comparaison : égal", comparaisonConstante("abc123", "abc123"));
check("comparaison : différent même longueur", !comparaisonConstante("abc123", "abc124"));
check("comparaison : longueurs différentes", !comparaisonConstante("abc", "abc1"));
check("comparaison : vide vs non vide", !comparaisonConstante("", "x") && comparaisonConstante("", ""));
check("dateValide", dateValide("2026-09-07") && !dateValide("2026-13-01") && !dateValide("2026-02-30") && !dateValide("hier"));
// Dérivé de BLOCS, et non figé à un nombre : l'API doit exposer CHAQUE caisse, y compris celles
// ajoutées plus tard — sinon une entité devient silencieusement inexportable.
check("une entité par caisse", ENTITES.length === BLOCS.length && ENTITES.includes("poitiers"), { api: ENTITES.length, blocs: BLOCS.length });
check("les deux biodiagnostics sont exportables séparément",
  ENTITES.includes("biodiagnostic") && ENTITES.includes("biodiagnostic_advens"), ENTITES);
const p1 = parseEntites(null); check("entités absentes = toutes", p1.ok && p1.entites.length === BLOCS.length);
const p2 = parseEntites("poitiers,AUTRES"); check("entités : liste, casse ignorée", p2.ok && p2.entites.join() === "poitiers,autres", p2);
check("« lilas » n'est plus exportable depuis son retrait du 02/12/2026", !parseEntites("lilas").ok, parseEntites("lilas"));
const p3 = parseEntites("poitiers,foo"); check("entité inconnue → erreur", !p3.ok && /foo/.test((p3 as any).erreur));

const j = { date: "2026-09-07", periode: "2026-09", cloture: false, recetteTotale: 999,
  mouvements: { poitiers: { especes: 100000, cheque: 50000, retrait: 20000 }, carte_visa: { depot: 30000 } },
  soldesOuverture: { poitiers_f3: 1000000, carte_visa: 500000 }, soldes: { poitiers_f3: 1130000, carte_visa: 530000 } };
const r = reponseApi(j, ["poitiers"]);
check("réponse : entrées/retraits/net Poitiers", (r.entites as any).poitiers.entrees === 150000 && (r.entites as any).poitiers.retraits === 20000 && (r.entites as any).poitiers.net === 130000, r.entites);
check("réponse : soldes filtrés sur l'entité", "poitiers_f3" in r.soldes && !("carte_visa" in r.soldes), r.soldes);
check("réponse : recette recalculée pour un sous-ensemble", r.recetteTotale === 150000, r.recetteTotale);
const rt = reponseApi(j, [...ENTITES]);
check("réponse : toutes entités → recette totale d'origine, et TOUS les soldes",
  rt.recetteTotale === 999 && Object.keys(rt.soldes).length === SOLDES.length,
  { recette: rt.recetteTotale, rendus: Object.keys(rt.soldes).length, attendus: SOLDES.length });

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); } else console.log("\nTous les tests passent.");

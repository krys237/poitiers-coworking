// Honoraires des médecins : `npm run test:honoraires`.
// Vérifie le calcul contre les formules du classeur de la RH « TABLEAUX MEDECINS » et les
// arbitrages du 11/12/2026 (30 % d'espèces pour tous, labo non imposable, CCEI calculé).
import {
  calculerHonoraires, cleFactureParDefaut, compartimentsCoupon, figureALAttestation, messageCoupon, nomFichierCoupon, controlerHonoraires, finDeMois, ligneAttestation,
  numeroFacture, repartition, tauxEffectifHonoraires, totaliser, type FicheHonoraires,
} from "../convex/lib/honorairesMedecins.ts";

let echecs = 0;
const verifie = (nom: string, ok: boolean, d?: unknown) => {
  if (ok) console.log(`  ✔ ${nom}`); else { echecs++; console.error(`  ✘ ${nom}`, d ?? ""); }
};

const fiche = (p: Partial<FicheHonoraires> = {}): FicheHonoraires => ({
  nom: "DR AMBANI MBOUDOU ROSE", niu: "P038913439937K", tauxBase: 5,
  reglement: "societe", payeur: "SOFINA", chequeCcei: true, ...p,
});
const SAISIE0 = { assurance: 0, especes: 0, scanner: 0, labo: 0, commission: 0, dette: 0 };
const saisie = { assurance: 1_000_000, especes: 500_000, scanner: 200_000, labo: 100_000, commission: 0, dette: 50_000 };

console.log("Calcul (tableau de calcul et coupon)");
{
  const c = calculerHonoraires(fiche(), saisie);
  verifie("30 % des espèces imposables : 150 000", c.partEspeces === 150_000);
  verifie("part imposable = assurance + 30 % espèces + scanner (labo exclu) = 1 350 000", c.imposable === 1_350_000, c.imposable);
  verifie("impôt principal 5 % = 67 500, CAC 10 % = 6 750", c.impotPrincipal === 67_500 && c.cac === 6_750, c);
  verifie("impôt = 5,5 % de la part imposable = 74 250", c.impot === 74_250);
  verifie("revenu total = 1 800 000 (labo compris)", c.revenuTotal === 1_800_000);
  verifie("net = revenu − impôt − dette = 1 675 750", c.net === 1_675_750, c.net);
  verifie("taux effectifs 0 / 5,5 / 11", tauxEffectifHonoraires(0) === 0 && tauxEffectifHonoraires(5) === 5.5 && tauxEffectifHonoraires(10) === 11);
  const c10 = calculerHonoraires(fiche({ tauxBase: 10 }), saisie);
  verifie("médecin à 10 % : impôt = 11 % de 1 350 000 = 148 500", c10.impot === 148_500, c10.impot);
  const c0 = calculerHonoraires(fiche({ tauxBase: 0 }), saisie);
  verifie("médecin exonéré (GAMGNE, FOGANG, MVOGO, MEKONGSO) : aucun impôt", c0.impot === 0 && c0.net === 1_750_000);
  const cl = calculerHonoraires(fiche(), { ...saisie, assurance: 0, especes: 0, scanner: 0 });
  verifie("labo seul : rien d'imposable", cl.imposable === 0 && cl.impot === 0);
}

console.log("Répartition du paiement (bas du coupon et feuille de répartition)");
{
  const f = fiche();
  const c = calculerHonoraires(f, saisie);
  const r = repartition(f, c);
  verifie("chèque CCEI = part imposable − impôt = 1 275 750", r.ccei === 1_275_750, r);
  verifie("SOFINA règle le reste = 400 000", r.sofina === 400_000 && r.sesame === 0, r);
  verifie("total = net", r.total === c.net && r.ccei + r.sofina === r.total);
  const rs = repartition(fiche({ payeur: "SESAME" }), c);
  verifie("payeur SESAME : le reste va à SESAME", rs.sesame === 400_000 && rs.sofina === 0);
  const sansCcei = repartition(fiche({ chequeCcei: false }), c);
  verifie("sans chèque CCEI : tout par la société", sansCcei.ccei === 0 && sansCcei.sofina === c.net);
  const momo = repartition(fiche({ reglement: "momo", payeur: undefined }), c);
  verifie("externe ou prescripteur : tout par OM/MoMo", momo.momo === c.net && momo.ccei === 0);
  const grosseDette = calculerHonoraires(f, { ...saisie, dette: 1_700_000 });
  const rd = repartition(f, grosseDette);
  verifie("dette qui entame la part imposable : CCEI plafonné au net", rd.ccei === grosseDette.net && rd.sofina === 0, rd);
}

console.log("Attestation de retenues");
{
  const f = fiche();
  const c = calculerHonoraires(f, saisie);
  const a = ligneAttestation("2026-11", f, c);
  verifie("n° de facture « 11/AMBANI/2026 »", a.numeroFacture === "11/AMBANI/2026", a.numeroFacture);
  verifie("date de facture = fin du mois", a.dateFacture === "2026-11-30" && finDeMois("2027-02") === "2027-02-28");
  verifie("base retenue + CAC = total retenue", a.baseRetenue + a.cac === a.totalRetenue && a.totalRetenue === c.impot);
  verifie("net à payer de l'attestation = chèque CCEI (relevé bancaire = déclaration)", a.netAPayer === repartition(f, c).ccei);
  verifie("clé de facture : titres ignorés, accents retirés",
    cleFactureParDefaut("MME FOGANG NGUEDJIO") === "FOGANG" && cleFactureParDefaut("M. MVOGO") === "MVOGO" && cleFactureParDefaut("Dr Éboa") === "EBOA");
  verifie("attestation : médecins réglés par la société seulement",
    figureALAttestation({ reglement: "societe", categorie: "médecin" }) && !figureALAttestation({ reglement: "societe", categorie: "commission" })
    && !figureALAttestation({ reglement: "momo", categorie: "externe" }));
  verifie("clé de facture saisie sur la fiche", numeroFacture("2026-11", { nom: "DR TEKO DEDE", cleFacture: "nana judicael" }) === "11/NANA JUDICAEL/2026");
}

console.log("Contrôles et totaux");
{
  const lignes = [
    { fiche: fiche({ niu: "" }), calcul: calculerHonoraires(fiche(), saisie) },
    { fiche: fiche({ nom: "DR AMBANI JUNIOR", payeur: undefined }), calcul: calculerHonoraires(fiche(), { ...saisie, dette: 5_000_000 }) },
  ];
  const an = controlerHonoraires(lignes);
  verifie("NIU manquant signalé", an.some((x) => /NIU/.test(x.motif)));
  verifie("net négatif signalé", an.some((x) => /négatif/.test(x.motif)));
  verifie("société payeuse manquante signalée", an.some((x) => /payeuse/.test(x.motif)));
  verifie("deux « AMBANI » : n° de facture en double signalé", an.some((x) => /n° de facture/.test(x.motif)));
  const f = fiche(); const c = calculerHonoraires(f, saisie);
  const t = totaliser([{ calcul: c, repartition: repartition(f, c) }, { calcul: c, repartition: repartition(f, c) }]);
  verifie("totaux cumulés", t.impot === 148_500 && t.ccei === 2_551_500 && t.medecins === 2, t);
}

console.log("Coupon en compartiments (modèle de la RH)");
{
  const f = fiche();
  const c = calculerHonoraires(f, saisie);
  const k = compartimentsCoupon(c, repartition(f, c), f);
  verifie("revenu mensuel : État · Scanner · Labo assurance, chacun à part",
    k.revenuMensuel.map((x) => x.libelle).join("|") === "État|Scanner|Labo assurance"
    && k.revenuMensuel[0].montant === 1_500_000 && k.revenuMensuel[1].montant === 200_000 && k.revenuMensuel[2].montant === 100_000, k.revenuMensuel);
  verifie("total du revenu = somme des compartiments", k.totalRevenu === 1_800_000);
  verifie("détail : toujours les 4 lignes de base", k.detail.length === 4 && k.totalDetail.imposable === 1_350_000);
  verifie("reste à payer et règlement (CCEI puis SOFINA)",
    k.resteAPayer === 1_675_750 && k.reglement.map((r) => r.libelle).join("|") === "Chèque CCEI|SOFINA");
  const sansScanner = compartimentsCoupon(calculerHonoraires(f, { ...saisie, scanner: 0 }), repartition(f, calculerHonoraires(f, { ...saisie, scanner: 0 })), f);
  verifie("scanner à zéro : la case reste (même grille chaque mois)", sansScanner.revenuMensuel.length === 3 && sansScanner.detail.length === 4);
  const comm = calculerHonoraires(f, { ...SAISIE0, commission: 250_000 });
  verifie("commission : compartiment et ligne de détail ajoutés",
    compartimentsCoupon(comm, repartition(f, comm), f).revenuMensuel.some((x) => x.libelle === "Commission"));
  verifie("nom du fichier", nomFichierCoupon("2026-11", f) === "Coupon-honoraires_AMBANI_2026-11.pdf");
  verifie("message d'envoi : mois et reste à payer", /novembre 2026/.test(messageCoupon("2026-11", f.nom, c.net, "POLYCLINIQUE")) && /1 675 750 FCFA/.test(messageCoupon("2026-11", f.nom, c.net, "X")));
}

if (echecs) { console.error(`\n${echecs} test(s) en échec`); process.exit(1); }
else console.log("\nTous les tests passent.");

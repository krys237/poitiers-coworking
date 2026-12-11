"use node";
// Coupons d'honoraires des médecins : PDF (pdf-lib) et envoi par WhatsApp ou e-mail (11/12/2026).
//
// La mise en page suit le coupon de la RH, en compartiments « pour ne pas perdre les médecins » :
//   1. REVENU MENSUEL — État · Scanner · Labo assurance · Total, chacun à part ;
//   2. DÉTAIL DE L'IMPÔT — montant, part imposable, impôt principal, CAC ;
//   3. RESTE À PAYER — revenu − impôt − dette ;
//   4. RÈGLEMENT — chèque CCEI, SESAME ou SOFINA, OM/MoMo.
// Les montants viennent de `lib/honorairesMedecins.compartimentsCoupon` : le PDF ne calcule rien.
//
// Envoi : mêmes canaux et mêmes interrupteurs que le courrier de paie (Paramètres → envoi réel),
// sinon simulation tracée — un coupon ne part jamais « par accident » au déploiement.
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from "pdf-lib";
import { compartimentsCoupon, messageCoupon, moisLisible, nomFichierCoupon } from "./lib/honorairesMedecins";
import { modeDocument, clesDocumentDeLEnvironnement } from "./lib/transportDocument";
import { envoyerWhatsapp } from "./paiePdf";

const clean = (s: string) => (s ?? "").normalize("NFC").replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[   ]/g, " ").replace(/[«»]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const fmt = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");

// A5 portrait : la taille d'un coupon, lisible sur un téléphone.
const W = 419.53, H = 595.28, M = 26, IW = W - 2 * M;
const INK = rgb(0.06, 0.09, 0.16), GRIS = rgb(0.357, 0.408, 0.376), FILET = rgb(0.541, 0.588, 0.553);
const SCEAU = rgb(0, 0.467, 0.714), SCEAU_CLAIR = rgb(0.792, 0.941, 0.973), BANDE = rgb(0.918, 0.953, 0.973);
const WHITE = rgb(1, 1, 1), CARMIN = rgb(0.62, 0.169, 0.125);

type Ligne = {
  fiche: { nom: string; niu?: string; tauxBase: number; payeur?: "SESAME" | "SOFINA"; cleFacture?: string };
  calcul: any; repartition: any;
};
type Societe = { nom: string; adresse: string; niu: string; telephone: string };

async function dessinerCoupon(doc: PDFDocument, l: Ligne, periode: string, societe: Societe, valide: boolean) {
  const page: PDFPage = doc.addPage([W, H]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.CourierBold);
  const c = compartimentsCoupon(l.calcul, l.repartition, l.fiche);
  let y = H - M;
  const txt = (s: string, x: number, ty: number, size: number, f: PDFFont, color = INK, align: "l" | "c" | "r" = "l", w = 0) => {
    const t = clean(s); const tw = f.widthOfTextAtSize(t, size);
    page.drawText(t, { x: align === "r" ? x + w - tw : align === "c" ? x + (w - tw) / 2 : x, y: ty, size, font: f, color });
  };
  const cadre = (x: number, top: number, w: number, h: number, fond?: ReturnType<typeof rgb>) => {
    page.drawRectangle({ x, y: top - h, width: w, height: h, color: fond, borderColor: FILET, borderWidth: 0.5 });
  };
  const titreSection = (t: string) => { txt(t, M, y - 9, 7.5, bold, SCEAU); y -= 13; };

  if (!valide) page.drawText("PROVISOIRE", { x: 70, y: H / 2 - 40, size: 48, font: bold, color: CARMIN, opacity: 0.07, rotate: { type: "degrees", angle: 28 } as any });

  // En-tête : la société, puis le médecin et le mois.
  txt(societe.nom, M, y - 11, 11, bold, SCEAU);
  const coord = [societe.adresse, societe.niu ? `NIU ${societe.niu}` : "", societe.telephone].filter(Boolean).join(" · ");
  if (coord) txt(coord, M, y - 22, 6.5, font, GRIS);
  txt("COUPON HONORAIRES", M, y - 11, 9, bold, INK, "r", IW);
  txt(moisLisible(periode).toUpperCase(), M, y - 22, 8, font, GRIS, "r", IW);
  y -= 28;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.5, color: SCEAU });
  y -= 8;
  // Le nom sur sa propre ligne, réduit s'il le faut : les noms complets dépassent souvent 40 signes.
  cadre(M, y, IW, 36, BANDE);
  txt("DÉTAIL RÈGLEMENT", M + 6, y - 9, 6.5, font, GRIS);
  let taille = 9.5;
  while (taille > 6.5 && bold.widthOfTextAtSize(clean(l.fiche.nom), taille) > IW - 12) taille -= 0.5;
  txt(l.fiche.nom, M + 6, y - 20, taille, bold);
  const infos = [l.fiche.niu ? `NIU ${l.fiche.niu}` : "NIU à renseigner", l.fiche.tauxBase ? `taux ${l.fiche.tauxBase} % + CAC` : "exonéré"].join(" · ");
  txt(infos, M + 6, y - 31, 7, font, GRIS);
  y -= 44;

  // 1. Revenu mensuel — les compartiments que le médecin reconnaît.
  titreSection("1. REVENU MENSUEL");
  const cases = [...c.revenuMensuel, { libelle: "Total", montant: c.totalRevenu }];
  const cw = IW / cases.length, ch = 34;
  cases.forEach((k, i) => {
    const total = i === cases.length - 1;
    cadre(M + i * cw, y, cw, ch, total ? SCEAU : undefined);
    txt(k.libelle.toUpperCase(), M + i * cw, y - 10, 6.5, total ? bold : font, total ? SCEAU_CLAIR : GRIS, "c", cw);
    txt(fmt(k.montant), M + i * cw, y - 26, 10.5, mono, total ? WHITE : INK, "c", cw);
  });
  y -= ch + 10;

  // 2. Détail de l'impôt.
  titreSection("2. DÉTAIL DE L'IMPÔT");
  const cols = [IW * 0.36, IW * 0.16, IW * 0.16, IW * 0.18, IW * 0.14];
  const entetes = ["Libellé", "Montant", "Part imposable", l.fiche.tauxBase ? `Impôt ${l.fiche.tauxBase} %` : "Impôt", "CAC 10 %"];
  const ligneTab = (vals: string[], o: { gras?: boolean; fond?: ReturnType<typeof rgb>; entete?: boolean } = {}) => {
    const h = 14; let x = M;
    vals.forEach((val, i) => {
      cadre(x, y, cols[i], h, o.fond);
      const f = o.entete ? bold : o.gras ? bold : i ? mono : font;
      txt(val, x + 4, y - 10, o.entete ? 6.5 : 7.5, f, o.entete ? GRIS : INK, i ? "r" : "l", cols[i] - 8);
      x += cols[i];
    });
    y -= h;
  };
  ligneTab(entetes, { entete: true, fond: BANDE });
  for (const d of c.detail) ligneTab([d.libelle, fmt(d.montant), fmt(d.imposable), fmt(d.impotPrincipal), fmt(d.cac)]);
  const t = c.totalDetail;
  ligneTab(["TOTAL", fmt(t.montant), fmt(t.imposable), fmt(t.impotPrincipal), fmt(t.cac)], { gras: true, fond: BANDE });
  y -= 10;

  // 3. Reste à payer.
  titreSection("3. RESTE À PAYER");
  const kv = (k: string, val: string, fort = false) => {
    cadre(M, y, IW, 15, fort ? SCEAU : undefined);
    txt(k, M + 6, y - 10.5, 7.5, fort ? bold : font, fort ? WHITE : INK);
    txt(val, M, y - 10.5, fort ? 9.5 : 8, mono, fort ? WHITE : INK, "r", IW - 6);
    y -= 15;
  };
  kv("Revenu du mois", fmt(c.totalRevenu));
  kv("Impôt à retenir", `- ${fmt(c.impot)}`);
  kv("Dette / acompte", `- ${fmt(c.dette)}`);
  kv("RESTE À PAYER (revenu - impôt - dette)", `${fmt(c.resteAPayer)} FCFA`, true);
  y -= 10;

  // 4. Règlement.
  titreSection("4. RÈGLEMENT");
  const rw = IW / c.reglement.length;
  c.reglement.forEach((r, i) => {
    cadre(M + i * rw, y, rw, 30);
    txt(r.libelle.toUpperCase(), M + i * rw, y - 10, 6.5, bold, GRIS, "c", rw);
    txt(fmt(r.montant), M + i * rw, y - 23, 10, mono, INK, "c", rw);
  });
  y -= 40;

  // Mention d'état.
  page.drawRectangle({ x: M, y: y - 14, width: IW, height: 14, color: valide ? SCEAU_CLAIR : rgb(0.98, 0.9, 0.88), borderColor: valide ? SCEAU : CARMIN, borderWidth: 0.5 });
  txt(valide ? "COUPON VALIDE - mois clôturé" : "COUPON PROVISOIRE - le mois est encore ouvert", M, y - 10, 7.5, bold, valide ? SCEAU : CARMIN, "c", IW);
  txt(`${societe.nom} · ${periode}`, M, M - 12, 6, font, GRIS);
}

async function construire(lignes: Ligne[], periode: string, societe: Societe, valide: boolean) {
  const doc = await PDFDocument.create();
  for (const l of lignes) await dessinerCoupon(doc, l, periode, societe, valide);
  doc.setTitle(clean(lignes.length === 1 ? `Coupon honoraires - ${lignes[0].fiche.nom} - ${moisLisible(periode)}` : `Coupons honoraires - ${moisLisible(periode)}`));
  return await doc.save();
}

const versBuffer = (o: Uint8Array) => o.buffer.slice(o.byteOffset, o.byteOffset + o.byteLength) as ArrayBuffer;

/** PDF à télécharger : un coupon (un médecin) ou tous les coupons du mois, un par page. */
export const pdfCoupons = action({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), medecinIds: v.optional(v.array(v.id("medecins"))) },
  handler: async (ctx, args): Promise<{ pdf: ArrayBuffer; nomFichier: string; coupons: number }> => {
    const d: any = await ctx.runQuery(internal.honorairesMedecins.couponsPourEnvoi, args);
    if (!d.lignes.length) throw new ConvexError("Aucun honoraire saisi pour ce choix.");
    const octets = await construire(d.lignes, args.periode, d.societe, d.valide);
    const nomFichier = d.lignes.length === 1 ? nomFichierCoupon(args.periode, d.lignes[0].fiche) : `Coupons-honoraires_${args.periode}.pdf`;
    return { pdf: versBuffer(octets), nomFichier, coupons: d.lignes.length };
  },
});

type Bilan = { envoyes: number; simules: number; echecs: number; detail: { nom: string; canal: string; statut: string; erreur?: string }[] };

/** Envoi des coupons choisis, par WhatsApp et/ou e-mail, chacun à son destinataire. */
export const envoyerCoupons = action({
  args: {
    entiteId: v.optional(v.id("entites")), periode: v.string(), medecinIds: v.array(v.id("medecins")),
    canaux: v.array(v.union(v.literal("whatsapp"), v.literal("email"))),
  },
  handler: async (ctx, { canaux, ...args }): Promise<Bilan> => {
    if (!canaux.length) throw new ConvexError("Choisissez WhatsApp, e-mail, ou les deux.");
    const d: any = await ctx.runQuery(internal.honorairesMedecins.couponsPourEnvoi, { ...args, envoi: true });
    if (!d.lignes.length) throw new ConvexError("Aucun coupon à envoyer pour ce choix.");
    const reglages: { envoiReelActive: boolean; whatsappReelActive: boolean } = await ctx.runQuery(internal.parametres.reglagesInternes, {});
    const cleResend = process.env.RESEND_API_KEY;
    const modeMail: "reel" | "simulation" = cleResend && reglages.envoiReelActive ? "reel" : "simulation";
    const modeWa: "reel" | "simulation" = modeDocument(clesDocumentDeLEnvironnement(), reglages.whatsappReelActive).mode;
    const bilan: Bilan = { envoyes: 0, simules: 0, echecs: 0, detail: [] };

    for (const l of d.lignes) {
      const pdf = await construire([l], args.periode, d.societe, d.valide);
      const fichier = nomFichierCoupon(args.periode, l.fiche);
      const message = messageCoupon(args.periode, l.fiche.nom, l.calcul.net, d.societe.nom);
      for (const canal of canaux) {
        const dest: string | undefined = canal === "whatsapp" ? l.contact?.telephone : l.contact?.email;
        const mode = canal === "whatsapp" ? modeWa : modeMail;
        const noter = async (statut: "envoye" | "simule" | "echec", erreur?: string) => {
          await ctx.runMutation(internal.honorairesMedecins.noterEnvoi, {
            entiteId: args.entiteId, periode: args.periode, medecinId: l.medecinId as Id<"medecins">,
            canal, statut, mode: statut === "envoye" ? "reel" : mode, destinataire: dest, erreur,
          });
          bilan[statut === "envoye" ? "envoyes" : statut === "simule" ? "simules" : "echecs"]++;
          bilan.detail.push({ nom: l.fiche.nom, canal, statut, erreur });
        };
        if (!dest) { await noter("echec", canal === "whatsapp" ? "Numéro WhatsApp manquant sur la fiche" : "Adresse e-mail manquante sur la fiche"); continue; }
        if (mode !== "reel") { await noter("simule"); continue; }
        try {
          if (canal === "whatsapp") await envoyerWhatsapp(dest, pdf, fichier, message);
          else {
            const res = await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: { Authorization: `Bearer ${cleResend}`, "Content-Type": "application/json" },
              body: JSON.stringify({
                from: d.societe.emailExpediteur ?? "onboarding@resend.dev", to: [dest],
                subject: `Coupon d'honoraires — ${moisLisible(args.periode)}`,
                text: message, attachments: [{ filename: fichier, content: Buffer.from(pdf).toString("base64") }],
              }),
            });
            if (!res.ok) throw new ConvexError(`Resend ${res.status} : ${(await res.text()).slice(0, 200)}`);
          }
          await noter("envoye");
        } catch (e) {
          await noter("echec", (e as Error).message.slice(0, 300));
        }
      }
    }
    return bilan;
  },
});

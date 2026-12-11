"use node";
// Actions Node : génération des PDF de bulletins (pdf-lib) au format de référence (application PAIE du directeur),
// envoi du courrier de paie avec pièce jointe, archivage des PDF des mois clôturés dans le stockage Convex.
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { v, ConvexError } from "convex/values";
import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from "pdf-lib";
import { libellePeriode, nomFichierPdf } from "./lib/periode";
import { libellePeriodesConges } from "./lib/absences";
import { ligneVisibleSurBulletin } from "./lib/paie";
import { modeDocument, clesDocumentDeLEnvironnement } from "./lib/transportDocument";

// Les polices standard PDF n'encodent que Latin-1 : on remplace le reste (—, …, espaces fines…).
const clean = (s: string) => (s ?? "").normalize("NFC").replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[   ]/g, " ").replace(/[«»]/g, '"').replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const fmt = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const hex = (h?: string) => { const m = /^#?([0-9a-f]{6})$/i.exec(h ?? ""); const n = parseInt(m ? m[1] : "0f2a44", 16); return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };

interface BulletinPdfInput {
  bulletin: {
    nom: string; matricule: string; fonction?: string; adresse?: string; cnps?: string; niu?: string; categorie?: string; echelon?: string;
    departement?: string; dateDebut?: string; societe: string;
    brut: number; totalRetenues: number; net: number;
    lignesGain: { code: string; libelle: string; base: number; gain: number }[];
    cotisations: { code: string; libelle: string; base: number; taux: number; retenue: number; chargePatronale: number }[];
    // `Record<string, number>` décrivait le détail quand il ne portait que des montants. Depuis
    // R4 et R10 il porte aussi un booléen (`allocationLegale`) et un tableau de dates : les
    // champs non numériques sont donc déclarés à part, plutôt que d'élargir tout le reste à
    // `unknown` — ce qui obligerait à transtyper chaque montant lu.
    details?: Record<string, number> & {
      periodesConges?: { debut: string; fin: string; jours: number }[];
      allocationLegale?: boolean;
    };
    periodeDu?: string; periodeAu?: string; datePaiement?: string; valide?: boolean; valideLe?: string;
  };
  periode: string;
  entreprise: { nom: string; adresse?: string; couleurEntete?: string; filigrane?: string; niu?: string; numeroCnps?: string; responsableRH?: string };
  lettre?: string; // si présente : page 1 = lettre, page 2 = bulletin
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of clean(text).split("\n")) {
    if (!para.trim()) { out.push(""); continue; }
    let line = "";
    for (const word of para.split(/\s+/)) {
      const essai = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(essai, size) <= maxWidth) line = essai;
      else { if (line) out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}

const W = 595.28, H = 841.89, M = 36;
const INK = rgb(0.06, 0.09, 0.16), SOFT = rgb(0.2, 0.25, 0.33), WHITE = rgb(1, 1, 1);
// Charte des documents (documents.css) : sceau #0077b6, nuit #03045e, bande #eaf3f8, filet #8a968d, carmin #9e2b20.
const SCEAU = rgb(0, 0.467, 0.714), SCEAU_CLAIR = rgb(0.792, 0.941, 0.973), NUIT = rgb(0.012, 0.016, 0.369), BANDE = rgb(0.918, 0.953, 0.973);
const DOCFILET = rgb(0.541, 0.588, 0.553), GRIS = rgb(0.357, 0.408, 0.376), ZERO = rgb(0.604, 0.647, 0.694), APPUYE = rgb(0.957, 0.969, 0.949);
const CARMIN = rgb(0.62, 0.169, 0.125), CARMIN_CLAIR = rgb(0.996, 0.886, 0.886);

async function buildPdf(input: BulletinPdfInput): Promise<Uint8Array> {
  const { bulletin: b, periode, entreprise, lettre } = input;
  const d = b.details ?? {};
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const couleur = hex(entreprise.couleurEntete);

  const filigrane = (page: PDFPage) => {
    if (!entreprise.filigrane) return;
    const s = 60, txt = clean(entreprise.filigrane), w = bold.widthOfTextAtSize(txt, s);
    page.drawText(txt, { x: (W - w * 0.85) / 2, y: H / 2 - 40, size: s, font: bold, color: couleur, opacity: 0.06, rotate: { type: "degrees", angle: 30 } as any });
  };

  // ---------- Page lettre (optionnelle) ----------
  if (lettre) {
    const page = doc.addPage([W, H]);
    filigrane(page);
    page.drawText(clean(entreprise.nom), { x: M, y: H - 60, size: 15, font: bold, color: couleur });
    if (entreprise.adresse) page.drawText(clean(entreprise.adresse), { x: M, y: H - 74, size: 8.5, font, color: SOFT });
    const t = "COURRIER DE PAIE", tw = bold.widthOfTextAtSize(t, 12);
    page.drawText(t, { x: W - M - tw, y: H - 60, size: 12, font: bold, color: INK });
    const p = clean(libellePeriode(periode)), pw = font.widthOfTextAtSize(p, 9);
    page.drawText(p, { x: W - M - pw, y: H - 74, size: 9, font, color: SOFT });
    page.drawLine({ start: { x: M, y: H - 84 }, end: { x: W - M, y: H - 84 }, thickness: 2, color: couleur });
    let y = H - 120;
    for (const l of wrap(font, lettre, 11, W - 2 * M)) { if (l) page.drawText(l, { x: M, y, size: 11, font, color: INK }); y -= 17; }
  }

  // ---------- Page bulletin (refonte validée le 21/09/2026 : même feuille que BulletinCard.tsx) ----------
  const mono = await doc.embedFont(StandardFonts.Courier);
  const monoBold = await doc.embedFont(StandardFonts.CourierBold);
  const page = doc.addPage([W, H]);
  // Filigrane : PROVISOIRE tant que le mois est ouvert ; sinon celui de l'entreprise s'il existe.
  if (!b.valide) {
    const s = 56, txt = "PROVISOIRE", w = bold.widthOfTextAtSize(txt, s);
    page.drawText(txt, { x: (W - w * 0.9) / 2, y: H / 2 - 60, size: s, font: bold, color: CARMIN, opacity: 0.07, rotate: { type: "degrees", angle: 24 } as any });
  } else filigrane(page);

  const IW = W - 2 * M;
  let y = H - M; // bord supérieur courant (on descend)
  const row = (h: number) => { y -= h; };
  const txt = (s: string, x: number, ty: number, size: number, f: PDFFont, color = INK, align: "l" | "c" | "r" = "l", w = 0) => {
    const c = clean(s); const tw = f.widthOfTextAtSize(c, size);
    page.drawText(c, { x: align === "r" ? x + w - tw : align === "c" ? x + (w - tw) / 2 : x, y: ty, size, font: f, color });
  };
  const box = (x: number, top: number, w: number, h: number, fill?: ReturnType<typeof rgb>) => {
    if (fill) page.drawRectangle({ x, y: top - h, width: w, height: h, color: fill });
    page.drawRectangle({ x, y: top - h, width: w, height: h, borderColor: DOCFILET, borderWidth: 0.5 });
  };
  // Case « intitulé en capitales fines + valeur » (identité, temps, synthèse).
  const caseKV = (x: number, w: number, h: number, cle: string, val: string, o: { align?: "l" | "c"; f?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; fill?: ReturnType<typeof rgb>; cleColor?: ReturnType<typeof rgb> } = {}) => {
    box(x, y, w, h, o.fill);
    const pad = 5, al = o.align ?? "l";
    txt(cle.toUpperCase(), x + pad, y - 9, 6.5, font, o.cleColor ?? GRIS, al, w - 2 * pad);
    txt(val, x + pad, y - h + 6, o.size ?? 8.5, o.f ?? bold, o.color ?? INK, al, w - 2 * pad);
  };

  // 1. En-tête de document : émetteur à gauche, acte à droite, filet épais sceau.
  txt(entreprise.nom, M, y - 13, 13, bold, SCEAU);
  const coord = [entreprise.adresse ?? "", `NIU ${entreprise.niu || "-"} · N° CNPS ${entreprise.numeroCnps || "-"}`];
  coord.forEach((l, i) => txt(l, M, y - 25 - i * 10, 8, font, GRIS));
  // Titre repris du bulletin : « Bulletin de paie » ou « Récapitulatif de paie » (lot R8).
  txt(((b as any).titreDocument ?? "Bulletin de paie").toUpperCase(), M, y - 13, 12, bold, INK, "r", IW);
  txt(`Période du ${b.periodeDu ?? ""} au ${b.periodeAu ?? ""}`, M, y - 25, 8.5, font, GRIS, "r", IW);
  txt(`Paiement le ${b.datePaiement ?? ""} par banque`, M, y - 36, 8.5, bold, INK, "r", IW);
  row(44);
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 2.5, color: SCEAU });
  row(8);

  // 2. Salarié : nom en bandeau, huit cases d'identité.
  page.drawRectangle({ x: M, y: y - 18, width: IW, height: 18, color: SCEAU });
  txt(b.nom, M + 6, y - 12.5, 11, bold, WHITE);
  txt(`${b.matricule} · ${b.societe}`, M, y - 12.5, 8.5, monoBold, WHITE, "r", IW - 6);
  row(18);
  const c4 = IW / 4, IH = 24;
  const emb = b.dateDebut ? b.dateDebut.split("-").reverse().join("/") : "-";
  caseKV(M, c4, IH, "Emploi occupé", b.fonction || "-");
  caseKV(M + c4, c4, IH, "Département", b.departement || "-");
  caseKV(M + 2 * c4, c4, IH, "Catégorie · Échelon", `${b.categorie || "-"} · ${b.echelon || "-"}`);
  caseKV(M + 3 * c4, c4, IH, "N° CNPS salarié", b.cnps || "-");
  row(IH);
  caseKV(M, c4, IH, "Date d'embauche", emb);
  caseKV(M + c4, c4, IH, "Statut · Horaire", "Employé · 40 h");
  caseKV(M + 2 * c4, c4, IH, "Payé par", `SALAIRE ${b.societe}`);
  caseKV(M + 3 * c4, c4, IH, "Adresse", b.adresse || "-", { size: 7.5 });
  row(IH); row(7);

  // 3. Temps et congés.
  const c6 = IW / 6, TH = 26;
  const j = (n?: number) => (n === undefined || n === null ? "-" : `${String(n).replace(".", ",")} j`);
  const joursBase = d.joursBase ?? 30;
  const temps: [string, string, ReturnType<typeof rgb>?][] = [
    ["Jours travaillés", `${d.joursTravailles ?? "-"} / ${joursBase}`], ["Salaire journalier", d.salaireJournalier ? fmt(d.salaireJournalier) : "-"],
    // Lot R10 : la PÉRIODE à côté du nombre de jours. Elle remplace le simple « 18 j » quand
    // elle est connue — un nombre seul ne se vérifie pas, des dates se contrôlent.
    ["Congés acquis", j(d.congesAcquis)],
    ["Congés pris", d.periodesConges?.length ? `${j(d.congesPris)} · ${clean(libellePeriodesConges(d.periodesConges))}` : j(d.congesPris)],
    ["Reste à prendre", j(d.congesRestants), SCEAU],
    ["Indemnité de congés", d.indemniteConges ? fmt(d.indemniteConges) : "0", d.indemniteConges ? undefined : ZERO],
  ];
  temps.forEach(([cle, val, color], i) => caseKV(M + i * c6, c6, TH, cle, val, { align: "c", f: monoBold, size: 10.5, color }));
  row(TH); row(7);

  // 4. Rubriques : liste codée fixe, intercalaires, montants nuls estompés.
  const cols = [34, 171, 66, 40, 66, 66, 80]; const xs: number[] = []; let cx = M; for (const w of cols) { xs.push(cx); cx += w; }
  const heads = ["N°", "Désignation", "Base (FCFA)", "Taux", "Gain", "Retenue", "Charge patronale"];
  heads.forEach((h, i) => { box(xs[i], y, cols[i], 13, BANDE); txt(h, xs[i] + 4, y - 9, 7, bold, INK, i === 0 ? "c" : i === 1 ? "l" : "r", cols[i] - 8); });
  row(13);
  const groupe = (t: string) => { box(M, y, IW, 10, BANDE); txt(t.toUpperCase(), M + 4, y - 7.5, 6.5, bold, SOFT); row(10); };
  const RH = 12;
  const montant = (v: number | undefined | null, i: number, f: PDFFont) => {
    if (v === undefined || v === null) return;
    txt(v === 0 ? "-" : fmt(v), xs[i] + 4, y - 8.5, 8, f, v === 0 ? ZERO : INK, "r", cols[i] - 8);
  };
  const ligne = (code: string, lib: string, base: number | null, taux: string, gain: number | null, ret: number | null, pat: number | null, strong = false) => {
    cols.forEach((w, i) => box(xs[i], y, w, RH, strong ? APPUYE : undefined));
    const f = strong ? bold : font;
    txt(code, xs[0] + 4, y - 8.5, 7, mono, GRIS, "c", cols[0] - 8);
    txt(lib, xs[1] + 4, y - 8.5, 8, f, INK);
    montant(base, 2, strong ? monoBold : mono);
    txt(taux, xs[3] + 4, y - 8.5, 7.5, mono, INK, "r", cols[3] - 8);
    montant(gain, 4, strong ? monoBold : mono);
    montant(ret, 5, strong ? monoBold : mono);
    montant(pat, 6, strong ? monoBold : mono);
    row(RH);
  };
  const tauxDe = (c: { code: string; taux: number }) => (c.taux ? `${String(c.taux).replace(".", ",")} %` : ["44721", "44723", "44725"].includes(c.code) ? "barème" : "");
  groupe("Gains");
  for (const g of b.lignesGain) ligne(g.code, g.libelle, g.base || null, "", g.gain, null, null);
  ligne("", "TOTAL BRUT (Total 1)", b.brut, "", b.brut, null, null, true);
  // La mutuelle est retenue mais n'est pas affichée (arbitrage RH du 09/12/2026) ; les totaux, eux,
  // restent les montants réels (voir `ligneVisibleSurBulletin`).
  const visibles = b.cotisations.filter(ligneVisibleSurBulletin);
  const codees = visibles.filter((c) => c.code && c.code !== "RETENUE" && c.code !== "MUT");
  const autres = visibles.filter((c) => !c.code || c.code === "RETENUE" || c.code === "MUT");
  groupe("Cotisations et impôts");
  let patronal = 0, retenues = 0;
  for (const c of b.cotisations) { patronal += c.chargePatronale; retenues += c.retenue; }
  for (const c of codees) ligne(c.code, c.libelle, c.base || null, tauxDe(c), null, c.retenue, c.chargePatronale);
  if (autres.length) groupe("Autres retenues");
  for (const c of autres) ligne("", c.libelle, c.base || null, tauxDe(c), null, c.retenue, null);
  ligne("", "TOTAL COTISATIONS ET RETENUES", null, "", null, retenues, patronal, true);
  row(7);

  // 5. Synthèse : quatre montants et le net à payer en bleu sceau.
  const SH = 36, cs = IW / 5.5, netW = IW - 4 * cs;
  caseKV(M, cs, SH, "Salaire brut (Total 1)", fmt(b.brut), { f: monoBold, size: 10.5 });
  caseKV(M + cs, cs, SH, "Charges salariales", fmt(d.chargesSalariales ?? retenues), { f: monoBold, size: 10.5 });
  caseKV(M + 2 * cs, cs, SH, "Charges patronales", fmt(d.chargesPatronales ?? patronal), { f: monoBold, size: 10.5 });
  caseKV(M + 3 * cs, cs, SH, "Heures sup.", d.heuresSup ? fmt(d.heuresSup) : "0", { f: monoBold, size: 10.5, color: d.heuresSup ? INK : ZERO });
  box(M + 4 * cs, y, netW, SH, SCEAU);
  txt("NET À PAYER (TOTAL 2)", M + 4 * cs + 5, y - 9, 6.5, font, SCEAU_CLAIR);
  txt(fmt(b.net), M + 4 * cs + 5, y - 24, 15, monoBold, WHITE);
  txt(`FCFA · payé par SALAIRE ${b.societe} le ${b.datePaiement ?? ""}`, M + 4 * cs + 5, y - SH + 5, 6, font, SCEAU_CLAIR);
  row(SH); row(7);

  // 6. Visa et reçu, puis la mention d'état.
  const BW = (IW - 8) / 2, BH = 58, bx = M + BW + 8;
  box(M, y, BW, BH); box(bx, y, BW, BH);
  txt("VISA DU RESPONSABLE RH", M + 6, y - 10, 7, bold, GRIS);
  txt(entreprise.responsableRH || "-", M + 6, y - 22, 8.5, font, INK);
  if (b.valide && entreprise.responsableRH) page.drawText(clean(entreprise.responsableRH), { x: M + 6, y: y - 40, size: 12, font: await doc.embedFont(StandardFonts.TimesRomanBoldItalic), color: NUIT });
  txt("Signature et cachet de l'employeur", M + 6, y - BH + 6, 7, font, GRIS);
  txt("REÇU PAR LE SALARIÉ", bx + 6, y - 10, 7, bold, GRIS);
  txt("Signature précédée de la mention \"reçu\"", bx + 6, y - 22, 7, font, GRIS);
  txt("Pour faire valoir vos droits, conservez ce bulletin sans limitation de durée.", bx + 6, y - BH + 6, 7, font, GRIS);
  row(BH); row(7);
  const valideLe = b.valideLe ? new Date(b.valideLe).toLocaleDateString("fr-FR") : "";
  const nature = ((b as any).titreDocument ?? "Bulletin de paie").toUpperCase();
  const mention = b.valide ? `${nature} VALIDE le ${valideLe} - mois cloture, document definitif` : `${nature} NON VALIDE - document provisoire, le mois est encore ouvert`;
  page.drawRectangle({ x: M, y: y - 16, width: IW, height: 16, color: b.valide ? SCEAU_CLAIR : CARMIN_CLAIR, borderColor: b.valide ? SCEAU : CARMIN, borderWidth: 0.5 });
  txt(mention, M, y - 11, 8.5, bold, b.valide ? SCEAU : CARMIN, "c", IW);
  row(16); row(7);

  // 7. Pied : référence du barème, période, matricule, page.
  txt(`${entreprise.nom} · bulletin établi selon le barème CNPS / CGI applicable à la période`, M, y - 7, 6.5, bold, GRIS);
  txt(`${periode} · ${b.matricule} · page 1/1`, M, y - 7, 6.5, mono, GRIS, "r", IW);

  return await doc.save();
}

const nomFichier = (entreprise: string, nom: string, periode: string) => `${nomFichierPdf(entreprise, nom, libellePeriode(periode))}.pdf`;

type ResultatEnvoi = { mode: "reel" | "simulation"; total: number; envoyes: number; simules: number; echecs: number; pdfOctets: number };

// Envoi par WhatsApp via UltraMsg : le PDF (lettre + bulletin) en document, la lettre en légende.
// Corps url-encodé, PDF en base64 brut (documentation UltraMsg, « messages/document »).
export async function envoyerWhatsapp(numero: string, pdf: Uint8Array, nomDuFichier: string, legende: string): Promise<string | undefined> {
  const instance = process.env.ULTRAMSG_INSTANCE_ID!, token = process.env.ULTRAMSG_TOKEN!;
  const corps = new URLSearchParams({ token, to: numero, filename: nomDuFichier, document: Buffer.from(pdf).toString("base64"), caption: legende.slice(0, 1024) });
  const res = await fetch(`https://api.ultramsg.com/${encodeURIComponent(instance)}/messages/document`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: corps.toString(),
  });
  const texte = await res.text();
  let json: any = null;
  try { json = JSON.parse(texte); } catch { /* réponse non JSON : traitée comme une erreur ci-dessous */ }
  if (!res.ok || !json || json.error || !(json.sent === true || json.sent === "true")) throw new ConvexError(`UltraMsg ${res.status} : ${texte.slice(0, 300)}`);
  return json.id !== undefined ? String(json.id) : undefined;
}

// Envoi du courrier de paie, par e-mail (Resend) et/ou WhatsApp (UltraMsg) : PDF (lettre + bulletin).
// Chaque canal est réel ou simulé selon sa clé et son interrupteur (voir courrier.mode).
export const envoyerCourrier = action({
  args: {
    entiteId: v.optional(v.id("entites")),
    periode: v.string(), employeIds: v.optional(v.array(v.id("employes"))),
    // Couples (employé, société) retenus : un pluri-employé a un courrier par employeur.
    cles: v.optional(v.array(v.string())),
    canaux: v.optional(v.array(v.union(v.literal("email"), v.literal("whatsapp")))),
    /**
     * Routage LIGNE À LIGNE (lot R10). Faux (défaut) : `canaux` s'applique à toute la sélection,
     * comportement d'avant ce lot. Vrai : chaque bulletin part par la voie forcée sur SA fiche,
     * et les fiches en `auto` retombent sur `canaux`.
     *
     * C'était la limite consignée du lot R10 : le pré-remplissage ne couvrait que le cas où TOUT
     * le mois part par la même voie. Dès qu'un salarié est en e-mail et un autre en WhatsApp, il
     * fallait deux envois.
     */
    routageParFiche: v.optional(v.boolean()),
  },
  handler: async (ctx, { canaux, routageParFiche, ...args }): Promise<ResultatEnvoi> => {
    const key = process.env.RESEND_API_KEY;
    const reglages: { envoiReelActive: boolean; whatsappReelActive: boolean } = await ctx.runQuery(internal.parametres.reglagesInternes, {});
    const modeEnvoi: "reel" | "simulation" = key && reglages.envoiReelActive ? "reel" : "simulation";
    // Une seule description de la condition d'envoi d'un document — voir `lib/transportDocument.ts`.
    const document = modeDocument(clesDocumentDeLEnvironnement(), reglages.whatsappReelActive);
    const modeWa: "reel" | "simulation" = document.mode;
    const parEmail = !canaux || canaux.includes("email");
    const parWhatsapp = !!canaux?.includes("whatsapp");
    const lots: any[] = await ctx.runQuery(internal.courrier.payloads, { ...args, envoi: true });

    // Les canaux d'UNE ligne. Sans routage par fiche, c'est la sélection pour tout le monde —
    // d'où le calcul hors boucle avant ce lot. Avec, la méthode forcée sur la fiche prime, et
    // `auto` signifie « laisse le système choisir », donc retombe sur la sélection.
    const canauxDe = (p: { methodeEnvoi?: string }) => {
      if (!routageParFiche) return { email: parEmail, whatsapp: parWhatsapp };
      if (p.methodeEnvoi === "email") return { email: true, whatsapp: false };
      if (p.methodeEnvoi === "whatsapp") return { email: false, whatsapp: true };
      return { email: parEmail, whatsapp: parWhatsapp };
    };
    let envoyes = 0, echecs = 0, simules = 0, pdfOctets = 0;

    for (const p of lots) {
      const voies = canauxDe(p);
      if (voies.whatsapp) {
        const base = { entiteId: args.entiteId, employeId: p.employeId as Id<"employes">, societe: p.societe, periode: args.periode, email: p.whatsapp as string, canal: "whatsapp" as const };
        if (!p.whatsapp) {
          echecs++;
          await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "echec", mode: modeWa, erreur: "Numéro WhatsApp manquant" });
        } else {
          try {
            const pdf = await buildPdf({ bulletin: p.bulletin, periode: args.periode, entreprise: p.entreprise, lettre: p.lettre });
            pdfOctets += pdf.byteLength;
            if (modeWa === "reel") {
              const id = await envoyerWhatsapp(p.whatsapp, pdf, nomFichier(p.entreprise?.nom ?? "PAIE", p.nom, args.periode), p.lettre);
              await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "envoye", mode: "reel", messageId: id });
              envoyes++;
            } else {
              await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "simule", mode: "simulation" });
              simules++;
            }
          } catch (e) {
            echecs++;
            await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "echec", mode: modeWa, erreur: (e as Error).message });
          }
        }
      }
      if (!voies.email) continue;
      const base = { entiteId: args.entiteId, employeId: p.employeId as Id<"employes">, societe: p.societe, periode: args.periode, email: p.email as string, canal: "email" as const };
      if (!p.email) {
        echecs++;
        await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "echec", mode: modeEnvoi, erreur: "Adresse e-mail manquante" });
        continue;
      }
      try {
        const pdf = await buildPdf({ bulletin: p.bulletin, periode: args.periode, entreprise: p.entreprise, lettre: p.lettre });
        pdfOctets += pdf.byteLength;
        if (key && modeEnvoi === "reel") {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: p.from, to: [p.email], subject: p.sujet, html: p.html,
              attachments: [{ filename: nomFichier(p.entreprise?.nom ?? "PAIE", p.nom, args.periode), content: Buffer.from(pdf).toString("base64") }],
            }),
          });
          if (!res.ok) throw new ConvexError(`Resend ${res.status} : ${(await res.text()).slice(0, 300)}`);
          const json = (await res.json()) as { id?: string };
          await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "envoye", mode: "reel", messageId: json.id });
          envoyes++;
        } else {
          await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "simule", mode: "simulation" });
          simules++;
        }
      } catch (e) {
        echecs++;
        await ctx.runMutation(internal.courrier.enregistrerEnvoi, { ...base, statut: "echec", mode: modeEnvoi, erreur: (e as Error).message });
      }
    }
    return { mode: parEmail ? modeEnvoi : modeWa, total: lots.length * (Number(parEmail) + Number(parWhatsapp)), envoyes, simules, echecs, pdfOctets };
  },
});

// PDF des bulletins, à la demande (Bulletins du mois → « PDF ») : un salarié, ou tout le mois (un bulletin
// par page). Mois ouvert ou clôturé. Le fichier est renvoyé tel quel, sans être stocké : le PDF archivé
// d'un mois clôturé reste celui des Archives. Droit : voir les bulletins (courrier.payloads).
export const pdfBulletins = action({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string(), employeId: v.optional(v.id("employes")) },
  handler: async (ctx, { entiteId, periode, employeId }): Promise<{ pdf: ArrayBuffer; nomFichier: string; bulletins: number }> => {
    const lots: any[] = await ctx.runQuery(internal.courrier.payloads, { entiteId, periode, employeIds: employeId ? [employeId] : undefined });
    if (!lots.length) throw new ConvexError("Aucun bulletin pour cette période.");
    const pdfs = await Promise.all(lots.map((p) => buildPdf({ bulletin: p.bulletin, periode, entreprise: p.entreprise })));
    let octets: Uint8Array;
    if (pdfs.length === 1) octets = pdfs[0];
    else {
      const doc = await PDFDocument.create();
      for (const un of pdfs) {
        const src = await PDFDocument.load(un);
        for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page);
      }
      doc.setTitle(clean(`Bulletins - ${libellePeriode(periode)}`));
      octets = await doc.save();
    }
    const entreprise = lots[0].entreprise?.nom ?? "PAIE";
    const nom = employeId ? nomFichier(entreprise, lots[0].nom, periode) : `${nomFichierPdf(entreprise, "Bulletins", libellePeriode(periode))}.pdf`;
    return { pdf: octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) as ArrayBuffer, nomFichier: nom, bulletins: lots.length };
  },
});

// PDF des bulletins d'UN employé sur PLUSIEURS mois (demande RH : télécharger d'un coup les 6
// derniers mois d'un salarié) — même mécanisme que `pdfBulletins`, axe de boucle inversé : l'employé
// est fixé, la période devient une liste. Les périodes sans bulletin pour ce salarié (pas encore
// embauché, société différente ce mois-là…) sont silencieusement ignorées plutôt que de faire
// échouer tout le téléchargement.
export const pdfBulletinsEmploye = action({
  args: { entiteId: v.optional(v.id("entites")), employeId: v.id("employes"), periodes: v.array(v.string()) },
  handler: async (ctx, { entiteId, employeId, periodes }): Promise<{ pdf: ArrayBuffer; nomFichier: string; bulletins: number }> => {
    if (!periodes.length) throw new ConvexError("Choisissez au moins une période.");
    const lots: { periode: string; lot: any }[] = [];
    for (const periode of periodes) {
      const l: any[] = await ctx.runQuery(internal.courrier.payloads, { entiteId, periode, employeIds: [employeId] });
      if (l.length) lots.push({ periode, lot: l[0] });
    }
    if (!lots.length) throw new ConvexError("Aucun bulletin pour ce salarié sur ces périodes.");
    const pdfs = await Promise.all(lots.map(({ periode, lot }) => buildPdf({ bulletin: lot.bulletin, periode, entreprise: lot.entreprise })));
    let octets: Uint8Array;
    if (pdfs.length === 1) octets = pdfs[0];
    else {
      const doc = await PDFDocument.create();
      for (const un of pdfs) {
        const src = await PDFDocument.load(un);
        for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page);
      }
      doc.setTitle(clean(`Bulletins - ${lots[0].lot.nom}`));
      octets = await doc.save();
    }
    const entreprise = lots[0].lot.entreprise?.nom ?? "PAIE";
    const periodeLabel = lots.length > 1 ? `${libellePeriode(lots[0].periode)} a ${libellePeriode(lots[lots.length - 1].periode)}` : libellePeriode(lots[0].periode);
    const nom = `${nomFichierPdf(entreprise, lots[0].lot.nom, periodeLabel)}.pdf`;
    return { pdf: octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) as ArrayBuffer, nomFichier: nom, bulletins: lots.length };
  },
});

// « Mes bulletins » : le PDF de SON bulletin d'un mois clôturé (contrôle dans mesBulletins.pourPdf).
export const pdfMonBulletin = action({
  args: { periode: v.string(), societe: v.optional(v.union(v.literal("SESAME"), v.literal("SOFINA"), v.literal("SGC"))) },
  handler: async (ctx, { periode, societe }): Promise<{ pdf: ArrayBuffer; nomFichier: string }> => {
    const r: any = await ctx.runQuery(internal.mesBulletins.pourPdf, { periode, societe });
    // Refus SERVEUR : l'écran masque le bouton, mais c'est ici que la règle est opposable.
    if (r.statut && !r.statut.telechargeable) throw new ConvexError(r.statut.motifRefus);
    const octets = await buildPdf({ bulletin: r.bulletin, periode, entreprise: r.entreprise });
    return { pdf: octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) as ArrayBuffer, nomFichier: nomFichier(r.entreprise?.nom ?? "PAIE", r.nom, periode) };
  },
});

type ResultatArchive = { periode: string; generes: number; dejaPresents: number; octets: number };

// Génère et stocke le PDF de chaque bulletin figé d'un mois clôturé (idempotent : ignore ceux déjà archivés).
// Corps partagé : appelé par l'action publique (niveau 4) et par la version interne planifiée à la clôture.
async function archiver(ctx: any, periode: string, entiteId?: Id<"entites">): Promise<ResultatArchive> {
  const lots: any[] = await ctx.runQuery(internal.archives.snapshotsPourPdf, { entiteId, periode });
  let generes = 0, dejaPresents = 0, octets = 0;
  for (const s of lots) {
    if (s.pdfId) { dejaPresents++; continue; }
    const pdf = await buildPdf({ bulletin: s.bulletin, periode, entreprise: s.entreprise });
    const pdfId = await ctx.storage.store(new Blob([new Uint8Array(pdf)], { type: "application/pdf" }));
    await ctx.runMutation(internal.archives.enregistrerPdf, { bulletinId: s.bulletinId as Id<"bulletins">, pdfId });
    generes++; octets += pdf.byteLength;
  }
  return { periode, generes, dejaPresents, octets };
}

export const archiverPdfs = action({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }): Promise<ResultatArchive> => {
    await ctx.runQuery(internal.users.verifierDroit, { module: "/paie/archives", action: "faire", entiteId });
    return await archiver(ctx, periode, entiteId);
  },
});

// Planifiée par `payroll.cloturer` quand le réglage « PDF à la clôture » est actif (pas d'identité : interne).
export const archiverPdfsPlanifie = internalAction({
  args: { entiteId: v.optional(v.id("entites")), periode: v.string() },
  handler: async (ctx, { entiteId, periode }): Promise<ResultatArchive> => archiver(ctx, periode, entiteId),
});

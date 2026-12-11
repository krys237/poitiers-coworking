// Honoraires des médecins (11/12/2026) — remplace le classeur « TABLEAUX MEDECINS » de la RH,
// et absorbe l'ancien écran « Retenue médecins ».
//
// Quatre onglets, qui sont les quatre feuilles du classeur, mais lus dans UNE source :
//   · Saisie du mois  — tableau de calcul (revenu, impôt, dette, net)
//   · Répartition     — OM/MoMo · SESAME · SOFINA · chèque CCEI, l'ordre de paiement
//   · Attestation     — précomptes à reverser (CGI art. 92 bis / 93 bis)
//   · Médecins        — la fiche : UN taux, UN payeur, le NIU. C'est ce qui manquait au classeur,
//                       dont les feuilles portaient des taux différents pour le même médecin.
// Le coupon d'un médecin s'imprime depuis sa ligne ; tous les coupons, depuis l'en-tête.

import * as React from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { AlertTriangleIcon, DownloadIcon, FileDownIcon, Loader2Icon, LockIcon, PencilIcon, PlusIcon, PrinterIcon, SendIcon, UnlockIcon } from "lucide-react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  CAC_PCT, PART_ESPECES_IMPOSABLE_PCT, TAUX_HONORAIRES, calculerHonoraires, cleFactureParDefaut, figureALAttestation, tauxEffectifHonoraires,
} from "../../convex/lib/honorairesMedecins";
import { useEntite } from "@/app/EntiteActive";
import { libellePeriode, messageErreur, num, periodeCourante } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageEnTete } from "@/components/app/en-tete";
import { GrilleTuiles, Tuile } from "@/components/app/tuile";
import { SelecteurPeriode } from "@/components/app/selecteur-periode";
import { StatutMois } from "@/components/app/statut";
import { Montant } from "@/components/app/montant";
import { BoutonConfirmation } from "@/components/app/bouton-action";
import { Champ } from "@/components/app/champs";
import { SqueletteTexte } from "@/components/app/chargement";
import { Button } from "@/components/ui/button";
import { Flag } from "@/components/ui/flag";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow, TableVide } from "@/components/ui/table";
import { Feuille, EnTeteDocument, TableauDocument, MentionDocument } from "@/components/documents/feuille";
import { telechargerPdf } from "@/components/app/bouton-pdf";

type Onglet = "saisie" | "repartition" | "attestation" | "medecins";
const CHAMPS = [
  ["assurance", "Assurance"], ["especes", "Espèces"], ["scanner", "Scanner"],
  ["labo", "Labo Biodiag."], ["commission", "Commission"], ["dette", "Dette / acompte"],
] as const;
type Champ = (typeof CHAMPS)[number][0];
type Impression = { type: "attestation" } | { type: "repartition" } | null;

const fmtDate = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("fr-FR");
const tauxLisible = (t: number) => `${String(tauxEffectifHonoraires(t)).replace(".", ",")} %`;

function telechargerCsv(nom: string, lignes: (string | number)[][]) {
  const cel = (v: string | number) => { const s = String(v ?? ""); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(["﻿" + lignes.map((l) => l.map(cel).join(";")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = nom; a.click();
  URL.revokeObjectURL(url);
}

export function HonorairesMedecins() {
  const { entiteId } = useEntite();
  const entiteIdTyped = entiteId as Id<"entites"> | undefined;
  const [periode, setPeriode] = React.useState(periodeCourante());
  const [onglet, setOnglet] = React.useState<Onglet>("saisie");
  const etat = useQuery(api.honorairesMedecins.etat, entiteIdTyped ? { entiteId: entiteIdTyped, periode } : "skip");
  const fiches = useQuery(api.honorairesMedecins.fiches, entiteIdTyped ? { entiteId: entiteIdTyped } : "skip");
  const cloturer = useMutation(api.honorairesMedecins.cloturer);
  const rouvrir = useMutation(api.honorairesMedecins.rouvrir);
  const [impression, setImpression] = React.useState<Impression>(null);
  const [reouverture, setReouverture] = React.useState<string | null>(null);
  const pdfCoupons = useAction(api.honorairesPdf.pdfCoupons);
  const [aEnvoyer, setAEnvoyer] = React.useState<string[] | null>(null);
  const [telechargement, setTelechargement] = React.useState<string | null>(null);
  // Un coupon (un médecin) ou tous : le PDF est fabriqué côté serveur, au même gabarit que l'envoi.
  const telecharger = async (ids?: string[]) => {
    setTelechargement(ids?.[0] ?? "tous");
    try {
      const r = await pdfCoupons({ entiteId: entiteIdTyped, periode, medecinIds: ids as Id<"medecins">[] | undefined });
      telechargerPdf(r.pdf, r.nomFichier);
      toast.success(r.coupons > 1 ? `${r.coupons} coupons` : "Coupon téléchargé", { description: r.nomFichier });
    } catch (e) { toast.error("Coupon impossible", { description: messageErreur(e) }); }
    finally { setTelechargement(null); }
  };

  // On imprime APRÈS le rendu de la zone d'impression, puis on la retire.
  React.useEffect(() => {
    if (!impression) return;
    const fin = () => setImpression(null);
    window.addEventListener("afterprint", fin, { once: true });
    const t = window.setTimeout(() => window.print(), 50);
    return () => { window.clearTimeout(t); window.removeEventListener("afterprint", fin); };
  }, [impression]);

  const lignes = etat?.lignes ?? [];
  const saisies = lignes.filter((l) => l.calcul.revenuTotal || l.calcul.dette);
  const declares = saisies.filter((l) => figureALAttestation(l.fiche));
  const t = etat?.totaux;
  const cloture = !!etat?.cloture;

  const exporter = () => {
    if (onglet === "attestation") {
      telechargerCsv(`attestation-retenues-${periode}.csv`, [
        ["N°", "Nom", "NIU", "N° facture", "Date facture", "Revenu imposable", "Taux (%)", "Base retenue", "CAC", "Total retenue", "Net à payer"],
        ...declares.map((l, i) => { const a = l.attestation; return [i + 1, a.nom, a.niu, a.numeroFacture, a.dateFacture, a.revenuImposable, a.tauxBase, a.baseRetenue, a.cac, a.totalRetenue, a.netAPayer]; }),
      ]);
    } else if (onglet === "repartition") {
      telechargerCsv(`repartition-honoraires-${periode}.csv`, [
        ["N°", "Nom", "OM/MoMo", "SESAME", "SOFINA", "Chèque CCEI", "Total"],
        ...saisies.map((l, i) => [i + 1, l.fiche.nom, l.repartition.momo, l.repartition.sesame, l.repartition.sofina, l.repartition.ccei, l.repartition.total]),
      ]);
    } else {
      telechargerCsv(`honoraires-medecins-${periode}.csv`, [
        ["N°", "Nom", "Taux (%)", "Assurance", "Espèces", "Scanner", "Labo", "Commission", "Revenu total", "Part imposable", "Impôt principal", "CAC", "Impôt", "Dette", "Net à percevoir"],
        ...saisies.map((l, i) => { const c = l.calcul; return [i + 1, l.fiche.nom, l.fiche.tauxBase, c.assurance, c.especes, c.scanner, c.labo, c.commission, c.revenuTotal, c.imposable, c.impotPrincipal, c.cac, c.impot, c.dette, c.net]; }),
      ]);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 print:hidden">
        <PageEnTete
          titre="Honoraires médecins"
          description={
            `Calcul des honoraires du mois, retenue à la source, coupon de chaque médecin, répartition du paiement et attestation des retenues. ` +
            `Part imposable = assurance + ${PART_ESPECES_IMPOSABLE_PCT} % des espèces + scanner (labo non imposable) ; ` +
            `impôt = taux du médecin + ${CAC_PCT} % de CAC, soit 5,5 % ou 11 %. Le chèque CCEI règle la part imposable nette d'impôt.`
          }
          statut={<StatutMois cloture={etat === undefined ? undefined : cloture} />}
          actions={
            <>
              <SelecteurPeriode valeur={periode} onChange={setPeriode} />
              <Button variant="outline" size="sm" disabled={!saisies.length || onglet === "medecins"} onClick={exporter}><DownloadIcon /> CSV</Button>
              <Button variant="outline" size="sm" disabled={!saisies.length || !!telechargement} onClick={() => void telecharger()}>
                {telechargement === "tous" ? <Loader2Icon className="animate-spin" /> : <FileDownIcon />} Tous les coupons
              </Button>
              <Button variant="outline" size="sm" disabled={!saisies.length} onClick={() => setAEnvoyer(saisies.map((l) => String(l.medecinId)))}>
                <SendIcon /> Envoyer les coupons
              </Button>
              {cloture ? (
                <Button variant="outline" size="sm" onClick={() => setReouverture("")}><UnlockIcon /> Rouvrir</Button>
              ) : (
                <BoutonConfirmation
                  variant="default" size="sm" disabled={!saisies.length}
                  libelle={<><LockIcon /> Clôturer le mois</>}
                  titre={`Clôturer les honoraires de ${libellePeriode(periode)} ?`}
                  consequence={`Les ${saisies.length} lignes seront figées avec la fiche de chaque médecin (taux, payeur, NIU) : l'attestation et les coupons ne bougeront plus. Une réouverture exigera un motif.`}
                  confirmer="Clôturer"
                  onConfirmer={() => cloturer({ entiteId: entiteIdTyped, periode })}
                  succes={(r: any) => `${r.medecins} médecin(s) clôturé(s) — impôt ${num(r.impot)} FCFA`}
                />
              )}
            </>
          }
        />

        {etat === undefined ? <SqueletteTexte lignes={8} /> : (
          <>
            <GrilleTuiles>
              <Tuile libelle="Revenu total" valeur={<Montant valeur={t?.revenuTotal ?? 0} />} note={`${t?.medecins ?? 0} médecin(s) saisi(s)`} compact />
              <Tuile libelle="Impôt à reverser" valeur={<Montant valeur={t?.impot ?? 0} />} note={`dont CAC ${num(t?.cac ?? 0)}`} vedette compact />
              <Tuile libelle="Net à payer" valeur={<Montant valeur={t?.total ?? 0} />} note={`dettes déduites : ${num(t?.dette ?? 0)}`} compact />
              <Tuile libelle="Chèques CCEI" valeur={<Montant valeur={t?.ccei ?? 0} />} note={`SESAME ${num(t?.sesame ?? 0)} · SOFINA ${num(t?.sofina ?? 0)} · MoMo ${num(t?.momo ?? 0)}`} compact />
            </GrilleTuiles>

            {etat.cloture ? (
              <p className="flex items-center gap-2 rounded-xl border border-filet bg-papier px-3 py-2 text-xs text-encre-douce">
                <LockIcon className="h-4 w-4 text-ocean-profond" aria-hidden="true" />
                Mois clôturé le {new Date(etat.cloture.le).toLocaleDateString("fr-FR")} par {etat.cloture.par} : montants et fiches figés.
              </p>
            ) : null}
            {etat.anomalies.length ? (
              <div className="rounded-xl border border-ocre bg-ocre-clair/40 px-3 py-2 text-xs">
                <p className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangleIcon className="h-4 w-4 text-ocre" aria-hidden="true" /> {etat.anomalies.length} point(s) à vérifier</p>
                <ul className="list-disc space-y-0.5 pl-5">{etat.anomalies.map((a, i) => <li key={i}><strong>{a.nom}</strong> — {a.motif}</li>)}</ul>
              </div>
            ) : null}

            <Tabs value={onglet} onValueChange={(v) => setOnglet(v as Onglet)}>
              <TabsList>
                <TabsTrigger value="saisie">Saisie du mois</TabsTrigger>
                <TabsTrigger value="repartition">Répartition</TabsTrigger>
                <TabsTrigger value="attestation">Attestation de retenues</TabsTrigger>
                <TabsTrigger value="medecins">Médecins ({fiches?.length ?? 0})</TabsTrigger>
              </TabsList>
            </Tabs>

            {onglet === "saisie" ? (
              <TableauSaisie lignes={lignes} periode={periode} cloture={cloture} entiteId={entiteIdTyped}
                onTelecharger={(id) => void telecharger([id])} onEnvoyer={(id) => setAEnvoyer([id])} enCours={telechargement} totaux={t} />
            ) : onglet === "repartition" ? (
              <TableauRepartition lignes={saisies} totaux={t} onImprimer={() => setImpression({ type: "repartition" })} />
            ) : onglet === "attestation" ? (
              <TableauAttestation lignes={declares} onImprimer={() => setImpression({ type: "attestation" })} />
            ) : (
              <Referentiel fiches={fiches ?? []} entiteId={entiteIdTyped} />
            )}
          </>
        )}
      </div>

      {/* Zone d'impression : coupons (un par page), répartition ou attestation. */}
      {impression && etat ? (
        <div className="hidden print:block">
          {impression.type === "repartition"
              ? <DocRepartition lignes={saisies} totaux={t} periode={periode} societe={etat.societe} valide={cloture} />
              : <DocAttestation lignes={declares} periode={periode} societe={etat.societe} valide={cloture} />}
        </div>
      ) : null}

      {aEnvoyer && etat ? (
        <DialogueEnvoi lignes={saisies.filter((l) => aEnvoyer.includes(String(l.medecinId)))} periode={periode}
          entiteId={entiteIdTyped} valide={cloture} onFermer={() => setAEnvoyer(null)} />
      ) : null}

      <Dialog open={reouverture !== null} onOpenChange={(o) => { if (!o) setReouverture(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Rouvrir {libellePeriode(periode)} ?</DialogTitle>
            <DialogDescription>Les lignes redeviennent calculées d'après les fiches actuelles. Le motif est journalisé.</DialogDescription>
          </DialogHeader>
          <Input autoFocus value={reouverture ?? ""} onChange={(e) => setReouverture(e.target.value)} placeholder="Motif de la réouverture" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReouverture(null)}>Annuler</Button>
            <Button disabled={!reouverture?.trim()} onClick={async () => {
              try { await rouvrir({ entiteId: entiteIdTyped, periode, motif: reouverture ?? "" }); toast.success("Mois rouvert"); setReouverture(null); }
              catch (e) { toast.error("Réouverture refusée", { description: messageErreur(e) }); }
            }}>Rouvrir</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// --- Saisie du mois --------------------------------------------------------------

type ActionsCoupon = { onTelecharger: (id: string) => void; onEnvoyer: (id: string) => void; enCours: string | null };

function TableauSaisie({ lignes, periode, cloture, entiteId, totaux, ...actions }: {
  lignes: any[]; periode: string; cloture: boolean; entiteId?: Id<"entites">; totaux: any;
} & ActionsCoupon) {
  if (!lignes.length) return <p className="rounded-xl border border-dashed border-filet px-4 py-6 text-center text-sm text-encre-pale">Aucun médecin : créez les fiches dans l'onglet « Médecins ».</p>;
  return (
    <Table classNameConteneur="rounded-xl" hauteurMax="70vh">
      <TableHeader>
        <TableRow>
          <TableHead>Médecin</TableHead>
          <TableHead numerique>Taux</TableHead>
          {CHAMPS.map(([k, l]) => <TableHead key={k} numerique>{l}</TableHead>)}
          <TableHead numerique>Imposable</TableHead>
          <TableHead numerique>Impôt</TableHead>
          <TableHead numerique>Net</TableHead>
          <TableHead>Coupon</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lignes.map((l) => <LigneSaisie key={String(l.medecinId)} l={l} periode={periode} cloture={cloture} entiteId={entiteId} {...actions} />)}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={8}>TOTAL</TableCell>
          <TableCell numerique className="font-mono text-xs">{num(totaux?.imposable ?? 0)}</TableCell>
          <TableCell numerique className="font-mono text-xs">{num(totaux?.impot ?? 0)}</TableCell>
          <TableCell numerique className="font-mono text-xs">{num(totaux?.net ?? 0)}</TableCell>
          <TableCell />
        </TableRow>
      </TableFooter>
    </Table>
  );
}

function LigneSaisie({ l, periode, cloture, entiteId, onTelecharger, onEnvoyer, enCours }: { l: any; periode: string; cloture: boolean; entiteId?: Id<"entites"> } & ActionsCoupon) {
  const saisir = useMutation(api.honorairesMedecins.saisir);
  const [v, setV] = React.useState<Record<Champ, string>>(() => Object.fromEntries(CHAMPS.map(([k]) => [k, l.saisie[k] ? String(l.saisie[k]) : ""])) as Record<Champ, string>);
  // Les valeurs serveur reprennent la main quand elles changent ailleurs (autre poste, période).
  const cleServeur = CHAMPS.map(([k]) => l.saisie[k]).join("|");
  React.useEffect(() => {
    setV(Object.fromEntries(CHAMPS.map(([k]) => [k, l.saisie[k] ? String(l.saisie[k]) : ""])) as Record<Champ, string>);
  }, [cleServeur, periode]); // eslint-disable-line react-hooks/exhaustive-deps

  const montants = Object.fromEntries(CHAMPS.map(([k]) => [k, Math.round(Number(v[k].replace(/\s/g, "")) || 0)])) as Record<Champ, number>;
  const calcul = calculerHonoraires(l.fiche, montants);
  const modifie = CHAMPS.some(([k]) => montants[k] !== l.saisie[k]);
  const enregistrer = async () => {
    if (!modifie || cloture) return;
    try { await saisir({ entiteId, medecinId: l.medecinId, periode, ...montants }); }
    catch (e) { toast.error(`${l.fiche.nom} — non enregistré`, { description: messageErreur(e) }); }
  };
  const suggestionScanner = l.scannerPrimes && !montants.scanner ? l.scannerPrimes : null;

  return (
    <TableRow className={cn(modifie && "bg-ocre-clair/30")}>
      <TableCell className="max-w-[14rem] text-[13px] font-semibold">
        <span className="block truncate" title={l.fiche.nom}>{l.fiche.nom}</span>
        <span className="text-2xs font-normal text-encre-pale">
          {l.fiche.reglement === "momo" ? "OM/MoMo" : `${l.fiche.payeur ?? "?"}${l.fiche.chequeCcei ? " + CCEI" : ""}`}
        </span>
        {l.dernierEnvoi ? <EtatEnvoi e={l.dernierEnvoi} /> : null}
      </TableCell>
      <TableCell numerique className="font-mono text-xs" title={l.fiche.motifTaux}>{l.fiche.tauxBase ? tauxLisible(l.fiche.tauxBase) : <Flag variant="renseigne" size="xs">exonéré</Flag>}</TableCell>
      {CHAMPS.map(([k]) => (
        <TableCell key={k} numerique className="p-1">
          {cloture ? <span className="font-mono text-xs">{num(l.saisie[k])}</span> : (
            <>
              <Input inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} onBlur={enregistrer}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                aria-label={`${k} — ${l.fiche.nom}`} className="h-8 w-24 px-1.5 text-right font-mono text-xs" />
              {k === "scanner" && suggestionScanner ? (
                <button type="button" className="mt-0.5 block text-2xs text-ocean-profond underline" title="Montant « Interprètes scanner » de l'écran Primes médecins"
                  onClick={() => setV({ ...v, scanner: String(suggestionScanner) })}>Primes : {num(suggestionScanner)}</button>
              ) : null}
            </>
          )}
        </TableCell>
      ))}
      <TableCell numerique className="font-mono text-xs">{num(calcul.imposable)}</TableCell>
      <TableCell numerique className="font-mono text-xs">{num(calcul.impot)}</TableCell>
      <TableCell numerique className={cn("font-mono text-xs font-semibold", calcul.net < 0 && "text-carmin")}>{num(calcul.net)}</TableCell>
      <TableCell>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" disabled={!calcul.revenuTotal || modifie || !!enCours} onClick={() => onTelecharger(String(l.medecinId))}
            aria-label={`Télécharger le coupon — ${l.fiche.nom}`} title={modifie ? "Enregistrez d'abord (quittez la case)" : "Télécharger le coupon (PDF)"}>
            {enCours === String(l.medecinId) ? <Loader2Icon className="animate-spin" /> : <FileDownIcon />}
          </Button>
          <Button variant="ghost" size="icon-sm" disabled={!calcul.revenuTotal || modifie} onClick={() => onEnvoyer(String(l.medecinId))}
            aria-label={`Envoyer le coupon — ${l.fiche.nom}`} title="Envoyer le coupon (WhatsApp, e-mail)"><SendIcon /></Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

// --- Répartition et attestation (écran) --------------------------------------------

function TableauRepartition({ lignes, totaux, onImprimer }: { lignes: any[]; totaux: any; onImprimer: () => void }) {
  return (
    <div className="space-y-2">
      <div className="flex justify-end"><Button variant="outline" size="sm" disabled={!lignes.length} onClick={onImprimer}><PrinterIcon /> Imprimer la répartition</Button></div>
      <Table classNameConteneur="rounded-xl" hauteurMax="70vh">
        <TableHeader><TableRow>
          <TableHead>N°</TableHead><TableHead>Nom</TableHead><TableHead numerique>OM/MoMo</TableHead><TableHead numerique>SESAME</TableHead>
          <TableHead numerique>SOFINA</TableHead><TableHead numerique>Chèque CCEI</TableHead><TableHead numerique>Total</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {lignes.map((l, i) => (
            <TableRow key={String(l.medecinId)}>
              <TableCell className="text-xs">{i + 1}</TableCell><TableCell className="text-[13px] font-semibold">{l.fiche.nom}</TableCell>
              {(["momo", "sesame", "sofina", "ccei", "total"] as const).map((k) => <TableCell key={k} numerique className={cn("font-mono text-xs", k === "total" && "font-semibold")}>{l.repartition[k] ? num(l.repartition[k]) : ""}</TableCell>)}
            </TableRow>
          ))}
          {!lignes.length && <TableVide colonnes={7}>Aucun honoraire saisi ce mois-ci.</TableVide>}
        </TableBody>
        {lignes.length ? <TableFooter><TableRow><TableCell colSpan={2}>TOTAL</TableCell>
          {(["momo", "sesame", "sofina", "ccei", "total"] as const).map((k) => <TableCell key={k} numerique className="font-mono text-xs">{num(totaux?.[k] ?? 0)}</TableCell>)}
        </TableRow></TableFooter> : null}
      </Table>
    </div>
  );
}

function TableauAttestation({ lignes, onImprimer }: { lignes: any[]; onImprimer: () => void }) {
  const tot = (k: string) => lignes.reduce((s, l) => s + l.attestation[k], 0);
  return (
    <div className="space-y-2">
      <div className="flex justify-end"><Button variant="outline" size="sm" disabled={!lignes.length} onClick={onImprimer}><PrinterIcon /> Imprimer l'attestation</Button></div>
      <Table classNameConteneur="rounded-xl" hauteurMax="70vh">
        <TableHeader><TableRow>
          <TableHead>N°</TableHead><TableHead>Nom</TableHead><TableHead>NIU</TableHead><TableHead>N° facture</TableHead><TableHead>Date</TableHead>
          <TableHead numerique>Revenu imposable</TableHead><TableHead numerique>Taux</TableHead><TableHead numerique>Base retenue</TableHead>
          <TableHead numerique>CAC</TableHead><TableHead numerique>Total retenue</TableHead><TableHead numerique>Net à payer</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {lignes.map((l, i) => { const a = l.attestation; return (
            <TableRow key={String(l.medecinId)}>
              <TableCell className="text-xs">{i + 1}</TableCell><TableCell className="text-[13px] font-semibold">{a.nom}</TableCell>
              <TableCell className="font-mono text-2xs">{a.niu || <Flag variant="a-renseigner" size="xs">manquant</Flag>}</TableCell>
              <TableCell className="font-mono text-2xs">{a.numeroFacture}</TableCell><TableCell className="text-2xs">{fmtDate(a.dateFacture)}</TableCell>
              <TableCell numerique className="font-mono text-xs">{num(a.revenuImposable)}</TableCell><TableCell numerique className="font-mono text-xs">{a.tauxBase} %</TableCell>
              <TableCell numerique className="font-mono text-xs">{num(a.baseRetenue)}</TableCell><TableCell numerique className="font-mono text-xs">{num(a.cac)}</TableCell>
              <TableCell numerique className="font-mono text-xs font-semibold">{num(a.totalRetenue)}</TableCell><TableCell numerique className="font-mono text-xs">{num(a.netAPayer)}</TableCell>
            </TableRow>
          ); })}
          {!lignes.length && <TableVide colonnes={11}>Aucun honoraire saisi ce mois-ci.</TableVide>}
        </TableBody>
        {lignes.length ? <TableFooter><TableRow><TableCell colSpan={5}>TOTAUX</TableCell>
          <TableCell numerique className="font-mono text-xs">{num(tot("revenuImposable"))}</TableCell><TableCell />
          <TableCell numerique className="font-mono text-xs">{num(tot("baseRetenue"))}</TableCell><TableCell numerique className="font-mono text-xs">{num(tot("cac"))}</TableCell>
          <TableCell numerique className="font-mono text-xs">{num(tot("totalRetenue"))}</TableCell><TableCell numerique className="font-mono text-xs">{num(tot("netAPayer"))}</TableCell>
        </TableRow></TableFooter> : null}
      </Table>
    </div>
  );
}

// --- Référentiel des médecins ------------------------------------------------------

type FicheEdition = {
  medecinId?: string; nom: string; niu: string; tauxBase: number; motifTaux: string;
  reglement: "societe" | "momo"; payeur: "" | "SESAME" | "SOFINA"; chequeCcei: boolean;
  cleFacture: string; categorie: string; actif: boolean; telephone: string; email: string;
};
const FICHE_VIDE: FicheEdition = { nom: "", niu: "", tauxBase: 5, motifTaux: "", reglement: "societe", payeur: "", chequeCcei: true, cleFacture: "", categorie: "", actif: true, telephone: "", email: "" };

function Referentiel({ fiches, entiteId }: { fiches: any[]; entiteId?: Id<"entites"> }) {
  const enregistrer = useMutation(api.honorairesMedecins.enregistrerFiche);
  const [ed, setEd] = React.useState<FicheEdition | null>(null);
  const ouvrir = (f: any) => setEd({
    medecinId: String(f._id), nom: f.nom, niu: f.niu ?? "", tauxBase: f.tauxBase, motifTaux: f.motifTaux ?? "",
    reglement: f.reglement, payeur: f.payeur ?? "", chequeCcei: f.chequeCcei, cleFacture: f.cleFacture ?? "", categorie: f.categorie ?? "", actif: f.actif,
    telephone: f.telephone ?? "", email: f.email ?? "",
  });
  return (
    <div className="space-y-2">
      <div className="flex justify-end"><Button size="sm" onClick={() => setEd({ ...FICHE_VIDE })}><PlusIcon /> Nouveau médecin</Button></div>
      <Table classNameConteneur="rounded-xl" hauteurMax="70vh">
        <TableHeader><TableRow>
          <TableHead>Nom</TableHead><TableHead>NIU</TableHead><TableHead numerique>Taux</TableHead><TableHead>Règlement</TableHead>
          <TableHead>Clé facture</TableHead><TableHead>Catégorie</TableHead><TableHead aria-label="Modifier" />
        </TableRow></TableHeader>
        <TableBody>
          {fiches.map((f) => (
            <TableRow key={String(f._id)} className={cn("cursor-pointer", !f.actif && "opacity-50")} onClick={() => ouvrir(f)}>
              <TableCell className="text-[13px] font-semibold">{f.nom}{!f.actif ? " (inactif)" : ""}</TableCell>
              <TableCell className="font-mono text-2xs">{f.niu || (figureALAttestation(f) ? <Flag variant="a-renseigner" size="xs">à renseigner</Flag> : <span className="text-encre-pale">—</span>)}</TableCell>
              <TableCell numerique className="font-mono text-xs" title={f.motifTaux}>{f.tauxBase ? `${f.tauxBase} % (${tauxLisible(f.tauxBase)})` : "exonéré"}</TableCell>
              <TableCell className="text-xs">{f.reglement === "momo" ? "OM/MoMo" : `${f.payeur ?? "?"}${f.chequeCcei ? " + chèque CCEI" : ""}`}</TableCell>
              <TableCell className="font-mono text-2xs">{f.cleFactureCalculee}</TableCell>
              <TableCell className="text-xs text-encre-douce">{f.categorie ?? ""}</TableCell>
              <TableCell><PencilIcon className="h-3.5 w-3.5 text-encre-pale" /></TableCell>
            </TableRow>
          ))}
          {!fiches.length && <TableVide colonnes={7}>Aucune fiche. Créez les médecins un par un, ou demandez la reprise du classeur de la RH.</TableVide>}
        </TableBody>
      </Table>

      <Dialog open={ed !== null} onOpenChange={(o) => { if (!o) setEd(null); }}>
        <DialogContent className="sm:max-w-lg">
          {ed ? (
            <form onSubmit={async (e) => {
              e.preventDefault();
              try {
                await enregistrer({
                  entiteId, medecinId: (ed.medecinId as Id<"medecins"> | undefined), nom: ed.nom, niu: ed.niu || undefined,
                  tauxBase: ed.tauxBase, motifTaux: ed.motifTaux || undefined, reglement: ed.reglement,
                  payeur: ed.payeur || undefined, chequeCcei: ed.chequeCcei, cleFacture: ed.cleFacture || undefined,
                  categorie: ed.categorie || undefined, actif: ed.actif,
                  telephone: ed.telephone || undefined, email: ed.email || undefined,
                });
                toast.success("Fiche enregistrée"); setEd(null);
              } catch (err) { toast.error("Fiche refusée", { description: messageErreur(err) }); }
            }}>
              <DialogHeader>
                <DialogTitle>{ed.medecinId ? "Modifier la fiche" : "Nouveau médecin"}</DialogTitle>
                <DialogDescription>Le taux et le payeur valent pour les mois ouverts ; un mois clôturé garde la fiche de sa clôture.</DialogDescription>
              </DialogHeader>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Champ libelle="Nom" requis className="col-span-2">{(a) => <Input {...a} value={ed.nom} onChange={(e) => setEd({ ...ed, nom: e.target.value })} />}</Champ>
                <Champ libelle="NIU">{(a) => <Input {...a} value={ed.niu} onChange={(e) => setEd({ ...ed, niu: e.target.value })} placeholder="P0…" />}</Champ>
                <Champ libelle="Clé de facture" aide={`Défaut : ${cleFactureParDefaut(ed.nom || "—")}`}>{(a) => <Input {...a} value={ed.cleFacture} onChange={(e) => setEd({ ...ed, cleFacture: e.target.value })} />}</Champ>
                <Champ libelle="Taux" requis>
                  {(a) => (
                    <Select value={String(ed.tauxBase)} onValueChange={(x) => setEd({ ...ed, tauxBase: Number(x) })}>
                      <SelectTrigger id={a.id} className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{TAUX_HONORAIRES.map((t) => <SelectItem key={t} value={String(t)}>{t ? `${t} % (+ CAC = ${tauxLisible(t)})` : "Exonéré (0 %)"}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                </Champ>
                <Champ libelle="Motif du taux" requis={ed.tauxBase === 0}>{(a) => <Input {...a} value={ed.motifTaux} onChange={(e) => setEd({ ...ed, motifTaux: e.target.value })} placeholder={ed.tauxBase === 0 ? "Décision RH du …" : "optionnel"} />}</Champ>
                <Champ libelle="Règlement" requis>
                  {(a) => (
                    <Select value={ed.reglement} onValueChange={(x) => setEd({ ...ed, reglement: x as "societe" | "momo" })}>
                      <SelectTrigger id={a.id} className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="societe">Par la société (SESAME / SOFINA)</SelectItem><SelectItem value="momo">OM / MoMo</SelectItem></SelectContent>
                    </Select>
                  )}
                </Champ>
                {ed.reglement === "societe" ? (
                  <Champ libelle="Société payeuse" requis>
                    {(a) => (
                      <Select value={ed.payeur} onValueChange={(x) => setEd({ ...ed, payeur: x as "SESAME" | "SOFINA" })}>
                        <SelectTrigger id={a.id} className="w-full"><SelectValue placeholder="Choisir…" /></SelectTrigger>
                        <SelectContent><SelectItem value="SESAME">SESAME</SelectItem><SelectItem value="SOFINA">SOFINA</SelectItem></SelectContent>
                      </Select>
                    )}
                  </Champ>
                ) : <span />}
                {ed.reglement === "societe" ? (
                  <label className="col-span-2 flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={ed.chequeCcei} onChange={(e) => setEd({ ...ed, chequeCcei: e.target.checked })} />
                    Une part est réglée par chèque CCEI (part imposable nette d'impôt)
                  </label>
                ) : null}
                <Champ libelle="WhatsApp" aide="Avec l'indicatif : 2376…">{(a) => <Input {...a} inputMode="tel" value={ed.telephone} onChange={(e) => setEd({ ...ed, telephone: e.target.value })} placeholder="237…" />}</Champ>
                <Champ libelle="E-mail">{(a) => <Input {...a} type="email" value={ed.email} onChange={(e) => setEd({ ...ed, email: e.target.value })} />}</Champ>
                <Champ libelle="Catégorie">{(a) => <Input {...a} value={ed.categorie} onChange={(e) => setEd({ ...ed, categorie: e.target.value })} placeholder="médecin, commission, externe…" />}</Champ>
                <label className="flex items-center gap-2 self-end text-sm">
                  <input type="checkbox" checked={ed.actif} onChange={(e) => setEd({ ...ed, actif: e.target.checked })} /> Actif
                </label>
              </div>
              <DialogFooter className="mt-5">
                <Button type="button" variant="outline" onClick={() => setEd(null)}>Annuler</Button>
                <Button type="submit">Enregistrer</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// --- Documents imprimés ----------------------------------------------------------

type Societe = { nom: string; adresse: string; niu: string; cnps: string; telephone: string } | null;
const coordonnees = (s: Societe) => s ? <>{s.adresse}{s.adresse ? <br /> : null}NIU {s.niu || "—"}{s.cnps ? ` · ${s.cnps}` : ""}</> : null;

function DocRepartition({ lignes, totaux, periode, societe, valide }: { lignes: any[]; totaux: any; periode: string; societe: Societe; valide: boolean }) {
  const K = ["momo", "sesame", "sofina", "ccei", "total"] as const;
  return (
    <Feuille>
      <EnTeteDocument raisonSociale={societe?.nom ?? ""} coordonnees={coordonnees(societe)} nature="HONORAIRES MÉDECINS — RÉPARTITION DU PAIEMENT" periode={libellePeriode(periode)} />
      <TableauDocument>
        <thead><tr><th className="c">N°</th><th>Noms</th><th className="r">OM/MoMo</th><th className="r">SESAME</th><th className="r">SOFINA</th><th className="r">Chèques CCEI</th><th className="r">Total</th></tr></thead>
        <tbody>
          {lignes.map((l, i) => <tr key={String(l.medecinId)}><td className="c">{i + 1}</td><td>{l.fiche.nom}</td>{K.map((k) => <td key={k} className="r">{l.repartition[k] ? num(l.repartition[k]) : ""}</td>)}</tr>)}
          <tr className="appuyee"><td colSpan={2}>TOTAUX</td>{K.map((k) => <td key={k} className="r">{num(totaux?.[k] ?? 0)}</td>)}</tr>
        </tbody>
      </TableauDocument>
      <MentionDocument valide={valide} />
    </Feuille>
  );
}

function DocAttestation({ lignes, periode, societe, valide }: { lignes: any[]; periode: string; societe: Societe; valide: boolean }) {
  const tot = (k: string) => lignes.reduce((s, l) => s + l.attestation[k], 0);
  const debut = `${periode}-01`, fin = lignes[0]?.attestation.dateFacture ?? periode;
  return (
    <Feuille>
      <EnTeteDocument raisonSociale={societe?.nom ?? ""} coordonnees={coordonnees(societe)}
        nature="TABLEAU DES PRÉCOMPTES SUR HONORAIRES À REVERSER (5,5 % art. 92 bis / 11 % art. 93 bis du CGI)"
        periode={`du ${fmtDate(debut)} au ${fmtDate(fin)}`} />
      <TableauDocument>
        <thead><tr><th className="c">N°</th><th>Noms</th><th>NIU</th><th>N° facture</th><th>Date</th><th className="r">Revenu imposable</th><th className="r">Taux</th><th className="r">Base retenue</th><th className="r">CAC</th><th className="r">Total retenue</th><th className="r">Net à payer</th></tr></thead>
        <tbody>
          {lignes.map((l, i) => { const a = l.attestation; return (
            <tr key={String(l.medecinId)}><td className="c">{i + 1}</td><td>{a.nom}</td><td>{a.niu}</td><td>{a.numeroFacture}</td><td>{fmtDate(a.dateFacture)}</td>
              <td className="r">{num(a.revenuImposable)}</td><td className="r">{a.tauxBase} %</td><td className="r">{num(a.baseRetenue)}</td><td className="r">{num(a.cac)}</td><td className="r">{num(a.totalRetenue)}</td><td className="r">{num(a.netAPayer)}</td></tr>
          ); })}
          <tr className="appuyee"><td colSpan={5}>TOTAUX</td><td className="r">{num(tot("revenuImposable"))}</td><td /><td className="r">{num(tot("baseRetenue"))}</td><td className="r">{num(tot("cac"))}</td><td className="r">{num(tot("totalRetenue"))}</td><td className="r">{num(tot("netAPayer"))}</td></tr>
        </tbody>
      </TableauDocument>
      <MentionDocument valide={valide} />
    </Feuille>
  );
}

// --- Envoi des coupons ----------------------------------------------------------

const LIBELLE_STATUT: Record<string, string> = { envoye: "envoyé", simule: "simulé", echec: "échec" };

function EtatEnvoi({ e }: { e: { canal: string; statut: string; le: number; erreur?: string } }) {
  return (
    <span className={cn("block text-2xs font-normal", e.statut === "echec" ? "text-carmin" : "text-encre-pale")} title={e.erreur}>
      {e.canal === "whatsapp" ? "WhatsApp" : "E-mail"} {LIBELLE_STATUT[e.statut]} le {new Date(e.le).toLocaleDateString("fr-FR")}
    </span>
  );
}

function DialogueEnvoi({ lignes, periode, entiteId, valide, onFermer }: {
  lignes: any[]; periode: string; entiteId?: Id<"entites">; valide: boolean; onFermer: () => void;
}) {
  const envoyer = useAction(api.honorairesPdf.envoyerCoupons);
  const [wa, setWa] = React.useState(true);
  const [mail, setMail] = React.useState(false);
  const [enCours, setEnCours] = React.useState(false);
  const sansWa = lignes.filter((l) => !l.contact?.telephone).length;
  const sansMail = lignes.filter((l) => !l.contact?.email).length;
  const lancer = async () => {
    setEnCours(true);
    try {
      const r = await envoyer({ entiteId, periode, medecinIds: lignes.map((l) => l.medecinId), canaux: [...(wa ? ["whatsapp" as const] : []), ...(mail ? ["email" as const] : [])] });
      const resume = `${r.envoyes} envoyé(s) · ${r.simules} simulé(s) · ${r.echecs} échec(s)`;
      if (r.echecs) toast.warning("Envoi terminé avec des échecs", { description: `${resume}. Le détail est sur chaque ligne.` });
      else toast.success("Coupons envoyés", { description: r.simules && !r.envoyes ? `${resume} — l'envoi réel est fermé dans Paramètres.` : resume });
      onFermer();
    } catch (e) { toast.error("Envoi refusé", { description: messageErreur(e) }); }
    finally { setEnCours(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onFermer(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{lignes.length === 1 ? `Envoyer le coupon de ${lignes[0].fiche.nom}` : `Envoyer ${lignes.length} coupons`}</DialogTitle>
          <DialogDescription>
            {libellePeriode(periode)} · le PDF du coupon part en pièce jointe{valide ? "" : " (mois ouvert : coupon PROVISOIRE)"}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={wa} onChange={(e) => setWa(e.target.checked)} /> WhatsApp
            {lignes.length === 1 ? <span className="text-xs text-encre-pale">{lignes[0].contact?.telephone ?? "numéro manquant sur la fiche"}</span>
              : sansWa ? <span className="text-xs text-carmin">{sansWa} sans numéro</span> : null}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={mail} onChange={(e) => setMail(e.target.checked)} /> E-mail
            {lignes.length === 1 ? <span className="text-xs text-encre-pale">{lignes[0].contact?.email ?? "adresse manquante sur la fiche"}</span>
              : sansMail ? <span className="text-xs text-carmin">{sansMail} sans adresse</span> : null}</label>
          <p className="text-xs text-encre-pale">Un coupon sans coordonnée est noté en échec sur sa ligne ; les autres partent. Pour un envoi manuel, téléchargez le coupon et partagez-le vous-même.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFermer}>Annuler</Button>
          <Button disabled={enCours || (!wa && !mail)} onClick={() => void lancer()}>{enCours ? <Loader2Icon className="animate-spin" /> : <SendIcon />} Envoyer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Pièces jointes des comptes rendus (09/12/2026) — photos, PDF, Word, Excel ; 5 × 10 Mo au plus.
 * Les règles vivent dans `convex/lib/piecesJointes.ts` : l'écran les applique dès la sélection pour
 * prévenir tôt, le serveur les réapplique au fichier réellement stocké.
 */
import * as React from "react";
import { FileIcon, FileSpreadsheetIcon, FileTextIcon, ImageIcon, PaperclipIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  ACCEPT_PIECES, MAX_PIECES_JOINTES, famillePiece, refusPieceJointe, tailleLisible,
} from "../../../convex/lib/piecesJointes";

export interface PieceJointeVue { fichierId: string; nom: string; taille: number; url: string | null }

function IconePiece({ nom }: { nom: string }) {
  const f = famillePiece(nom);
  const C = f === "image" ? ImageIcon : f === "pdf" || f === "word" ? FileTextIcon : f === "excel" ? FileSpreadsheetIcon : FileIcon;
  return <C className="h-3.5 w-3.5 shrink-0 text-ocean-profond" aria-hidden="true" />;
}

/** Liste des pièces d'un compte rendu ; `onRetirer` absent = lecture seule. */
export function ListePiecesJointes({ pieces, onRetirer }: { pieces?: PieceJointeVue[] | null; onRetirer?: (fichierId: string) => void }) {
  if (!pieces?.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Pièces jointes">
      {pieces.map((p) => (
        <li key={p.fichierId} className="flex max-w-full items-center gap-1 rounded-md border border-filet bg-papier px-2 py-1 text-2xs">
          <IconePiece nom={p.nom} />
          {p.url ? (
            <a href={p.url} target="_blank" rel="noreferrer" className="truncate font-medium text-ocean-profond hover:underline" title={p.nom}>{p.nom}</a>
          ) : (
            <span className="truncate" title={p.nom}>{p.nom}</span>
          )}
          <span className="shrink-0 text-encre-pale">{tailleLisible(p.taille)}</span>
          {onRetirer ? (
            <button type="button" onClick={() => onRetirer(p.fichierId)} className="shrink-0 rounded-sm p-0.5 text-encre-pale hover:bg-carmin/10 hover:text-carmin" aria-label={`Retirer ${p.nom}`} title="Retirer cette pièce">
              <XIcon className="h-3 w-3" />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Sélection de nouveaux fichiers, contrôlés à la sélection. `dejaJointes` compte ceux déjà portés. */
export function ChoixPiecesJointes({ fichiers, setFichiers, dejaJointes, disabled }: {
  fichiers: File[]; setFichiers: (f: File[]) => void; dejaJointes: number; disabled?: boolean;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  const restantes = MAX_PIECES_JOINTES - dejaJointes - fichiers.length;
  const ajouter = (liste: FileList | null) => {
    if (!liste) return;
    const acceptes: File[] = [];
    for (const f of Array.from(liste)) {
      const refus = refusPieceJointe({ nom: f.name, taille: f.size }, dejaJointes + fichiers.length + acceptes.length);
      if (refus) toast.error("Pièce jointe refusée", { description: refus });
      else acceptes.push(f);
    }
    setFichiers([...fichiers, ...acceptes]);
    if (ref.current) ref.current.value = "";
  };
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={ref} type="file" multiple accept={ACCEPT_PIECES} className="hidden" onChange={(e) => ajouter(e.target.files)} />
        <Button type="button" size="sm" variant="outline" disabled={disabled || restantes <= 0} onClick={() => ref.current?.click()}>
          <PaperclipIcon /> Joindre des fichiers
        </Button>
        <span className="text-2xs text-encre-pale">
          Photos, PDF, Word ou Excel · 10 Mo max · {Math.max(0, restantes)} sur {MAX_PIECES_JOINTES} encore possible{restantes > 1 ? "s" : ""}
        </span>
      </div>
      {fichiers.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Fichiers à joindre">
          {fichiers.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md border border-dashed border-ocean-ciel bg-ocean-brume/30 px-2 py-1 text-2xs">
              <IconePiece nom={f.name} />
              <span className="max-w-[12rem] truncate" title={f.name}>{f.name}</span>
              <span className="text-encre-pale">{tailleLisible(f.size)}</span>
              <button type="button" onClick={() => setFichiers(fichiers.filter((_, j) => j !== i))} className="rounded-sm p-0.5 text-encre-pale hover:text-carmin" aria-label={`Ne pas joindre ${f.name}`}>
                <XIcon className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Envoie les fichiers au stockage puis les rattache au compte rendu. Continue malgré un échec
 * isolé et rend le compte des réussites et des refus — le texte du compte rendu, lui, est déjà
 * enregistré : une pièce refusée ne doit pas faire croire que tout a échoué.
 */
export async function envoyerPiecesJointes(
  fichiers: File[], compteRenduId: string,
  genererUrl: () => Promise<string>,
  ajouter: (a: { compteRenduId: any; fichierId: any; nom: string }) => Promise<unknown>,
): Promise<{ jointes: number; erreurs: string[] }> {
  let jointes = 0;
  const erreurs: string[] = [];
  for (const f of fichiers) {
    try {
      const url = await genererUrl();
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
      if (!res.ok) throw new Error(`envoi refusé (${res.status})`);
      const { storageId } = await res.json();
      await ajouter({ compteRenduId, fichierId: storageId, nom: f.name });
      jointes++;
    } catch (e: any) {
      erreurs.push(`${f.name} : ${e?.message ?? String(e)}`);
    }
  }
  return { jointes, erreurs };
}

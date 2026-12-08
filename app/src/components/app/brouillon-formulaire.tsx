/**
 * Brouillon conservé d'un formulaire (08/12/2026) — voir `lib/brouillonFormulaire.ts`.
 *
 * Usage, dans un écran dont le formulaire vit dans un état React :
 *
 *   const valeur = React.useMemo(() => ({ f, lignes }), [f, lignes]);
 *   const brouillon = useFormulaireConserve(ouvert ? `commande:${entiteId}:nouvelle` : null, valeur,
 *     (v) => { setF(v.f); setLignes(v.lignes); });
 *   …
 *   <BandeauBrouillonRestaure brouillon={brouillon} />
 *   …après un enregistrement réussi : brouillon.effacer();
 *
 * `cle` nulle = formulaire fermé : rien n'est lu ni écrit. À l'ouverture, un brouillon existant
 * est restauré et le bandeau le dit ; fermer sans enregistrer le CONSERVE (c'est tout l'objet :
 * une fenêtre fermée par accident ne perd plus rien), « Repartir de zéro » l'abandonne.
 */
import * as React from "react";
import { HistoryIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  effacerBrouillonFormulaire, ecrireBrouillonFormulaire, lireBrouillonFormulaire, memeValeur,
} from "@/lib/brouillonFormulaire";

export function useFormulaireConserve<T>(
  cle: string | null, valeur: T, restaurer: (v: T) => void,
  /** Une valeur « vide » n'est pas un brouillon, même si elle diffère du départ (ligne vidée). */
  estVide?: (v: T) => boolean,
) {
  const estVideRef = React.useRef(estVide);
  estVideRef.current = estVide;
  const [restaureLe, setRestaureLe] = React.useState<number | null>(null);
  // L'état de départ du formulaire ouvert sous `cle` : la référence de « rien n'a été saisi ».
  const depart = React.useRef<{ cle: string; valeur: T } | null>(null);
  const valeurRef = React.useRef(valeur);
  valeurRef.current = valeur;
  const restaurerRef = React.useRef(restaurer);
  restaurerRef.current = restaurer;

  React.useEffect(() => {
    if (!cle) { depart.current = null; setRestaureLe(null); return; }
    depart.current = { cle, valeur: valeurRef.current };
    const b = lireBrouillonFormulaire<T>(cle);
    if (b && !memeValeur(b.valeur, valeurRef.current) && !estVideRef.current?.(b.valeur)) {
      restaurerRef.current(b.valeur);
      setRestaureLe(b.enregistreLe);
    } else {
      setRestaureLe(null);
    }
  }, [cle]);

  React.useEffect(() => {
    const d = depart.current;
    if (!cle || !d || d.cle !== cle) return;
    if (estVideRef.current?.(valeur)) effacerBrouillonFormulaire(cle);
    else ecrireBrouillonFormulaire(cle, valeur, d.valeur);
  }, [cle, valeur]);

  /** À appeler après un enregistrement réussi. */
  const effacer = React.useCallback(() => {
    if (cle) effacerBrouillonFormulaire(cle);
    setRestaureLe(null);
  }, [cle]);

  /** Abandonne le brouillon restauré et remet le formulaire dans son état de départ. */
  const repartir = React.useCallback(() => {
    const d = depart.current;
    if (d) restaurerRef.current(d.valeur);
    effacer();
  }, [effacer]);

  return { restaureLe, effacer, repartir };
}

export type FormulaireConserve = ReturnType<typeof useFormulaireConserve>;

/** « Brouillon du 08/12 à 14 h 32 restauré » — n'apparaît que si un brouillon a été repris. */
export function BandeauBrouillonRestaure({ brouillon }: { brouillon: FormulaireConserve }) {
  if (!brouillon.restaureLe) return null;
  const d = new Date(brouillon.restaureLe);
  const quand = `${d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })} à ${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-ocre bg-ocre-clair/40 px-3 py-2 text-xs" role="status">
      <HistoryIcon className="h-4 w-4 shrink-0 text-ocre" aria-hidden="true" />
      <span className="flex-1">
        <strong>Saisie non enregistrée du {quand} restaurée.</strong> Vérifiez-la avant d'enregistrer.
      </span>
      <Button type="button" size="sm" variant="outline" onClick={brouillon.repartir}>Repartir de zéro</Button>
    </div>
  );
}

/**
 * Socle commun des trois onglets du récapitulatif salaires.
 *
 *  - données Convex de la période (bulletins réactifs, saisies brutes, barème) ;
 *  - brouillon de saisie avec ENREGISTREMENT AUTOMATIQUE (plus de bouton
 *    « Enregistrer » par ligne) et remise à zéro au changement de période ;
 *  - aperçu calculé côté client avec le moteur pur `convex/lib/paie.ts` ;
 *  - barre de contrôle, tuiles de synthèse et légende partagées.
 *
 * Les formules ne bougent pas : elles sont dans `convex/lib/paie.ts` (CLAUDE.md,
 * « Format de paie de référence »).
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { augmentationAnciennete, controlerAnciennete } from "../../../convex/lib/anciennete";
import { toast } from "sonner";
import { ChevronDownIcon, PrinterIcon, SearchIcon, XIcon } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useEntite } from "@/app/EntiteActive";
import type { Id } from "../../../convex/_generated/dataModel";
import type { BulletinPeriode } from "../../../convex/lib/calculBulletins";
import { baremeDepuisDocument, computeBulletin, type Bareme, type Bulletin, type SaisieMois } from "../../../convex/lib/paie";
import { subitLesRetenues } from "../../../convex/lib/societes";
import { rubriquesDeLaSaisie } from "../../../convex/lib/rubriques";
import { allocationConge } from "../../../convex/lib/allocationConge";
import { bornesPeriode, joursDuMois } from "../../../convex/lib/periode";
import { fcfa, libellePeriode, messageErreur, num, pct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SelecteurPeriode } from "@/components/app/selecteur-periode";
import { StatutMois } from "@/components/app/statut";
import { BoutonConfirmation } from "@/components/app/bouton-action";
import { GrilleTuiles, Tuile } from "@/components/app/tuile";
import { Montant } from "@/components/app/montant";
import type { EmployeFiche } from "@/components/app/fiche-employe";
import { ecrireBrouillonRecap, lireBrouillonRecap } from "@/lib/brouillonRecap";
import { CHAMPS_REPORTES, estIssueDuPlanning } from "../../../convex/lib/reportPrimes";

// --- Champs de saisie du mois -------------------------------------------------

export type Champ =
  | "joursTravailles" | "primesVariables" | "transport" | "primeAssiduite" | "indemniteLogement"
  | "heuresSup" | "anciennete" | "ancienneteSeparee" | "sanctions" | "absences" | "dettesSoins" | "acompte" | "mutuellePct"
  // Primes du DIPE ajoutées au récapitulatif le 21/10/2026 (demande de la responsable RH).
  | "primeSalissure" | "primePanier" | "primeLait" | "indemniteRepresentation" | "indemniteVehicule" | "primeCaisse" | "primeRendement" | "indemniteOutillage" | "gratification";

export const CHAMPS: Champ[] = [
  "joursTravailles", "primesVariables", "transport", "primeAssiduite", "indemniteLogement",
  "heuresSup", "anciennete", "ancienneteSeparee", "sanctions", "absences", "dettesSoins", "acompte", "mutuellePct",
  "primeSalissure", "primePanier", "primeLait", "indemniteRepresentation", "indemniteVehicule", "primeCaisse", "primeRendement", "indemniteOutillage", "gratification",
];

export const DEFAUT: Record<Champ, number> = {
  joursTravailles: 30, primesVariables: 0, transport: 0, primeAssiduite: 0, indemniteLogement: 0,
  heuresSup: 0, anciennete: 0, ancienneteSeparee: 0, sanctions: 0, absences: 0, dettesSoins: 0, acompte: 0, mutuellePct: 0,
  primeSalissure: 0, primePanier: 0, primeLait: 0, indemniteRepresentation: 0, indemniteVehicule: 0, primeCaisse: 0, primeRendement: 0, indemniteOutillage: 0, gratification: 0,
};

/** Libellé court de chaque champ (en-têtes, libellés accessibles). */
export const LIBELLE: Record<Champ, string> = {
  joursTravailles: "Jours travaillés", primesVariables: "Primes fixes", transport: "Prime transport",
  primeAssiduite: "Prime assiduité", indemniteLogement: "Indemnité logement", heuresSup: "Heures supplémentaires",
  // ⚠️ Les deux libellés étaient inversés dans leur effet : `ancienneteSeparee` s'appelait
  // « Ancienneté » tout court, alors que c'est l'AUGMENTATION de l'année — indicative, comptée
  // nulle part depuis le 05/11/2026 (A-VERIFIER R-2a). Saisir le montant global dans cette case
  // le ferait maintenant disparaître du brut : le libellé doit lever tout doute.
  anciennete: "Ancienneté (montant total)", ancienneteSeparee: "Dont augmentation (indicatif)", sanctions: "Sanctions", absences: "Absences", dettesSoins: "Dettes de soins",
  acompte: "Acompte", mutuellePct: "Mutuelle",
  primeSalissure: "Prime salissure", primePanier: "Prime panier", primeLait: "Prime lait", indemniteRepresentation: "Ind. représentation", indemniteVehicule: "Ind. véhicule / moto", primeCaisse: "Prime caisse", primeRendement: "Prime rendement", indemniteOutillage: "Ind. outillage", gratification: "Gratification",
};

export const UNITE: Record<Champ, string> = {
  joursTravailles: "j", primesVariables: "FCFA", transport: "FCFA", primeAssiduite: "FCFA", indemniteLogement: "FCFA",
  heuresSup: "FCFA", anciennete: "FCFA", ancienneteSeparee: "FCFA", sanctions: "FCFA", absences: "FCFA", dettesSoins: "FCFA", acompte: "FCFA",
  mutuellePct: "%",
  primeSalissure: "FCFA", primePanier: "FCFA", primeLait: "FCFA", indemniteRepresentation: "FCFA", indemniteVehicule: "FCFA", primeCaisse: "FCFA", primeRendement: "FCFA", indemniteOutillage: "FCFA", gratification: "FCFA",
};

export const SOCIETES = ["SESAME", "SOFINA", "SGC"] as const;
export type Societe = (typeof SOCIETES)[number];

export type Valeurs = Record<Champ, number>;
export type BulletinLigne = BulletinPeriode;

/** Bornes de validation du dialogue de saisie (reprises du modèle du directeur). */
/**
 * L'augmentation d'ancienneté à proposer pour un couple, et les contrôles associés (lot R10, A6).
 *
 * `anciennete` porte le montant TOTAL — c'est lui qui est payé ; `ancienneteSeparee` porte
 * l'augmentation de l'année, indicative et comptée nulle part depuis le 05/11/2026. Inverser les
 * deux cases fait donc DISPARAÎTRE le montant du brut : d'où les contrôles.
 */
export function aideAnciennete(
  valeurs: Valeurs,
  cle: string,
  anciennetePrec: { anciennetes: Record<string, number> } | undefined,
) {
  const precedente = anciennetePrec?.anciennetes[cle];
  const augmentation = augmentationAnciennete(precedente, valeurs.anciennete);
  return {
    augmentation,
    erreurs: controlerAnciennete({
      anciennete: valeurs.anciennete,
      ancienneteSeparee: valeurs.ancienneteSeparee,
      precedente,
    }),
    /** Vrai si la proposition diffère de ce qui est saisi : l'écran peut offrir de l'appliquer. */
    aProposer: augmentation.proposee > 0 && augmentation.proposee !== (valeurs.ancienneteSeparee ?? 0),
  };
}

export function validerValeurs(v: Valeurs): Partial<Record<Champ, string>> {
  const err: Partial<Record<Champ, string>> = {};
  if (v.joursTravailles < 0 || v.joursTravailles > 31) err.joursTravailles = "Entre 0 et 31 jours.";
  if (v.mutuellePct < 0 || v.mutuellePct > 100) err.mutuellePct = "Pourcentage entre 0 et 100.";
  for (const c of CHAMPS) {
    if (c === "joursTravailles" || c === "mutuellePct") continue;
    if (v[c] < 0) err[c] = "Montant négatif interdit.";
  }
  return err;
}

// --- Données de la période ---------------------------------------------------

export function useRecapPaie(periode: string) {
  const { entiteId } = useEntite();
  const entiteIdTyped = entiteId as Id<"entites"> | undefined;
  const paie = useQuery(api.payroll.bulletinsDuMois, entiteIdTyped ? { entiteId: entiteIdTyped, periode } : "skip");
  const saisies = useQuery(api.payroll.saisiesDuMois, entiteIdTyped ? { entiteId: entiteIdTyped, periode } : "skip");
  const bareme = useQuery(api.bareme.pourPeriode, { periode });
  // L'ancienneté du mois précédent, pour PROPOSER l'augmentation de l'année (lot R10, A6).
  // Requête séparée : l'écran fonctionne sans elle, et un mois précédent absent ne doit pas
  // empêcher de saisir.
  const anciennetePrec = useQuery(api.payroll.anciennetePrecedente, entiteIdTyped ? { entiteId: entiteIdTyped, periode } : "skip");
  const saisir = useMutation(api.payroll.saisirMois);
  const generer = useMutation(api.payroll.genererEtCloturer);
  const modifierEmploye = useMutation(api.employes.modifier);
  const creerEmployeBrut = useMutation(api.employes.creer);
  const creerEmploye = React.useCallback((a: any) => creerEmployeBrut({ ...a, entiteId: entiteIdTyped }), [creerEmployeBrut, entiteIdTyped]);

  const cloture = paie?.cloture ?? false;
  const bulletins: BulletinLigne[] = (paie?.bulletins ?? []) as BulletinLigne[];

  return {
    paie, saisies, bareme, saisir, generer, modifierEmploye, creerEmploye, cloture, bulletins,
    anciennetePrec,
  };
}

export type RecapPaie = ReturnType<typeof useRecapPaie>;

// --- Brouillon avec enregistrement automatique ------------------------------

export type EtatLigne = "modifie" | "enregistrement" | "enregistre";

/**
 * Le brouillon est indexé par COUPLE (employé, société) — la clé `BulletinPeriode.cle` — et remis
 * à zéro à chaque changement de période : une valeur tapée en septembre ne réapparaît plus en
 * octobre, et la part versée par SOFINA ne se mélange pas à celle de SGC.
 * Chaque modification programme un enregistrement 800 ms plus tard ; `flush`
 * l'exécute tout de suite (sortie de champ, fermeture d'un dialogue).
 */
export function useBrouillon(recap: RecapPaie, periode: string) {
  const { saisies, saisir, cloture, bulletins } = recap;
  const { entiteId } = useEntite();
  // Le brouillon est attaché à SA clé (société + période) : au changement de mois, l'ancien ne
  // peut ni s'afficher ni s'écrire sous la clé du nouveau, même le temps d'un rendu.
  const cleCourante = `${entiteId ?? ""}|${periode}`;
  const [porte, setPorte] = React.useState<{ cle: string; lignes: Record<string, Partial<Valeurs>> }>({ cle: "", lignes: {} });
  const brouillon = porte.cle === cleCourante ? porte.lignes : {};
  const setBrouillon = React.useCallback(
    (f: (b: Record<string, Partial<Valeurs>>) => Record<string, Partial<Valeurs>>) =>
      setPorte((p) => ({ cle: cleCourante, lignes: f(p.cle === cleCourante ? p.lignes : {}) })),
    [cleCourante],
  );
  const [etats, setEtats] = React.useState<Record<string, EtatLigne>>({});
  /** Lignes restaurées du navigateur au chargement, en attente d'une décision de la RH. */
  const [restaurees, setRestaurees] = React.useState<string[]>([]);
  const brouillonRef = React.useRef(brouillon);
  brouillonRef.current = brouillon;
  const minuteries = React.useRef<Record<string, number>>({});

  // Changement de société ou de période : on repart du brouillon conservé dans le navigateur
  // pour CETTE clé, s'il y en a un — présenté, jamais renvoyé au serveur en silence.
  React.useEffect(() => {
    for (const t of Object.values(minuteries.current)) window.clearTimeout(t);
    minuteries.current = {};
    const garde = entiteId ? lireBrouillonRecap(entiteId, periode) : null;
    const lignes = (garde?.lignes ?? {}) as Record<string, Partial<Valeurs>>;
    setPorte({ cle: cleCourante, lignes });
    setEtats(Object.fromEntries(Object.keys(lignes).map((id) => [id, "modifie" as EtatLigne])));
    setRestaurees(Object.keys(lignes));
  }, [cleCourante, entiteId, periode]);

  // Toute frappe est conservée dans le navigateur tant qu'elle n'est pas enregistrée.
  React.useEffect(() => {
    if (!entiteId || porte.cle !== cleCourante) return;
    ecrireBrouillonRecap(entiteId, periode, porte.lignes as Record<string, Record<string, number>>);
  }, [porte, cleCourante, entiteId, periode]);

  // Primes reprises du dernier mois saisi (08/12/2026) : le serveur les a déjà comptées dans le
  // bulletin ; l'écran part des mêmes valeurs pour afficher ce qui a été calculé.
  const reports = React.useMemo(
    () => Object.fromEntries(bulletins.filter((b) => b.report).map((b) => [b.cle, b.report!.valeurs])) as Record<string, Partial<Valeurs>>,
    [bulletins],
  );

  // Une saisie créée par le planning (jours seuls) laisse passer le report pour les primes,
  // comme le fait le serveur (`lib/reportPrimes.reportApplicable`).
  const serveur = React.useCallback(
    (id: string, c: Champ): number | undefined => {
      const s = saisies?.[id] as (Partial<Valeurs> & { issueDuPlanning?: boolean }) | undefined;
      const r = reports[id];
      if (r && estIssueDuPlanning(s) && (CHAMPS_REPORTES as readonly string[]).includes(c)) return r[c] ?? s?.[c];
      return s?.[c] ?? (s ? undefined : r?.[c]);
    },
    [saisies, reports],
  );

  const val = React.useCallback(
    (id: string, c: Champ): number => brouillon[id]?.[c] ?? serveur(id, c) ?? DEFAUT[c],
    [brouillon, serveur]
  );

  /** Valeurs complètes d'un couple (employé, société) : brouillon + saisie serveur + report + défauts. */
  const valeurs = React.useCallback(
    (id: string): Valeurs => Object.fromEntries(CHAMPS.map((c) => [c, val(id, c)])) as Valeurs,
    [val]
  );

  const enregistrer = React.useCallback(
    async (id: string, patch?: Partial<Valeurs>) => {
      window.clearTimeout(minuteries.current[id]);
      const courant = { ...(brouillonRef.current[id] ?? {}), ...(patch ?? {}) };
      if (Object.keys(courant).length === 0) return;
      // La ligne ENTIÈRE est enregistrée, primes reportées comprises : modifier une case d'une
      // ligne reportée la transforme en saisie ordinaire, sans perdre les autres primes.
      const base = Object.fromEntries(
        CHAMPS.map((c) => [c, courant[c] ?? serveur(id, c) ?? DEFAUT[c]])
      ) as Valeurs;
      setEtats((e) => ({ ...e, [id]: "enregistrement" }));
      try {
        // `id` est la clé du couple : `<employeId>:<SOCIETE>`. Chaque société saisit sa part.
        const [employeId, societe] = id.split(":");
        await saisir({
          employeId: employeId as Id<"employes">,
          societe: societe as Societe | undefined,
          periode,
          valeurs: { ...base, absencesJours: (saisies?.[id] as any)?.absencesJours ?? 0 },
        });
        // On ne retire du brouillon que ce qui vient d'être enregistré : une valeur
        // tapée pendant l'aller-retour serveur reste en attente.
        setBrouillon((b) => {
          const cur = b[id];
          if (!cur) return b;
          const reste: Partial<Valeurs> = { ...cur };
          for (const c of CHAMPS) if (reste[c] === base[c]) delete reste[c];
          const out = { ...b };
          if (Object.keys(reste).length) out[id] = reste;
          else delete out[id];
          return out;
        });
        setRestaurees((r) => r.filter((x) => x !== id));
        setEtats((e) => ({ ...e, [id]: "enregistre" }));
        window.setTimeout(() => setEtats((e) => (e[id] === "enregistre" ? { ...e, [id]: undefined as any } : e)), 2500);
      } catch (err) {
        setEtats((e) => ({ ...e, [id]: "modifie" }));
        toast.error("La saisie n'a pas été enregistrée", {
          description: `${messageErreur(err)} — elle reste conservée sur cet appareil.`,
        });
      }
    },
    [periode, saisies, saisir, serveur, setBrouillon]
  );

  /** Abandonne la saisie en attente d'UNE ligne : elle revient aux valeurs du serveur. */
  const abandonner = React.useCallback((id: string) => {
    window.clearTimeout(minuteries.current[id]);
    setBrouillon((b) => {
      if (!b[id]) return b;
      const out = { ...b };
      delete out[id];
      return out;
    });
    setEtats((e) => {
      const out = { ...e };
      delete out[id];
      return out;
    });
    setRestaurees((r) => r.filter((x) => x !== id));
  }, [setBrouillon]);

  /** Enregistre toutes les lignes restaurées du navigateur. */
  const enregistrerRestaurees = React.useCallback(async () => {
    for (const id of restaurees) await enregistrer(id);
  }, [restaurees, enregistrer]);

  /** Abandonne les lignes restaurées : on revient aux valeurs du serveur. */
  const abandonnerRestaurees = React.useCallback(() => {
    setBrouillon((b) => {
      const out = { ...b };
      for (const id of restaurees) delete out[id];
      return out;
    });
    setEtats((e) => {
      const out = { ...e };
      for (const id of restaurees) delete out[id];
      return out;
    });
    setRestaurees([]);
  }, [restaurees, setBrouillon]);

  const set = React.useCallback(
    (id: string, c: Champ, v: number, auto = true) => {
      if (cloture) return;
      // Mêmes bornes que le serveur, appliquées à la frappe : pas de 445 654 688 % de mutuelle.
      if (c === "mutuellePct") v = Math.min(100, Math.max(0, v));
      else if (c === "joursTravailles") v = Math.min(31, Math.max(0, v));
      else v = Math.max(0, v);
      setBrouillon((b) => ({ ...b, [id]: { ...b[id], [c]: v } }));
      setEtats((e) => ({ ...e, [id]: "modifie" }));
      if (auto) {
        window.clearTimeout(minuteries.current[id]);
        minuteries.current[id] = window.setTimeout(() => void enregistrer(id), 800);
      }
    },
    [cloture, enregistrer, setBrouillon]
  );

  const flush = React.useCallback((id: string) => void enregistrer(id), [enregistrer]);
  const modifie = React.useCallback((id: string) => !!brouillon[id], [brouillon]);
  /**
   * `modifie(id)` répond pour TOUTE la ligne (une seule saisie en attente suffit pour la lever) —
   * correct pour le badge « Modifié… » de la ligne, mais trompeur si on l'utilise pour surligner
   * une cellule précise : saisir Mutuelle % surlignait alors Sanctions, Dettes de soins, Acompte…
   * toute la ligne, en ocre, comme si elles avaient toutes une saisie en attente — la RH a vu une
   * valeur juste tapée ailleurs « apparaître » dans Sanctions, qui n'a jamais changé. `champs`
   * accepte aussi un tableau pour les cellules composées (ex. le popover Primes fixes / congé, qui
   * recouvre 14 rubriques à la fois) : surligné si AU MOINS une d'elles a une saisie en attente.
   */
  const modifieChamp = React.useCallback(
    (id: string, champs: Champ | Champ[]) => {
      const b = brouillon[id];
      if (!b) return false;
      const liste = Array.isArray(champs) ? champs : [champs];
      return liste.some((c) => b[c] !== undefined);
    },
    [brouillon]
  );
  const etat = React.useCallback((id: string): EtatLigne | undefined => etats[id], [etats]);

  /** Le mois de la saisie reprise pour ce couple, s'il n'a pas encore de saisie propre. */
  const reporteDe = React.useCallback(
    (id: string): string | null =>
      (saisies?.[id] && !estIssueDuPlanning(saisies[id] as { issueDuPlanning?: boolean }) ? null : bulletins.find((b) => b.cle === id)?.report?.de ?? null),
    [saisies, bulletins],
  );

  return {
    val, valeurs, set, flush, enregistrer, modifie, modifieChamp, etat, cloture, reporteDe,
    restaurees, enregistrerRestaurees, abandonnerRestaurees, abandonner,
    /** Valeurs du serveur seules (saisie, sinon report, sinon défauts), sans le brouillon. */
    valeursServeur: (id: string): Valeurs =>
      Object.fromEntries(CHAMPS.map((c) => [c, serveur(id, c) ?? DEFAUT[c]])) as Valeurs,
  };
}

export type Brouillon = ReturnType<typeof useBrouillon>;

// --- Aperçu calculé côté client ----------------------------------------------

/** Projection du document `baremes` vers l'entrée du moteur (même mapping que le serveur). */
export function baremeClient(b: any): Bareme | null {
  // Même projection que le serveur (`lib/paie.baremeDepuisDocument`). L'ancienne copie locale
  // avait perdu les corrections R2 : l'aperçu de la fenêtre de saisie calculait un autre net.
  return b ? baremeDepuisDocument(b) : null;
}

/**
 * Recalcule un bulletin à partir de valeurs non encore enregistrées.
 * Les lignes libres du registre « Primes & charges » sont reprises du bulletin
 * courant (codes PRIME / RETENUE) ; congés et jours de base aussi.
 */
export function apercuBulletin(b: BulletinLigne, v: Valeurs, bareme: Bareme | null): Bulletin | null {
  if (!bareme) return null;
  const d = b.details;
  const s: SaisieMois = {
    ...v,
    // journalier = brut ÷ joursBase → on retrouve la base de jours de la fiche employé.
    joursBase: d && d.salaireJournalier > 0 ? Math.round(b.salaireBase / d.salaireJournalier) : 30,
    congesPris: d?.congesPris ?? 0,
    congesAcquis: d?.congesAcquis ?? 0,
    congesRestants: d?.congesRestants,
  };
  // Les trois ingrédients que le serveur passe au moteur, et que cet aperçu doit passer aussi.
  // Sans eux il affichait un brut qui n'était pas celui du bulletin : écarts É1 et É2 de
  // `docs/coherence/ECARTS-CHIFFRES-DERIVES.md`.
  //
  // 1. Les primes nommées du DIPE, traduites en codes de rubrique par la règle PARTAGÉE. L'aperçu
  //    n'en traduisait aucune : taper une prime de panier ne faisait pas bouger le brut affiché.
  // 2. L'allocation de congé, RECALCULÉE — pas reçue : son assiette est `salaire de base +
  //    ancienneté`, et l'ancienneté est éditable ici. Même fonction, mêmes dates, mêmes règles que
  //    le serveur, qui les expose sur `b.allocation`.
  // 3. Les lignes libres du registre « Primes & charges », déjà reprises du bulletin courant.
  const alloc = b.allocation
    ? allocationConge({ assiette: b.salaireBase + (v.anciennete ?? 0), ...b.allocation })
    : null;
  const extras = {
    primes: b.lignesGain.filter((l) => l.code === "PRIME").map((l) => ({ libelle: l.libelle, montant: l.gain })),
    charges: b.cotisations.filter((l) => l.code === "RETENUE").map((l) => ({ libelle: l.libelle, montant: l.retenue })),
    rubriques: rubriquesDeLaSaisie(v as unknown as Record<string, unknown>),
    ...(alloc ? { allocationConge: alloc.montant } : {}),
    // SESAME et SOFINA déduisent elles-mêmes : comme au serveur, leur aperçu ne porte que le net.
    // L'aperçu l'oubliait et affichait des retenues que le bulletin n'a pas.
    ...(subitLesRetenues(b.societe as any) ? {} : { sansRetenues: true as const }),
  };
  try {
    return computeBulletin(b.salaireBase, s, bareme, extras);
  } catch {
    return null;
  }
}

// --- Totaux ---------------------------------------------------------------------

export function totaux(bulletins: BulletinLigne[]) {
  const t = (k: string) => bulletins.reduce((s, b) => s + (((b.details ?? {}) as any)[k] ?? 0), 0);
  const netSociete = Object.fromEntries(
    SOCIETES.map((s) => [s, bulletins.filter((b) => b.societe === s).reduce((x, b) => x + b.net, 0)])
  ) as Record<Societe, number>;
  const total1 = t("total1");
  const total2 = t("total2");
  const net = bulletins.reduce((s, b) => s + b.net, 0);
  return {
    effectif: bulletins.length,
    salaireBase: t("salaireBase"),
    primes: t("primes") + t("indemniteConges"),
    heuresSup: t("heuresSup"),
    anciennete: t("anciennete"),
    ancienneteSeparee: t("ancienneteSeparee"),
    total1,
    acompteImpotsCnps: t("acompteImpotsCnps"),
    // Les deux colonnes issues de la séparation du 21/10/2026 : l'acompte saisi d'un côté,
    // les retenues fiscales et sociales de l'autre.
    acompte: bulletins.reduce(
      (x, b) => x + (b.cotisations.find((c) => c.libelle === "Acompte")?.retenue ?? 0),
      0,
    ),
    chargesSalariales: t("chargesSalariales"),
    mutuelle: t("mutuelle"),
    total2,
    net,
    retenues: total1 - total2,
    netSociete,
  };
}

// --- Composants partagés ---------------------------------------------------------

/** Ligne « Taux du mois » compacte, détail dans un popover. */
export function TauxDuMois({ bareme, periode, long }: { bareme: any; periode: string; long?: boolean }) {
  if (!bareme) return null;
  const items: [string, string][] = [
    ["Plafond CNPS", fcfa(bareme.plafondCnps)],
    ["CNPS salarié (PVID)", pct(bareme.tauxPvidSal, 2)],
    ["CFC salarié", pct(bareme.tauxCfcSal, 2)],
    ["Abattement IRPP annuel", fcfa(bareme.abattementIrppAnnuel ?? 500000)],
    ["CAC (sur IRPP)", pct(bareme.tauxCac, 2)],
    ["Prestations familiales", pct(bareme.tauxPf, 2)],
    ["PVID patronal", pct(bareme.tauxPvidPat, 2)],
    ["Accidents du travail", pct(bareme.tauxAtmp, 2)],
    ["FNE", pct(bareme.tauxFne, 2)],
    ["CFC patronal", pct(bareme.tauxCfcPat, 2)],
    ["TDL", (bareme.tdlActif ?? true) ? "appliquée" : "non appliquée"],
    ["RAV", (bareme.ravActif ?? true) ? "appliquée" : "non appliquée"],
  ];
  return (
    <div className="flex items-center gap-2 whitespace-nowrap text-xs text-encre-douce">
      <span className="font-semibold text-encre">Taux du mois</span>
      {long ? (
        <span className="hidden items-center gap-2 2xl:inline-flex">
          <span className="font-mono tabular-nums">CNPS {pct(bareme.tauxPvidSal, 2)}</span>
          <span className="text-encre-pale">·</span>
          <span className="font-mono tabular-nums">CFC {pct(bareme.tauxCfcSal, 2)}</span>
          <span className="text-encre-pale">·</span>
          <span className="font-mono tabular-nums">CAC {pct(bareme.tauxCac, 2)}</span>
        </span>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-sm font-medium text-ocean-profond hover:underline"
          >
            Barème {bareme.effectiveFrom?.slice(0, 7)}
            <ChevronDownIcon className="h-3.5 w-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[26rem]">
          <div className="mb-2 text-sm font-semibold">Taux du mois — {libellePeriode(periode)}</div>
          <p className="mb-3 text-xs text-encre-douce">
            Lus dans le barème applicable ({bareme.source}, effectif depuis le{" "}
            {new Date(bareme.effectiveFrom + "T00:00:00").toLocaleDateString("fr-FR")}). Ils alimentent tous les
            bulletins de la période.
          </p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            {items.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-2 border-b border-filet-clair pb-1">
                <dt className="text-encre-douce">{k}</dt>
                <dd className="font-mono tabular-nums font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 text-right">
            <Link to="/bareme" className="text-xs font-medium text-ocean-profond hover:underline">
              Ouvrir le barème →
            </Link>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** Barre de contrôle slim (règle « premier regard » de la charte) : ~50 px. */
export function BarreRecap({
  periode,
  onPeriode,
  recap,
  tauxLong,
  actions,
}: {
  periode: string;
  onPeriode: (p: string) => void;
  recap: RecapPaie;
  tauxLong?: boolean;
  /** Actions propres à l'écran (fiche employé, champs persistants…), à gauche de « Imprimer ». */
  actions?: React.ReactNode;
}) {
  // `entiteIdTyped` du hook `useRecapPaie` n'est pas dans cette portée : BarreRecap est un autre
  // composant du même fichier. Il lit la société active par le contexte, comme tout le monde.
  const { entiteId: entiteActiveBrute } = useEntite();
  const entiteActive = entiteActiveBrute as Id<"entites"> | undefined;

  const { cloture, bulletins, generer, paie, bareme } = recap;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-filet bg-surface px-3 py-2 shadow-xs print:hidden">
      <SelecteurPeriode valeur={periode} onChange={onPeriode} />
      <StatutMois cloture={paie === undefined ? undefined : cloture} />
      <span className="hidden h-6 w-px bg-filet sm:block" aria-hidden="true" />
      <TauxDuMois bareme={bareme} periode={periode} long={tauxLong} />
      <span className="flex-1" />
      {actions}
      <Button variant="outline" size="sm" onClick={() => window.print()}>
        <PrinterIcon />
        Imprimer
      </Button>
      {!cloture && bulletins.length > 0 ? (
        <BoutonConfirmation
          variant="default"
          size="sm"
          libelle="Générer et clôturer le mois"
          titre={`Générer et clôturer ${libellePeriode(periode)} ?`}
          consequence={`Les ${bulletins.length} bulletins seront figés et les saisies du mois ne seront plus modifiables. Cette opération est irréversible.`}
          motCle="CLOTURER"
          confirmer="Générer et clôturer"
          onConfirmer={() => generer({ entiteId: entiteActive, periode })}
          succes={(r: any) => `${r.bulletins} bulletin(s) générés — ${libellePeriode(periode)} clôturé.`}
        />
      ) : null}
    </div>
  );
}

/** Quatre tuiles fines : effectif, Total 1, retenues, net à payer par société. */
export function TuilesRecap({ recap, periode }: { recap: RecapPaie; periode: string }) {
  const { paie, bulletins } = recap;
  const t = totaux(bulletins);
  const charge = paie === undefined;
  const bornes = bornesPeriode(periode);
  return (
    <GrilleTuiles className="print:hidden">
      <Tuile
        libelle="Effectif payé"
        valeur={charge ? undefined : t.effectif}
        note={`${joursDuMois(periode)} jours calendaires · paiement le ${bornes.paiement}`}
        compact
      />
      <Tuile
        libelle="Masse brute · Total 1"
        valeur={charge ? undefined : <Montant valeur={t.total1} zero="0" />}
        note="base + primes + congés + HS + ancienneté"
      />
      <Tuile
        libelle="Retenues du mois"
        valeur={charge ? undefined : <Montant valeur={-t.retenues} signe zero="0" />}
        note="impôts & CNPS, acomptes, mutuelle, sanctions"
      />
      <Tuile
        libelle="Net à payer · Total 2"
        valeur={charge ? undefined : <Montant valeur={t.net} gras zero="0" />}
        note={
          <span className="font-mono tabular-nums">
            SESAME {num(t.netSociete.SESAME)} · SOFINA {num(t.netSociete.SOFINA)} · SGC {num(t.netSociete.SGC)}
          </span>
        }
        vedette
      />
    </GrilleTuiles>
  );
}

export function LegendeRecap({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-x-5 gap-y-1 text-2xs leading-relaxed text-encre-douce print:hidden", className)}>
      <span><b className="text-encre">Total 1</b> = base + primes + congés + heures sup + ancienneté</span>
      <span><b className="text-encre">Total 2 (net)</b> = Total 1 − sanctions − absences − dettes − acompte / impôts &amp; CNPS − mutuelle</span>
      <span><b className="text-encre">SESAME</b> non déclarés CNPS · <b className="text-encre">SOFINA</b> nouveaux employés · <b className="text-encre">SGC</b> déclarés CNPS</span>
      <span>Journalier = brut ÷ 30 · transport exonéré de cotisations</span>
    </div>
  );
}

/** Nombre calculé dans une cellule : milliers séparés, zéro réel en gris pâle (formalisme des chiffres). */
export function N({ valeur }: { valeur: number | undefined }) {
  const v = valeur ?? 0;
  if (v === 0) return <span className="text-encre-pale">0</span>;
  return <>{v < 0 ? "−" : ""}{num(Math.abs(v))}</>;
}

/** Vue « fiche employé » d'une ligne du récapitulatif (composant partagé app/fiche-employe.tsx). */
export function ficheDe(b: BulletinLigne): EmployeFiche {
  return {
    employeId: String(b.employeId), matricule: b.matricule, nom: b.nom, fonction: b.fonction, adresse: b.adresse, cnps: b.cnps,
    niu: b.niu, email: b.email, societe: b.societe, salaireBase: b.salaireBase, dateDebut: b.dateDebut, actif: true,
  };
}

/** Pastille société (capsule douce, sans point de couleur — charte §4). */
export function PastilleSociete({ societe }: { societe: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-filet bg-bande px-2 py-0.5 text-[10px] font-semibold tracking-wide text-encre-douce">
      {societe}
    </span>
  );
}

/** Indicateur d'état d'une ligne (enregistrement automatique). */
export function EtatLigneBadge({ etat }: { etat: EtatLigne | undefined }) {
  if (!etat) return null;
  const libelle = etat === "modifie" ? "Modifié…" : etat === "enregistrement" ? "Enregistrement…" : "Enregistré ✓";
  return (
    <span
      className={cn(
        "text-[10px] font-medium",
        etat === "enregistre" ? "text-emerald-700" : "text-ocre"
      )}
      aria-live="polite"
    >
      {libelle}
    </span>
  );
}

// --- Recherche et hauteur du tableau --------------------------------------------

export const LIGNES_CHOIX = [5, 10, 15, 20, 30] as const;
export type LignesVisibles = (typeof LIGNES_CHOIX)[number] | 0; // 0 = toutes

const sansAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Recherche par nom / fonction / matricule et nombre de lignes visibles.
 * Le tableau défile SEUL (en-tête et pied collants), la page ne bouge pas :
 * c'est l'utilisateur qui choisit la hauteur, comme un filtre.
 */
export function useFiltreRecap(bulletins: BulletinLigne[]) {
  const [recherche, setRecherche] = React.useState("");
  const [lignes, setLignes] = React.useState<LignesVisibles>(() => {
    try {
      const v = Number(window.localStorage.getItem("recap-salaires:lignes") ?? "10");
      return (LIGNES_CHOIX as readonly number[]).includes(v) || v === 0 ? (v as LignesVisibles) : 10;
    } catch { return 10; }
  });
  const changerLignes = (n: LignesVisibles) => {
    setLignes(n);
    try { window.localStorage.setItem("recap-salaires:lignes", String(n)); } catch { /* ignoré */ }
  };
  const q = sansAccents(recherche.trim());
  const visibles = q
    ? bulletins.filter((b) => sansAccents(`${b.nom} ${b.fonction ?? ""} ${b.matricule} ${b.societe}`).includes(q))
    : bulletins;
  /** Hauteur maximale du conteneur défilant pour `hauteurLigne` px par ligne (+ en-tête et pied). */
  const hauteurMax = (hauteurLigne: number, enTete = 46, pied = 46) =>
    lignes === 0 ? undefined : `${lignes * hauteurLigne + enTete + pied + 2}px`;
  return { recherche, setRecherche, lignes, changerLignes, visibles, total: bulletins.length, hauteurMax };
}

export type FiltreRecap = ReturnType<typeof useFiltreRecap>;

export function BarreFiltre({ filtre, className }: { filtre: FiltreRecap; className?: string }) {
  const { recherche, setRecherche, lignes, changerLignes, visibles, total } = filtre;
  return (
    <div className={cn("flex flex-wrap items-center gap-3 print:hidden", className)}>
      <div className="relative w-full max-w-xs">
        <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-encre-pale" aria-hidden="true" />
        <Input
          type="search"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher un employé (nom, fonction, matricule)…"
          aria-label="Rechercher un employé"
          className="h-9 pl-8 pr-8"
        />
        {recherche ? (
          <button
            type="button"
            onClick={() => setRecherche("")}
            aria-label="Effacer la recherche"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-encre-pale hover:text-encre"
          >
            <XIcon className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
      <span className="text-xs text-encre-douce" aria-live="polite">
        {recherche ? <><b className="text-encre">{visibles.length}</b> sur {total} employés</> : <>{total} employés</>}
      </span>
      <span className="flex-1" />
      <label className="flex items-center gap-2 text-xs text-encre-douce">
        Lignes visibles
        <Select value={String(lignes)} onValueChange={(v) => changerLignes(Number(v) as LignesVisibles)}>
          <SelectTrigger size="sm" className="w-[6.5rem]" aria-label="Nombre de lignes visibles avant défilement">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LIGNES_CHOIX.map((n) => <SelectItem key={n} value={String(n)}>{n} lignes</SelectItem>)}
            <SelectItem value="0">Toutes</SelectItem>
          </SelectContent>
        </Select>
      </label>
    </div>
  );
}

// --- Absences, report des primes, brouillon restauré (08/12/2026) -------------------

/**
 * La colonne « Absences » (un MONTANT retiré du net) est retirée à la demande de la RH : le
 * salaire se calcule déjà sur les jours travaillés. Elle ne réapparaît que pour un mois où elle
 * porte encore un montant — sinon ce montant serait déduit sans être visible nulle part.
 */
export function absencesUtilisees(recap: RecapPaie): boolean {
  return Object.values(recap.saisies ?? {}).some((s: any) => (s?.absences ?? 0) > 0);
}

/** « Reporté de novembre » : la ligne n'a pas encore de saisie propre ce mois-ci. */
export function BadgeReport({ de }: { de: string | null }) {
  if (!de) return null;
  return (
    <span
      className="rounded-sm bg-sceau-clair px-1 text-[10px] font-medium text-ocean-profond"
      title={`Primes reprises de la saisie de ${libellePeriode(de)}. Modifiez une case pour les confirmer ou les changer.`}
    >
      reporté de {libellePeriode(de).split(" ")[0]}
    </span>
  );
}

/** Bandeaux d'information en tête du récapitulatif. */
export function BandeauxRecap({ recap, brouillon }: { recap: RecapPaie; brouillon: Brouillon }) {
  const reportees = recap.bulletins.filter((b) => brouillon.reporteDe(b.cle)).length;
  const prorata = !!(recap.bareme as any)?.primesProratisees;
  const n = brouillon.restaurees.length;
  if (!n && !reportees && !prorata) return null;
  return (
    <div className="space-y-2 print:hidden">
      {n ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-ocre bg-ocre-clair/40 px-4 py-2.5 text-sm">
          <span className="flex-1">
            <strong>{n} ligne{n > 1 ? "s" : ""} non enregistrée{n > 1 ? "s" : ""}</strong> retrouvée{n > 1 ? "s" : ""} sur
            cet appareil (surlignée{n > 1 ? "s" : ""} en ocre). Vérifiez-les, puis enregistrez-les ou abandonnez-les.
          </span>
          <Button size="sm" onClick={() => void brouillon.enregistrerRestaurees()}>Tout enregistrer</Button>
          <Button size="sm" variant="outline" onClick={brouillon.abandonnerRestaurees}>Abandonner</Button>
        </div>
      ) : null}
      {reportees || prorata ? (
        <p className="rounded-xl border border-filet bg-bande px-3 py-2 text-xs text-encre-douce">
          {reportees ? (
            <>
              <strong>{reportees} ligne{reportees > 1 ? "s" : ""}</strong> sans saisie ce mois-ci reprennent les primes
              de leur dernier mois saisi (badge « reporté de… »). Elles sont déjà comptées dans les totaux ;
              modifiez une case pour les confirmer ou les changer.{" "}
            </>
          ) : null}
          {prorata ? (
            <>
              Les primes de présence (transport, assiduité, logement, salissure, panier, lait) se saisissent
              au <strong>montant mensuel plein</strong> : le bulletin les paie au prorata des jours travaillés.
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

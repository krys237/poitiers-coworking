/**
 * Employés — refonte (charte poitiers-ui-ux-system).
 *
 * Le registre des salariés : identité de paie (matricule, nom), sociétés de
 * rattachement, salaire de base versé par chacune, date d'entrée (base de
 * l'acquisition des congés), CNPS. Tout est repris automatiquement par la paie.
 *
 * MULTI-SOCIÉTÉ (lot R2 bis, décision du 20/10/2026) : « SESAME déclare de son
 * côté. » Un employé peut relever de deux ou trois sociétés, chacune étant un
 * employeur distinct qui verse sa part, édite son bulletin et dépose son DIPE.
 * La colonne « Sociétés » le montre ; le chevron DÉPLIE le détail sur la ligne
 * même — pas une modale de plus (skill §7) — avec une ligne de saisie
 * permanente pour rattacher la société suivante.
 *
 * Saisie en série (skill §7) : ligne de saisie permanente en tête du tableau
 * (matricule, nom, fonction, société, brut, date d'entrée) ; la fiche complète
 * (CNPS, NIU, adresse, e-mail, congés initiaux, retrait) s'ouvre sur la ligne.
 * L'import reste la vraie saisie de masse (upsert par matricule). Il lit les classeurs .xlsx
 * directement depuis le 19/11/2026 (lib/classeur.ts) : passer par un export CSV était la source
 * d'échecs la plus coûteuse, une feuille à l'étendue déclarée démesurée produisant un CSV de
 * plusieurs gigaoctets de séparateurs vides.
 */
import * as React from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { ChevronDownIcon, KeyRoundIcon, PlusIcon, SearchIcon, UploadIcon, UserRoundPenIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { usePeut } from "@/auth/useMe";
import { useEntite } from "@/app/EntiteActive";
import { MOT_DE_PASSE_PROVISOIRE } from "../../convex/lib/motDePasse";
import { formaterTelephone } from "../../convex/lib/telephone";
import { BoutonConfirmation } from "@/components/app/bouton-action";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { estClasseurTableur, parseCsv, toFcfa, valeurColonne as lire } from "@/lib/csv";
import { ErreurClasseur, lireClasseur } from "@/lib/classeur";
import { messageErreur, num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageEnTete } from "@/components/app/en-tete";
import { EcheancesContrats } from "@/components/app/echeances-contrats";
import { GrilleTuiles, Tuile } from "@/components/app/tuile";
import { GestionFonctions } from "@/components/app/gestion-fonctions";
import {
  LIBELLE_IMMATRICULATION, repartitionImmatriculation, statutDocument,
  type EtatImmatriculation,
} from "../../convex/lib/immatriculation";
import { Montant } from "@/components/app/montant";
import { CelluleNombre } from "@/components/app/champs";
import { SqueletteTableau } from "@/components/app/chargement";
import { BoutonPersistance, useSaisiePersistante } from "@/components/app/saisie-persistante";
import { Pagination, usePagination } from "@/components/app/pagination";
import { FicheEmploye, SOCIETES, type EmployeFiche, type Societe } from "@/components/app/fiche-employe";
import {
  BadgePluriEmploi, PanneauRattachements, ResumeSocietes,
  type ActionsRattachement, type RattachementVu,
} from "@/components/app/rattachements-employe";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Flag } from "@/components/ui/flag";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableVide } from "@/components/ui/table";

const fmtDate = (s?: string) => (s ? new Date(s + "T00:00:00").toLocaleDateString("fr-FR") : "");
const sansAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function Employes() {
  const { entiteId, nom: entiteNom } = useEntite();
  const entiteIdTyped = entiteId as Id<"entites"> | undefined;
  const employes = useQuery(api.employes.liste, entiteIdTyped ? { entiteId: entiteIdTyped } : "skip");
  const creer = useMutation(api.employes.creer);
  const modifier = useMutation(api.employes.modifier);
  const importer = useMutation(api.employes.importer);
  // Rattachements multi-société : une seule requête pour tout l'effectif, résolue côté serveur —
  // l'écran affiche donc exactement ce que la paie calcule (`lib/societes.rattachementsEffectifs`).
  const rattachements = useQuery(api.employes.rattachements, entiteIdTyped ? { entiteId: entiteIdTyped } : "skip");
  const ajouterRattachement = useMutation(api.employes.ajouterRattachement);
  const modifierRattachement = useMutation(api.employes.modifierRattachement);
  const supprimerRattachement = useMutation(api.employes.supprimerRattachement);
  // Comptes de connexion (décision du 13/10/2026) : une fiche employé ne se connecte pas, son compte se crée ici.
  const voitComptes = usePeut("/membres");
  const peutCreerCompte = usePeut("/membres", "faire");
  const comptes = useQuery(api.users.comptesParEmploye, voitComptes && entiteIdTyped ? { entiteId: entiteIdTyped } : "skip");
  const creerCompte = useAction(api.compte.creerCompteEmploye);
  const fichierRef = React.useRef<HTMLInputElement>(null);

  const [persistant, setPersistant] = useSaisiePersistante("employes", true);
  const [societe, setSociete] = React.useState<Societe | "toutes">("toutes");
  const [etat, setEtat] = React.useState<"actifs" | "inactifs" | "tous">("actifs");
  const [recherche, setRecherche] = React.useState("");
  // Filtre d'immatriculation (lot R8) : trois états, car « non renseigné » n'est pas
  // « non immatriculé » — c'est justement ce que la RH doit pouvoir isoler pour compléter.
  const [immat, setImmat] = React.useState<EtatImmatriculation | "tous">("tous");
  // Une seule fiche dépliée à la fois : le tableau reste lisible.
  const [deplie, setDeplie] = React.useState<string | null>(null);
  const peutFaire = usePeut("/employes", "faire");
  // Ligne entièrement cliquable (demande RH) : on retrouve le bouton « Fiche » de la ligne
  // cliquée pour simuler son clic, plutôt que de dupliquer la logique d'ouverture du dialogue.
  const fichesParId = React.useRef(new Map<string, HTMLSpanElement | null>());

  const ratsDe = React.useCallback(
    (id: string): RattachementVu[] => ((rattachements ?? {}) as Record<string, RattachementVu[]>)[id] ?? [],
    [rattachements],
  );
  const creerDansEntite = React.useCallback(
    (a: any) => creer({ ...a, entiteId: entiteIdTyped }),
    [creer, entiteIdTyped],
  );
  const actionsRattachement: ActionsRattachement = {
    ajouter: (a) => ajouterRattachement({ ...a, entiteId: entiteIdTyped } as any),
    modifier: (a) => modifierRattachement(a as any),
    supprimer: (a) => supprimerRattachement(a as any),
    modifierFiche: (a) => modifier(a as any),
  };

  const tous = (employes ?? []) as any[];
  const actifs = tous.filter((e) => e.actif);
  const q = sansAccents(recherche.trim());
  const liste = tous
    .filter((e) => {
      if (etat !== "tous" && (etat === "actifs") !== !!e.actif) return false;
      if (societe === "toutes") return true;
      // Filtrer sur la société, c'est filtrer sur ce que CETTE société paie : un pluri-employé
      // apparaît dans les deux listes, parce que les deux le déclarent.
      const r = ratsDe(String(e._id));
      return r.length ? r.some((x) => x.societe === societe) : e.societe === societe;
    })
    .filter((e) => !q || sansAccents(`${e.nom} ${e.matricule} ${e.fonction ?? ""} ${e.cnps ?? ""}`).includes(q))
    .filter((e) => immat === "tous" || statutDocument(e.immatriculeImpots).etat === immat)
    .sort((a, b) => a.nom.localeCompare(b.nom));
  const pagination = usePagination(liste, "employes", 25);
  const repartition = repartitionImmatriculation(actifs);
  const sansDate = actifs.filter((e) => !e.dateDebut).length;
  const sansCnps = actifs.filter((e) => !e.cnps).length;
  const masseBase = actifs.reduce((s, e) => s + (e.salaireBase ?? e.salaireBrut ?? 0), 0);
  // Une société compte tous ceux QU'ELLE rémunère, pluri-employés compris : le total des trois
  // dépasse donc l'effectif, et c'est normal — ce ne sont pas trois tranches d'un même ensemble.
  const parSociete = (s: Societe) =>
    actifs.filter((e) => {
      const r = ratsDe(String(e._id));
      return r.length ? r.some((x) => x.societe === s) : e.societe === s;
    }).length;
  const pluriEmployes = actifs.filter((e) => ratsDe(String(e._id)).length > 1).length;

  /**
   * Comme `lire`, mais traite « 0 » comme une colonne VIDE.
   *
   * Le fichier de l'effectif porte un zéro résiduel dans NIU, E-MAIL, WHATSAPP et FIN DE CONTRAT —
   * une seule ligne sur 88, vestige de tableur. Importé tel quel, un employé recevrait « 0 » comme
   * adresse e-mail. Décision du propriétaire du 23/11/2026 : on filtre.
   */
  const lireUtile = (r: Record<string, string>, ...noms: string[]) => {
    const v = lire(r, ...noms);
    return v === "0" ? "" : v;
  };

  const onImport = async (file: File) => {
    try {
      // Les classeurs se lisent directement depuis le 19/11/2026. Passer par un export CSV était
      // la source d'échecs la plus coûteuse : une feuille dont l'étendue déclarée dépasse
      // largement ses données — « A1:XET1048442 » pour 93 lignes réelles, constaté sur le fichier
      // de l'effectif — fait produire à Excel un CSV de PLUSIEURS GIGAOCTETS de séparateurs vides.
      const debut = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const rows = estClasseurTableur(file.name, debut)
        ? await lireClasseur(file, debut)
        : parseCsv(await file.text());
      if (!rows.length) {
        toast.error("Fichier vide ou sans ligne de données", {
          description: "La première ligne doit porter les noms de colonnes, et il faut au moins une ligne en dessous.",
        });
        return;
      }

      const lignes = rows
        .map((r) => ({
          matricule: lire(r, "matricule", "mle", "n_matricule"),
          nom: lire(r, "nom", "noms", "nom_et_prenoms", "noms_et_prenoms", "nom_prenoms", "nom_complet"),
          fonction: lire(r, "fonction", "poste") || undefined,
          adresse: lire(r, "adresse") || undefined,
          cnps: lireUtile(r, "cnps", "n_cnps", "numero_cnps", "no_cnps") || undefined,
          // Distinct du numéro CNPS : court, il sert à la déclaration CNPS de la RH.
          matriculeCnps: lireUtile(r, "matricule_cnps") || undefined,
          niu: lireUtile(r, "niu") || undefined,
          email: lireUtile(r, "email", "e_mail", "mail") || undefined,
          whatsapp: lireUtile(r, "whatsapp", "telephone", "tel") || undefined,
          societe: (SOCIETES.includes(lire(r, "societe").toUpperCase() as Societe) ? lire(r, "societe").toUpperCase() : "SGC") as Societe,
          // `salaire_brut` reste accepté : c'est l'ancien en-tête des fichiers déjà diffusés.
          salaireBase: toFcfa(lire(r, "salaire_base", "salairebase", "salaire_brut", "salairebrut", "brut", "salaire") || "0"),
          dateDebut: (() => { const d = lire(r, "date_debut", "date_entree", "date_embauche"); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined; })(),
          // Le service conditionne le planning des congés et la détection de chevauchement :
          // l'ignorer obligeait à ressaisir l'affectation de tout l'effectif à la main.
          service: lireUtile(r, "service", "affectation", "departement") || undefined,
          // « DATE D'AFFILIATION » = date d'entrée à la CNPS (arbitrage du 23/11/2026).
          dateEntreeCnps: (() => { const d = lireUtile(r, "date_affiliation", "date_d_affiliation", "date_entree_cnps"); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined; })(),
          // « Chaque société fait son paiement, donc un montant par société » (19/11/2026) :
          // on ne rattache QUE les sociétés dont le fichier chiffre la part. Rattacher sans
          // montant retomberait sur le salaire entier de la fiche, soit un second bulletin à
          // plein salaire — la masse salariale doublerait sans que rien ne l'annonce.
          rattachements: SOCIETES.flatMap((soc) => {
            const montant = toFcfa(lire(r, `salaire_${soc.toLowerCase()}`, `salaire ${soc}`, soc) || "0");
            return montant > 0 ? [{ societe: soc, salaireBase: montant }] : [];
          }),
        }))
        .filter((l) => l.matricule && l.nom);

      if (!lignes.length) {
        // On dit ce qu'on A LU, pas seulement ce qu'on attendait : sans ça, l'utilisateur ne peut
        // pas savoir si c'est le séparateur, l'encodage ou le nom d'une colonne qui cloche.
        const trouvees = Object.keys(rows[0] ?? {}).filter(Boolean);
        toast.error(`Aucune ligne exploitable (${rows.length} ligne(s) lue(s))`, {
          description: `Colonnes trouvées : ${trouvees.join(" · ") || "aucune"}. Il faut au minimum « matricule » et « nom ». Si tout tient dans une seule colonne, le séparateur n'est pas reconnu : enregistrez en CSV avec des points-virgules.`,
        });
        return;
      }

      const ignorees = rows.length - lignes.length;
      // « AUTRES SOCIÉTÉS » est LU mais volontairement pas importé : un rattachement sans montant
      // retombe sur le salaire entier de la fiche (lib/societes), donc le créer d'office
      // produirait un second bulletin à plein salaire. On compte, on signale, on laisse décider.
      // Une seconde société NOMMÉE mais non chiffrée ne peut pas être rattachée : on la compte
      // pour le dire, plutôt que d'inventer un montant.
      // Recalculé depuis `rows` et non depuis `lignes` : ce dernier est filtré, ses index ne
      // correspondent donc plus à ceux du fichier.
      const secondesNonChiffrees = rows.filter((r) => {
        const nommee = lire(r, "autres_societes", "autre_societe", "societes_secondaires").toUpperCase();
        if (!nommee) return false;
        return SOCIETES.some((soc) => nommee.includes(soc) && toFcfa(lire(r, `salaire_${soc.toLowerCase()}`, `salaire ${soc}`, soc) || "0") <= 0);
      }).length;
      const r = await importer({ entiteId: entiteIdTyped, lignes });
      const details = [
        "Reconnaissance par matricule · les bulletins du mois se recalculent",
        r.avecService ? `${r.avecService} affectation(s) de service` : "",
        r.servicesCrees.length ? `services créés : ${r.servicesCrees.join(", ")}` : "",
        r.sansService ? `${r.sansService} fiche(s) sans service` : "",
        r.rattachementsPoses ? `${r.rattachementsPoses} rattachement(s) de société posé(s)` : "",
        r.rattachementsMajs ? `${r.rattachementsMajs} montant(s) par société mis à jour` : "",
        ignorees ? `${ignorees} ligne(s) ignorée(s), sans matricule ou sans nom` : "",
      ].filter(Boolean);
      toast.success(`Import terminé : ${r.crees} créé(s), ${r.majs} mis à jour`, { description: details.join(" · ") });
      if (secondesNonChiffrees) {
        toast.warning(`${secondesNonChiffrees} ligne(s) nomment une société sans en chiffrer la part`, {
          description: "Chaque société verse son propre montant : sans colonne « salaire_sesame », « salaire_sofina » ou « salaire_sgc », le rattachement n'est pas créé — il retomberait sur le salaire entier de la fiche et produirait un second bulletin à plein salaire. Ajoutez la colonne, ou saisissez la part dans la fiche.",
          duration: 14000,
        });
      }
    } catch (e) {
      // Tout chemin d'échec aboutit ICI. Auparavant, une lecture de fichier impossible rejetait
      // une promesse que personne n'écoutait : ni erreur, ni import, rien à l'écran.
      //
      // `NotReadableError` est de loin la plus fréquente sous Windows, et son texte d'origine
      // (« permission problems that have occurred after a reference to a file was acquired »)
      // ne dit pas quoi faire. Elle survient quand le fichier change ou se verrouille ENTRE la
      // sélection et la lecture : classeur resté ouvert dans Excel, resynchronisation OneDrive,
      // fichier déplacé. On traduit donc en geste concret plutôt qu'en diagnostic technique.
      const illisible = e instanceof DOMException && e.name === "NotReadableError";
      if (e instanceof ErreurClasseur) { toast.error("Classeur illisible", { description: e.message }); return; }
      toast.error(illisible ? "Le fichier n'a pas pu être lu" : "Import impossible", {
        description: illisible
          ? "Il a changé ou s'est verrouillé depuis que vous l'avez choisi. Fermez-le dans Excel, ou copiez-le sur le bureau, puis réessayez."
          : messageErreur(e),
      });
    }
  };

  // Repli d'affichage le temps que `employes.fiche` réponde : la fiche lit désormais ses valeurs
  // au serveur. On le remplit tout de même en entier — la liste porte toutes ces colonnes, et un
  // repli partiel ferait clignoter des champs vides sur une fiche qui en a.
  const fiche = (e: any): EmployeFiche => ({
    employeId: String(e._id), matricule: e.matricule, nom: e.nom, fonction: e.fonction, adresse: e.adresse, cnps: e.cnps, niu: e.niu,
    email: e.email, whatsapp: e.whatsapp, societe: e.societe, salaireBase: e.salaireBase ?? e.salaireBrut ?? 0, dateDebut: e.dateDebut, congesInitial: e.congesInitial, actif: e.actif,
    serviceId: e.serviceId, immatriculeImpots: e.immatriculeImpots, dateEntreeCnps: e.dateEntreeCnps,
    methodeEnvoi: e.methodeEnvoi, contrat: e.contrat, dateFin: e.dateFin, contratRenouvele: e.contratRenouvele,
  });

  return (
    <div className="space-y-4">
      <PageEnTete
        titre="Employés"
        description="Registre des salariés : identité de paie, société de rattachement, salaire de base, date d'entrée (base de l'acquisition des congés). Tout est repris automatiquement par la paie. Le salaire de base est HORS primes : elles s'y ajoutent dans le récapitulatif du mois."
        statut={sansDate || sansCnps ? <Flag variant="a-renseigner" size="sm" title="À compléter dans la fiche">{[sansDate ? `${sansDate} sans date d'entrée` : "", sansCnps ? `${sansCnps} sans n° CNPS` : ""].filter(Boolean).join(" · ")}</Flag> : null}
        actions={
          <>
            {/* Les classeurs restent SÉLECTIONNABLES exprès. Les filtrer ici les rendait invisibles
                dans la boîte de dialogue, et l'utilisateur concluait à une panne ; on préfère les
                accepter pour pouvoir expliquer, dans `onImport`, pourquoi ils ne sont pas lus. */}
            <input ref={fichierRef} type="file" accept=".csv,text/csv,.xlsx,.xls,.ods" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ""; }} />
            <GestionFonctions />
            <Button variant="outline" size="sm" onClick={() => fichierRef.current?.click()} title="Colonnes : matricule ; nom ; fonction ; societe ; salaire_base ; date_debut ; cnps ; email — mise à jour par matricule">
              <UploadIcon /> Importer Excel ou CSV
            </Button>
            {!persistant ? <FicheEmploye creer={creerDansEntite as any} modifier={modifier as any} /> : null}
            <BoutonPersistance actif={persistant} onChange={setPersistant} />
          </>
        }
      />

      {/* Échéances de contrat (N2) : le panneau s'ouvre de lui-même dès qu'un rappel tombe,
          et il ne s'affiche pas du tout si aucun contrat n'a de date de fin. */}
      <EcheancesContrats />

      <GrilleTuiles>
        <Tuile libelle="Effectif actif" valeur={employes ? actifs.length : undefined} note={employes ? `${tous.length - actifs.length} inactif(s) conservé(s)` : undefined} vedette />
        <Tuile libelle="Par société" valeur={employes ? <span className="font-mono text-lg tabular-nums">{parSociete("SESAME")} · {parSociete("SOFINA")} · {parSociete("SGC")}</span> : undefined} note="SESAME · SOFINA · SGC" />
        <Tuile libelle="Masse des salaires de base" valeur={employes ? <Montant valeur={masseBase} zero="0" /> : undefined} note="hors primes · salariés actifs" />
        <Tuile libelle="Pluri-emploi" valeur={employes && rattachements ? pluriEmployes : undefined} note="salariés payés par 2 ou 3 sociétés · un bulletin et un DIPE par société" />
        <Tuile libelle="Fiches à compléter" valeur={employes ? sansDate + sansCnps + repartition.non_renseigne : undefined} note="date d'entrée, n° CNPS ou immatriculation manquants" ton={employes && repartition.non_renseigne ? "attente" : "neutre"} />
        <Tuile libelle="Immatriculés aux impôts" valeur={employes ? repartition.immatricule : undefined} note={employes ? `${repartition.non_immatricule} non immatriculé(s) · ${repartition.non_renseigne} à renseigner` : undefined} />
      </GrilleTuiles>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-filet bg-surface px-3 py-2 shadow-xs print:hidden">
        <div role="tablist" aria-label="Société" className="flex items-center gap-1 rounded-xl border border-filet bg-slate-100/80 p-1">
          {([["toutes", "Toutes"], ...SOCIETES.map((s) => [s, s])] as [Societe | "toutes", string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={societe === k} onClick={() => setSociete(k)}
              className={cn("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors", societe === k ? "bg-ocean-profond text-white shadow-xs" : "text-encre-douce hover:bg-white hover:text-encre")}>
              {l}<span className={cn("font-mono text-[10px] tabular-nums", societe === k ? "text-white/80" : "text-encre-pale")}>{k === "toutes" ? actifs.length : parSociete(k)}</span>
            </button>
          ))}
        </div>
        <Select value={etat} onValueChange={(v) => setEtat(v as typeof etat)}>
          <SelectTrigger size="sm" className="w-32" aria-label="État"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="actifs">Actifs</SelectItem>
            <SelectItem value="inactifs">Inactifs</SelectItem>
            <SelectItem value="tous">Tous</SelectItem>
          </SelectContent>
        </Select>
        <span className="flex-1" />
        <div className="relative w-56">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-encre-pale" aria-hidden="true" />
          <Input type="search" value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom, matricule, fonction, CNPS…" aria-label="Rechercher un employé" className="h-8 pl-8" />
        </div>
        <div className="w-full min-[480px]:w-auto">
          <Select value={immat} onValueChange={(v) => setImmat(v as EtatImmatriculation | "tous")}>
            <SelectTrigger className="h-8 w-full min-[480px]:w-52" aria-label="Immatriculation aux impôts">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tous">Toute immatriculation</SelectItem>
              {(["immatricule", "non_immatricule", "non_renseigne"] as EtatImmatriculation[]).map((k) => (
                <SelectItem key={k} value={k}>{LIBELLE_IMMATRICULATION[k]} ({repartition[k]})</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {employes === undefined ? (
        <SqueletteTableau colonnes={9} lignes={8} />
      ) : (
        <Table classNameConteneur="rounded-xl">
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" aria-label="Déplier les sociétés" />
              <TableHead>Matricule</TableHead>
              <TableHead>Noms et prénoms</TableHead>
              <TableHead>Fonction</TableHead>
              <TableHead>Sociétés</TableHead>
              <TableHead numerique>Salaire de base (FCFA)</TableHead>
              <TableHead>Date d'entrée</TableHead>
              <TableHead>N° CNPS</TableHead>
              <TableHead>État</TableHead>
              {voitComptes && <TableHead>Compte</TableHead>}
              <TableHead aria-label="Fiche" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {persistant && (
              <LigneSaisie
                societeParDefaut={societe === "toutes" ? "SGC" : societe}
                colonnesRestantes={voitComptes ? 3 : 2}
                onEnregistrer={async (l) => {
                  await creer({ entiteId: entiteIdTyped, matricule: l.matricule, nom: l.nom, fonction: l.fonction || undefined, societe: l.societe, salaireBase: l.salaireBase, dateDebut: l.dateDebut || undefined });
                  toast.success(`${l.nom} ajouté à l'effectif`, { description: `${l.matricule} · ${l.societe} · complétez CNPS et adresse dans la fiche` });
                }}
              />
            )}
            {pagination.visibles.map((e) => {
              const id = String(e._id);
              const rats = ratsDe(id);
              const ouvert = deplie === id;
              return (
              <React.Fragment key={id}>
              <TableRow
                className={cn(!e.actif && "opacity-60", "cursor-pointer")}
                onClick={(ev) => {
                  // La ligne ouvre la fiche complète, SAUF si le clic visait déjà une autre
                  // interaction de la ligne (chevron des sociétés, édition de la date d'entrée,
                  // compte de connexion…) : ces commandes gardent leur propre comportement.
                  const cible = ev.target as HTMLElement;
                  if (cible.closest("button, a, input, [role='combobox']")) return;
                  fichesParId.current.get(id)?.querySelector("button")?.click();
                }}
              >
                <TableCell className="pr-0">
                  <Button
                    variant="ghost" size="icon-sm"
                    aria-expanded={ouvert}
                    aria-label={`${ouvert ? "Replier" : "Déplier"} les sociétés — ${e.nom}`}
                    title="Sociétés qui rémunèrent ce salarié (un bulletin et un DIPE par société)"
                    onClick={() => setDeplie(ouvert ? null : id)}
                  >
                    <ChevronDownIcon className={cn("transition-transform", ouvert && "rotate-180")} />
                  </Button>
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono text-xs font-semibold text-ocean-profond">{e.matricule}</TableCell>
                <TableCell className="whitespace-nowrap text-[13px] font-semibold">{e.nom}</TableCell>
                <TableCell className="max-w-[14rem] truncate text-xs text-encre-douce" title={e.fonction}>{e.fonction || <span className="text-encre-pale">—</span>}</TableCell>
                <TableCell>
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {rattachements === undefined
                      ? <Flag variant="neutre" size="xs">{e.societe}</Flag>
                      : <ResumeSocietes rattachements={rats} />}
                    <BadgePluriEmploi nb={rats.length} />
                  </span>
                </TableCell>
                <TableCell numerique className="font-mono text-xs font-semibold tabular-nums">
                  {num(e.salaireBase ?? e.salaireBrut ?? 0)}
                  {/* Pluri-emploi : le montant de la fiche n'est QUE la part de la société
                      porteuse. Ne jamais additionner les trois : ce sont trois employeurs. */}
                  {rats.length > 1 ? <div className="text-2xs font-normal text-encre-pale">part {rats.find((r) => r.principal)?.societe ?? e.societe}</div> : null}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {e.dateDebut ? (
                    <span className="font-mono text-xs tabular-nums">{fmtDate(e.dateDebut)}</span>
                  ) : e.actif ? (
                    // Fiche incomplète : la date se saisit sur la ligne, elle conditionne l'acquisition des congés.
                    <Input type="date" aria-label={`Date d'entrée — ${e.nom}`} className="h-7 w-[8.5rem] border-amber-300 px-1.5 text-2xs" onChange={(ev) => { if (ev.target.value) void modifier({ employeId: e._id, dateDebut: ev.target.value }).then(() => toast.success(`Date d'entrée enregistrée — ${e.nom}`)); }} />
                  ) : <span className="text-encre-pale">—</span>}
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono text-xs">{e.cnps || <Flag variant="a-renseigner" size="xs">à renseigner</Flag>}</TableCell>
                <TableCell>{e.actif ? <Flag variant="renseigne" size="xs">Actif</Flag> : <Flag variant="verrou" size="xs">Inactif</Flag>}</TableCell>
                {voitComptes && (
                  <TableCell className="whitespace-nowrap">
                    {comptes === undefined ? <span className="text-encre-pale">…</span> : comptes[String(e._id)] ? (
                      <Link to="/membres" className="inline-flex items-center gap-1" title={`Compte : ${comptes[String(e._id)].nom}${comptes[String(e._id)].phone ? " · " + formaterTelephone(comptes[String(e._id)].phone) : ""} · ouvrir Membres`}>
                        {!comptes[String(e._id)].isActive ? <Flag variant="verrou" size="xs">compte désactivé</Flag>
                          : comptes[String(e._id)].provisoire ? <Flag variant="direct" size="xs">mdp provisoire</Flag>
                          : <Flag variant="renseigne" size="xs">compte actif</Flag>}
                      </Link>
                    ) : peutCreerCompte && e.actif ? (
                      <BoutonConfirmation
                        variant="outline" size="sm" className="h-7 text-2xs"
                        libelle={<><KeyRoundIcon /> Créer son compte</>}
                        titre={`Ouvrir un compte à ${e.nom} ?`}
                        consequence={e.whatsapp || e.email
                          ? `Rôle Employé, identifiant ${e.whatsapp ? formaterTelephone(e.whatsapp) : e.email}, mot de passe provisoire ${MOT_DE_PASSE_PROVISOIRE} à changer à sa première connexion. Le compte est relié à cette fiche (« Mes bulletins »).`
                          : "La fiche n'a ni numéro WhatsApp ni e-mail : renseignez-en un d'abord, c'est l'identifiant de connexion."}
                        confirmer="Créer le compte"
                        onConfirmer={async () => { await creerCompte({ employeId: e._id }); }}
                        succes={`Compte créé pour ${e.nom}`}
                      />
                    ) : <span className="text-2xs text-encre-pale">pas de compte</span>}
                  </TableCell>
                )}
                <TableCell className="text-right">
                  <span ref={(n) => { fichesParId.current.set(id, n); }}>
                    <FicheEmploye
                      employe={fiche(e)}
                      creer={creerDansEntite as any}
                      modifier={modifier as any}
                      declencheur={<Button variant="ghost" size="icon-sm" aria-label={`Fiche — ${e.nom}`} title="Fiche complète (CNPS, NIU, adresse, e-mail, congés initiaux)"><UserRoundPenIcon /></Button>}
                    />
                  </span>
                </TableCell>
              </TableRow>
              {ouvert && (
                <TableRow className="bg-bande/30 hover:bg-bande/30">
                  <TableCell colSpan={voitComptes ? 11 : 10} className="p-2">
                    <PanneauRattachements
                      employeId={id}
                      nom={e.nom}
                      matricule={e.matricule}
                      rattachements={rats}
                      actions={actionsRattachement}
                      lectureSeule={!peutFaire || !e.actif}
                    />
                  </TableCell>
                </TableRow>
              )}
              </React.Fragment>
              );
            })}
            {liste.length === 0 && (
              <TableVide colonnes={voitComptes ? 11 : 10}>{q || societe !== "toutes" || etat !== "actifs" ? "Aucun employé ne correspond aux filtres." : entiteNom ? `Aucun employé dans ${entiteNom} — ajoutez la première fiche ci-dessus ou importez un fichier.` : "Aucun employé : saisissez la première fiche ci-dessus ou importez un CSV."}</TableVide>
            )}
          </TableBody>
        </Table>
      )}
      {employes !== undefined && (
        <Pagination
          page={pagination.page} nbPages={pagination.nbPages} onPage={pagination.setPage}
          total={pagination.total} debut={pagination.debut} nbVisibles={pagination.visibles.length}
          taille={pagination.taille} onTaille={pagination.setTaille}
        />
      )}
    </div>
  );
}

// --- Ligne de saisie permanente (skill §7) ---------------------------------------

const CS = "bg-ocean-brume/40 align-middle";
type Nouveau = { matricule: string; nom: string; fonction: string; societe: Societe; salaireBase: number; dateDebut: string };

function LigneSaisie({ societeParDefaut, colonnesRestantes, onEnregistrer }: { societeParDefaut: Societe; colonnesRestantes: number; onEnregistrer: (l: Nouveau) => Promise<void> }) {
  const vierge = React.useCallback((): Nouveau => ({ matricule: "", nom: "", fonction: "", societe: societeParDefaut, salaireBase: 0, dateDebut: "" }), [societeParDefaut]);
  const [l, setL] = React.useState(vierge);
  const [enCours, setEnCours] = React.useState(false);
  const premier = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { setL((x) => (x.matricule || x.nom ? x : vierge())); }, [vierge]);

  const vider = () => { setL(vierge()); premier.current?.focus(); };
  const valider = async () => {
    if (!l.matricule.trim() || !l.nom.trim()) { toast.error("Matricule et nom sont requis."); premier.current?.focus(); return; }
    if (!(l.salaireBase > 0)) { toast.error("Le salaire de base doit être supérieur à 0."); return; }
    setEnCours(true);
    try {
      await onEnregistrer({ ...l, matricule: l.matricule.trim(), nom: l.nom.trim().toUpperCase(), fonction: l.fonction.trim() });
      setL({ ...vierge(), societe: l.societe });
      premier.current?.focus();
    } catch (e) { toast.error("Employé non ajouté", { description: messageErreur(e) }); }
    finally { setEnCours(false); }
  };
  const k = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void valider(); } if (e.key === "Escape") { e.preventDefault(); vider(); } };

  return (
    <TableRow className={CS} aria-label="Nouvel employé">
      {/* Colonne du chevron : rien à déplier tant que la fiche n'existe pas. */}
      <TableCell className={CS} />
      <TableCell className={CS}><Input ref={premier} value={l.matricule} onChange={(e) => setL({ ...l, matricule: e.target.value })} onKeyDown={k} placeholder="E009" aria-label="Matricule (nouvel employé)" className="h-8 w-20 font-mono text-xs" /></TableCell>
      <TableCell className={CS}><Input value={l.nom} onChange={(e) => setL({ ...l, nom: e.target.value })} onKeyDown={k} placeholder="NOM Prénoms" aria-label="Noms et prénoms (nouvel employé)" className="h-8 w-48 text-xs" /></TableCell>
      <TableCell className={CS}><Input value={l.fonction} onChange={(e) => setL({ ...l, fonction: e.target.value })} onKeyDown={k} placeholder="Fonction" aria-label="Fonction (nouvel employé)" className="h-8 w-36 text-xs" /></TableCell>
      <TableCell className={CS}>
        <Select value={l.societe} onValueChange={(v) => setL({ ...l, societe: v as Societe })}>
          <SelectTrigger size="sm" className="h-8 w-24 text-xs" aria-label="Société (nouvel employé)"><SelectValue /></SelectTrigger>
          <SelectContent>{SOCIETES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
      </TableCell>
      <TableCell numerique className={CS}><span onKeyDown={k}><CelluleNombre libelle="Salaire de base mensuel (nouvel employé)" valeur={l.salaireBase} onChange={(n) => setL({ ...l, salaireBase: n })} largeur={104} min={0} pas={5000} /></span></TableCell>
      <TableCell className={CS}><Input type="date" value={l.dateDebut} onChange={(e) => setL({ ...l, dateDebut: e.target.value })} onKeyDown={k} aria-label="Date d'entrée (nouvel employé)" className="h-8 w-[8.5rem] px-1.5 text-2xs" /></TableCell>
      {/* Le reste de la fiche se complète après création : le nombre de colonnes à couvrir dépend
          de la présence de la colonne « Compte », réservée à qui voit les membres. */}
      <TableCell className={cn(CS, "text-2xs text-encre-pale")} colSpan={colonnesRestantes}>CNPS, NIU, adresse : dans la fiche</TableCell>
      <TableCell className={cn(CS, "text-right")}>
        <Button size="icon-sm" onClick={() => void valider()} disabled={enCours} aria-label="Ajouter l'employé" title="Ajouter (Entrée) · vider (Échap)"><PlusIcon /></Button>
      </TableCell>
    </TableRow>
  );
}

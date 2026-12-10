/**
 * Membres — refonte (charte poitiers-ui-ux-system). Réservé au DG (niveau 7).
 *
 * Les comptes de la plateforme : qui a accès, à quel niveau (1 à 7, cumulatifs ;
 * l'auditeur externe est à part). Deux chemins d'entrée :
 *  - le DG pré-provisionne un membre par e-mail avec son rôle : à sa première
 *    connexion avec cette adresse, le compte reprend ce rôle ;
 *  - une inscription spontanée crée un compte « en attente » sans aucun droit,
 *    que le DG autorise ici en lui donnant un rôle.
 *
 * Saisie en série (skill §7) : ligne permanente de pré-provisionnement en tête
 * du tableau (au choix) ; la fiche complète (rôle, poste, société, code d'accès,
 * activation) s'ouvre sur la ligne. Garde-fou serveur : jamais le dernier DG
 * actif désactivé ou rétrogradé.
 */
import * as React from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { Building2, CheckIcon, KeyRoundIcon, LockIcon, PlusIcon, RotateCcwKeyIcon, SearchIcon, ShieldCheckIcon, UserRoundPenIcon, UserRoundPlusIcon } from "lucide-react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DESCRIPTION, LIBELLE, NIVEAU, ROLES_ORDONNES, peutAttribuer, peutModifierMembre, type Role } from "../../convex/rbac";
import { peutAccorderRole } from "../../convex/lib/perimetre";
import { erreurTelephone, formaterTelephone } from "../../convex/lib/telephone";
import { MOT_DE_PASSE_PROVISOIRE, estEmailTechnique } from "../../convex/lib/motDePasse";
import { useMe, usePeut } from "@/auth/useMe";
import { useEntite } from "@/app/EntiteActive";
import { ChampTelephone } from "@/components/app/champ-telephone";
import { messageErreur } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageEnTete } from "@/components/app/en-tete";
import { GrilleTuiles, Tuile } from "@/components/app/tuile";
import { Champ } from "@/components/app/champs";
import { SqueletteTableau } from "@/components/app/chargement";
import { BoutonConfirmation } from "@/components/app/bouton-action";
import { BoutonPersistance, useSaisiePersistante } from "@/components/app/saisie-persistante";
import { SelecteurLignes, useLignesVisibles } from "@/components/app/lignes-visibles";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Flag, type FlagVariant } from "@/components/ui/flag";
import { Switch } from "@/components/ui/switch";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableVide } from "@/components/ui/table";

// --- Vocabulaire ----------------------------------------------------------------

const ROLES = ROLES_ORDONNES;
const SOCIETES = ["SESAME", "SOFINA", "SGC"] as const;
const AUCUNE = "__aucune__";
const ROLE_GLOBAL = "__global__";
/** Libellé de rôle avec son niveau : « Niv. 4 · Gestionnaire RH ». */
const libelleRole = (r: Role) => (NIVEAU[r] ? `Niv. ${NIVEAU[r]} · ${LIBELLE[r]}` : `${LIBELLE[r]} · hors hiérarchie`);
const ORIGINE: Record<string, { label: string; variant: FlagVariant; aide: string }> = {
  attente: { label: "En attente d'autorisation", variant: "a-renseigner", aide: "S'est inscrit sans être pré-provisionné : aucun droit tant que le DG n'a pas autorisé." },
  compte: { label: "Compte actif", variant: "renseigne", aide: "Compte rattaché à son identité de connexion." },
  pending: { label: "Pré-provisionné", variant: "direct", aide: "Créé par le DG ; reprendra son rôle à sa première connexion avec cet e-mail." },
  demo: { label: "Démo", variant: "neutre", aide: "Jeu de données de démonstration." },
  dev: { label: "Dev", variant: "verrou", aide: "Compte du mode développement (AUTH_DEV_BYPASS)." },
  autre: { label: "Autre", variant: "neutre", aide: "" },
};

/**
 * Choix d'un rôle : seuls les rôles que l'auteur peut attribuer (≤ son niveau) sont proposés,
 * chacun avec ce qu'il ouvre — c'est ici que le DG lit « qui fait quoi ».
 */
function SelectRole({ valeur, onChange, auteur, id, taille = "md", className, ariaLabel = "Rôle" }: {
  valeur: Role; onChange: (r: Role) => void; auteur: Role | undefined; id?: string; taille?: "sm" | "md"; className?: string; ariaLabel?: string;
}) {
  const options = ROLES.filter((r) => !auteur || peutAttribuer(auteur, r) || r === valeur);
  return (
    <Select value={valeur} onValueChange={(v) => onChange(v as Role)}>
      <SelectTrigger id={id} size={taille === "sm" ? "sm" : undefined} className={cn(taille === "sm" ? "h-8 text-xs" : "w-full", className)} aria-label={ariaLabel}><SelectValue /></SelectTrigger>
      <SelectContent className="max-w-md">
        {options.map((r) => (
          // Item « nu » : seul le libellé passe dans ItemText (donc dans le déclencheur), la description reste dans la liste.
          <SelectPrimitive.Item key={r} value={r} textValue={libelleRole(r)} disabled={!!auteur && !peutAttribuer(auteur, r)}
            className="relative flex w-full cursor-default select-none flex-col rounded-sm py-1.5 pl-2 pr-8 outline-hidden focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50">
            <span className="absolute right-2 top-2 flex size-3.5 items-center justify-center"><SelectPrimitive.ItemIndicator><CheckIcon className="size-4" /></SelectPrimitive.ItemIndicator></span>
            <SelectPrimitive.ItemText><span className="text-xs font-semibold">{libelleRole(r)}</span></SelectPrimitive.ItemText>
            <span className="text-2xs text-encre-pale">{DESCRIPTION[r]}</span>
          </SelectPrimitive.Item>
        ))}
      </SelectContent>
    </Select>
  );
}

type Fiche = { userId: string | null; email: string; nom: string; role: Role; poste: string; departement: string; societe: string; codeAcces: string; phone: string; isActive: boolean; enAttente: boolean; employeId: string; entitePrincipaleId: string };
type EmployeLie = { _id: string; nom: string; matricule: string; email?: string; whatsapp?: string; societe?: string; fonction?: string; actif: boolean };
const sansAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// --- Page -------------------------------------------------------------------------

export function Membres() {
  const membres = useQuery(api.users.liste);
  const me = useMe();
  // Démonstration du contexte multi-société (Lot 2) : lu ici pour affichage uniquement,
  // `api.users.liste` n'étant pas scopée par entité (cf. CONTRAT-ECRANS.md).
  const { entiteId, nom: entiteActiveNom, entites: mesEntites } = useEntite();
  const modifier = useMutation(api.users.modifier);
  const creer = useAction(api.compte.creerMembre);
  const reinitialiser = useAction(api.compte.reinitialiser);
  // Masquage selon les droits (règle du 28/09/2026) : sans « Faire », l'écran se lit, il ne se modifie pas.
  const peutFaire = usePeut("/membres", "faire");
  const peutReinitialiser = usePeut("/membres/mot-de-passe", "faire");
  // Sans accès aux employés : pas de liste (donc pas de lien possible) plutôt qu'une erreur.
  const employes = useQuery(
    api.employes.liste,
    me?.droits?.["/employes"]?.voir && entiteId ? { entiteId: entiteId as any } : "skip",
  ) as EmployeLie[] | undefined;

  const [persistant, setPersistant] = useSaisiePersistante("membres", false);
  const lignesVisibles = useLignesVisibles("membres", 15);
  const [etat, setEtat] = React.useState<"actifs" | "attente" | "inactifs" | "tous">("tous");
  const [role, setRole] = React.useState<Role | "tous">("tous");
  const [recherche, setRecherche] = React.useState("");
  const [fiche, setFiche] = React.useState<Fiche | null>(null);

  const tous = (membres ?? []) as any[];
  const enAttente = tous.filter((m) => m.enAttente);
  const actifs = tous.filter((m) => m.isActive && !m.enAttente);
  const dgActifs = tous.filter((m) => m.role === "dg" && m.isActive).length;
  const q = sansAccents(recherche.trim());
  const liste = tous.filter((m) =>
    (etat === "tous" || (etat === "attente" ? m.enAttente : etat === "actifs" ? m.isActive && !m.enAttente : !m.isActive && !m.enAttente)) &&
    (role === "tous" || m.role === role) &&
    (!q || sansAccents(`${m.nom ?? ""} ${m.email} ${m.poste ?? ""} ${m.departement ?? ""}`).includes(q))
  );

  const ouvrir = (m: any, autoriser = false): Fiche => ({
    userId: String(m._id), email: m.email, nom: m.nom ?? "", role: m.role, poste: m.poste ?? "", departement: m.departement ?? "",
    societe: m.societe ?? "", codeAcces: "", phone: m.phone ?? "", isActive: autoriser ? true : !!m.isActive, enAttente: !!m.enAttente,
    employeId: m.employeId ? String(m.employeId) : "",
    entitePrincipaleId: m.entitePrincipaleId ? String(m.entitePrincipaleId) : "",
  });
  const nouvelle = (): Fiche => ({ userId: null, email: "", nom: "", role: "employe", poste: "", departement: "", societe: "", codeAcces: "", phone: "", isActive: true, enAttente: false, employeId: "", entitePrincipaleId: entiteId ?? "" });

  const monRole = me?.role as Role | undefined;
  // Changement de rôle directement dans la ligne : journalisé côté serveur, borné au niveau de l'auteur.
  const changerRole = async (m: any, role: Role) => {
    if (role === m.role) return;
    if (!peutFaire) return;
    try {
      await modifier({ userId: m._id, role });
      toast.success(`${m.nom || m.email} : ${LIBELLE[role]}`, { description: DESCRIPTION[role] });
    } catch (err) { toast.error("Changement de rôle refusé", { description: messageErreur(err) }); }
  };

  const enregistrer = async (f: Fiche) => {
    if (f.userId) {
      await modifier({
        userId: f.userId as any, role: f.role, nom: f.nom || undefined, poste: f.poste || undefined, departement: f.departement || undefined,
        societe: (f.societe || undefined) as any, codeAcces: f.codeAcces || undefined, phone: f.phone.trim() || undefined, isActive: f.isActive,
        employeId: (f.employeId || null) as any,
        entitePrincipaleId: f.entitePrincipaleId ? (f.entitePrincipaleId as any) : undefined,
      });
      toast.success(f.enAttente && f.isActive ? `Accès accordé à ${f.nom || f.email}` : `Membre ${f.nom || f.email} mis à jour`, { description: libelleRole(f.role) });
    } else {
      await creer({
        email: f.email.trim() || undefined, nom: f.nom || undefined, role: f.role, poste: f.poste || undefined, departement: f.departement || undefined,
        societe: (f.societe || undefined) as any, codeAcces: f.codeAcces || undefined, phone: f.phone.trim() || undefined,
        employeId: (f.employeId || undefined) as any,
        entitePrincipaleId: (f.entitePrincipaleId || entiteId || undefined) as any,
      });
      toast.success(`Membre ${f.nom || f.email.trim() || formaterTelephone(f.phone)} créé`, { description: `${libelleRole(f.role)} · mot de passe provisoire ${MOT_DE_PASSE_PROVISOIRE}, à changer à sa première connexion` });
    }
  };

  return (
    <div className="space-y-4">
      <PageEnTete
        titre="Membres & accès"
        description={<>Les comptes de la plateforme et leur rôle. Le rôle fixe les droits par défaut : changez-le directement dans la ligne, la liste dit ce que chaque rôle ouvre — le détail est dans <Link to="/parametres?onglet=roles" className="underline decoration-dotted underline-offset-2">Paramètres → Rôles & accès</Link>. Un nouveau membre se connecte aussitôt (téléphone ou e-mail) avec le mot de passe provisoire <span className="font-mono font-semibold">{MOT_DE_PASSE_PROVISOIRE}</span>, qu'il doit changer à sa première connexion.</>}
        statut={me ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Flag variant="verrou" size="sm" icon={<ShieldCheckIcon className="h-3 w-3" />}>{me.roleLibelle}</Flag>
            {mesEntites.length > 1 && entiteActiveNom ? (
              <Flag variant="neutre" size="sm" icon={<Building2 className="h-3 w-3" />}>{entiteActiveNom}</Flag>
            ) : null}
          </div>
        ) : null}
        actions={
          <>
            {peutFaire && !persistant ? <Button size="sm" onClick={() => setFiche(nouvelle())}><UserRoundPlusIcon /> Nouveau membre</Button> : null}
            {peutFaire ? <BoutonPersistance actif={persistant} onChange={setPersistant} /> : null}
          </>
        }
      />

      <GrilleTuiles>
        <Tuile libelle="Comptes actifs" valeur={membres ? actifs.length : undefined} note={membres ? `${tous.filter((m) => !m.isActive && !m.enAttente).length} désactivé(s)` : undefined} vedette />
        <Tuile libelle="En attente d'autorisation" valeur={membres ? enAttente.length : undefined} note={enAttente.length ? "à autoriser ci-dessous" : "aucune inscription en attente"} />
        <Tuile libelle="Directeurs Généraux actifs" valeur={membres ? dgActifs : undefined} note={dgActifs <= 1 ? "le dernier DG ne peut être ni désactivé ni rétrogradé" : "garde-fou : au moins un doit rester actif"} />
        <Tuile libelle="Mot de passe provisoire" valeur={membres ? tous.filter((m) => m.doitChangerMotDePasse || m.origine === "pending").length : undefined} note="en attente de première connexion" />
      </GrilleTuiles>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-filet bg-surface px-3 py-2 shadow-xs print:hidden">
        <div role="tablist" aria-label="État" className="flex items-center gap-1 rounded-xl border border-filet bg-slate-100/80 p-1">
          {([["tous", "Tous", tous.length], ["actifs", "Actifs", actifs.length], ["attente", "En attente", enAttente.length], ["inactifs", "Désactivés", tous.filter((m) => !m.isActive && !m.enAttente).length]] as [typeof etat, string, number][]).map(([k, l, n]) => (
            <button key={k} role="tab" aria-selected={etat === k} onClick={() => setEtat(k)}
              className={cn("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors", etat === k ? "bg-ocean-profond text-white shadow-xs" : "text-encre-douce hover:bg-white hover:text-encre", k === "attente" && n > 0 && etat !== k && "text-amber-800")}>
              {l}<span className={cn("font-mono text-[10px] tabular-nums", etat === k ? "text-white/80" : "text-encre-pale")}>{n}</span>
            </button>
          ))}
        </div>
        <Select value={role} onValueChange={(v) => setRole(v as Role | "tous")}>
          <SelectTrigger size="sm" className="w-56" aria-label="Rôle"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="tous">Tous les rôles</SelectItem>
            {ROLES.map((r) => <SelectItem key={r} value={r}>{libelleRole(r)}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="flex-1" />
        <SelecteurLignes valeur={lignesVisibles.lignes} onChange={lignesVisibles.setLignes} />
        <div className="relative w-56">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-encre-pale" aria-hidden="true" />
          <Input type="search" value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom, e-mail, poste…" aria-label="Rechercher un membre" className="h-8 pl-8" />
        </div>
      </div>

      {membres === undefined ? (
        <SqueletteTableau colonnes={7} lignes={8} />
      ) : (
        <Table classNameConteneur="rounded-xl" hauteurMax={lignesVisibles.hauteurMax(49, 40, 0)}>
          <TableHeader>
            <TableRow>
              <TableHead>Membre</TableHead>
              <TableHead>Rôle · niveau d'accès</TableHead>
              <TableHead>Poste · département</TableHead>
              <TableHead>Société</TableHead>
              <TableHead>Origine du compte</TableHead>
              <TableHead>État</TableHead>
              <TableHead aria-label="Actions" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {persistant && peutFaire && (
              <LigneSaisie auteur={monRole} onEnregistrer={async (f) => { await enregistrer(f); }} />
            )}
            {liste.map((m) => {
              const o = ORIGINE[m.origine] ?? ORIGINE.autre;
              const moi = me && String(me._id) === String(m._id);
              return (
                <TableRow key={String(m._id)} className={cn("cursor-pointer", !m.isActive && !m.enAttente && "opacity-60")} onClick={() => setFiche(ouvrir(m))}>
                  <TableCell className="leading-tight">
                    <div className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold">{m.nom || <span className="text-encre-pale">(sans nom)</span>}{moi ? <Flag variant="saisie-active" size="xs">vous</Flag> : null}</div>
                    <div className="whitespace-nowrap font-mono text-2xs text-encre-pale">{estEmailTechnique(m.email) ? "" : m.email}{m.phone ? `${estEmailTechnique(m.email) ? "" : " · "}${formaterTelephone(m.phone)}` : ""}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {peutFaire && !moi && monRole && peutModifierMembre(monRole, m.role) && !m.enAttente ? (
                      <SelectRole valeur={m.role} onChange={(r) => void changerRole(m, r)} auteur={monRole} taille="sm" className="w-64" ariaLabel={`Rôle de ${m.nom || m.email}`} />
                    ) : (
                      <span title={moi ? "Votre propre rôle ne se change pas ici." : m.enAttente ? "Autorisez d'abord ce compte (bouton Autoriser)." : "Ce membre est au-dessus de votre niveau."}>
                        <span className="text-xs font-semibold">{m.roleLibelle}</span>
                        <span className="ml-1.5 font-mono text-2xs text-encre-pale">{m.niveau ? `niv. ${m.niveau}` : "hors hiérarchie"}</span>
                        {monRole && !peutModifierMembre(monRole, m.role) ? <LockIcon className="ml-1.5 inline h-3 w-3 text-encre-pale" aria-hidden="true" /> : null}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-encre-douce">{m.poste || <span className="text-encre-pale">—</span>}{m.departement ? <span className="text-encre-pale"> · {m.departement}</span> : null}</TableCell>
                  <TableCell>{m.societe ? <Flag variant="neutre" size="xs">{m.societe}</Flag> : <span className="text-encre-pale">—</span>}</TableCell>
                  <TableCell><Flag variant={o.variant} size="xs" title={o.aide}>{o.label}</Flag></TableCell>
                  <TableCell className="whitespace-nowrap">{m.enAttente ? <Flag variant="a-renseigner" size="xs">à autoriser</Flag> : m.isActive ? <Flag variant="renseigne" size="xs">Actif</Flag> : <Flag variant="verrou" size="xs">Désactivé</Flag>}{m.doitChangerMotDePasse ? <Flag variant="direct" size="xs" className="ml-1" title="Mot de passe provisoire : à changer à sa prochaine connexion">mdp provisoire</Flag> : null}</TableCell>
                  <TableCell className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      {peutFaire && m.enAttente ? (
                        <Button size="sm" className="h-7 text-2xs" onClick={() => setFiche(ouvrir(m, true))}><CheckIcon /> Autoriser</Button>
                      ) : null}
                      <Button variant="ghost" size="icon-sm" aria-label={`Fiche — ${m.nom ?? m.email}`} title="Fiche du membre (rôle, poste, société, code d'accès, activation)" onClick={() => setFiche(ouvrir(m))}><UserRoundPenIcon /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
            {liste.length === 0 && <TableVide colonnes={7}>{q || etat !== "tous" || role !== "tous" ? "Aucun membre ne correspond aux filtres." : "Aucun membre."}</TableVide>}
          </TableBody>
        </Table>
      )}

      {/* Fiche membre : création (pré-provisionnement), modification, autorisation */}
      <Dialog open={fiche !== null} onOpenChange={(o) => { if (!o) setFiche(null); }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
          {fiche && (
            <FormFiche
              fiche={fiche}
              employes={employes ?? []}
              mesEntites={mesEntites}
              auteur={monRole}
              estMoi={!!(me && fiche.userId && String(me._id) === fiche.userId)}
              lectureSeule={!peutFaire}
              onReinitialiser={peutReinitialiser && fiche.userId && monRole && peutModifierMembre(monRole, fiche.role) && !(me && String(me._id) === fiche.userId)
                ? async () => { const r = await reinitialiser({ userId: fiche.userId as any }); toast.success(`Mot de passe de ${fiche.nom || r.email} réinitialisé`, { description: `Provisoire : ${MOT_DE_PASSE_PROVISOIRE} · à changer à sa prochaine connexion · ses sessions sont fermées` }); }
                : undefined}
              dernierDg={dgActifs <= 1 && fiche.role === "dg" && fiche.isActive}
              onFermer={() => setFiche(null)}
              onEnregistrer={async (f) => { await enregistrer(f); setFiche(null); }}
              onDesactiver={async () => { await modifier({ userId: fiche.userId as any, isActive: false }); setFiche(null); }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// --- Fiche membre ------------------------------------------------------------------

function FormFiche({ fiche, auteur, estMoi, dernierDg, employes, mesEntites, lectureSeule, onFermer, onEnregistrer, onDesactiver, onReinitialiser }: {
  fiche: Fiche; auteur: Role | undefined; estMoi: boolean; dernierDg: boolean; employes: EmployeLie[];
  mesEntites: { entiteId: string; nom: string }[]; lectureSeule?: boolean;
  onFermer: () => void; onEnregistrer: (f: Fiche) => Promise<void>; onDesactiver: () => Promise<void>;
  /** Réinitialisation du mot de passe (droit « Membres : réinitialiser un mot de passe ») ; absent = pas proposé. */
  onReinitialiser?: () => Promise<void>;
}) {
  const [f, setF] = React.useState(fiche);
  const [enCours, setEnCours] = React.useState(false);
  const peutAdminEntite = !!auteur && NIVEAU[auteur] >= 7;
  const toutesEntites = useQuery(api.entites.liste, peutAdminEntite ? {} : "skip");
  const entitesDisponibles = React.useMemo(
    () => (toutesEntites ? toutesEntites.filter((e) => e.actif || e.entiteId === f.entitePrincipaleId) : mesEntites),
    [toutesEntites, mesEntites, f.entitePrincipaleId],
  );
  const creation = !f.userId;
  const autorisation = fiche.enAttente && fiche.isActive;
  const texte = (cle: keyof Fiche, libelle: string, placeholder?: string, requis?: boolean, type = "text") => (
    <Champ libelle={libelle} requis={requis}>{(a) => <Input {...a} type={type} required={requis} placeholder={placeholder} value={f[cle] as string} onChange={(e) => setF({ ...f, [cle]: e.target.value })} />}</Champ>
  );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (lectureSeule) return;
        if (creation && !f.email.trim() && !f.phone.trim()) { toast.error("Un e-mail ou un numéro de téléphone est requis : c'est l'identifiant de connexion."); return; }
        if (creation && f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) { toast.error("Adresse e-mail invalide."); return; }
        setEnCours(true);
        try { await onEnregistrer(f); } catch (err) { toast.error("Enregistrement refusé", { description: messageErreur(err) }); } finally { setEnCours(false); }
      }}
    >
      <DialogHeader>
        <DialogTitle>{creation ? "Nouveau membre" : autorisation ? `Autoriser ${fiche.nom || fiche.email}` : `Fiche membre — ${fiche.nom || fiche.email}`}</DialogTitle>
        <DialogDescription>
          {creation
            ? `Le membre se connecte aussitôt avec son téléphone ou son e-mail et le mot de passe provisoire ${MOT_DE_PASSE_PROVISOIRE}, qu'il devra changer à sa première connexion.`
            : autorisation
              ? "Ce compte s'est inscrit sans être pré-provisionné : il n'a aucun droit. Choisissez son rôle et enregistrez pour lui ouvrir l'accès."
              : `${estEmailTechnique(fiche.email) ? "Connexion par téléphone" : fiche.email} · le rôle fixe les droits par défaut.`}
        </DialogDescription>
      </DialogHeader>
      <fieldset disabled={lectureSeule} className="mt-4 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
        {creation ? <div className="min-[480px]:col-span-2">{texte("email", "E-mail (facultatif si un téléphone est donné)", "prenom.nom@domaine.com", false, "email")}</div> : null}
        {texte("nom", "Nom")}
        <Champ libelle="Rôle · niveau d'accès" requis aide={DESCRIPTION[f.role]}>
          {(a) => <SelectRole id={a.id} valeur={f.role} onChange={(r) => setF({ ...f, role: r })} auteur={estMoi ? undefined : auteur} />}
        </Champ>
        {texte("poste", "Poste", "Caissier, Infirmière…")}
        {texte("departement", "Département", "Accueil, Laboratoire…")}
        <Champ libelle="Téléphone" aide="Indicatif pré-rempli · sert aussi d'identifiant de connexion" erreur={erreurTelephone(f.phone)}>
          {(a) => <ChampTelephone id={a.id} aria-describedby={a["aria-describedby"]} aria-invalid={a["aria-invalid"]} valeur={f.phone} onChange={(v) => setF({ ...f, phone: v })} />}
        </Champ>
        <Champ libelle="Déclarant paie (société)" aide="Segmente paie et exports (SESAME / SOFINA / SGC)">
          {(a) => (
            <Select value={f.societe || AUCUNE} onValueChange={(v) => setF({ ...f, societe: v === AUCUNE ? "" : v })}>
              <SelectTrigger id={a.id} className="w-full" aria-label="Déclarant paie"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={AUCUNE}>— aucune —</SelectItem>{SOCIETES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </Champ>
        {entitesDisponibles.length > 0 ? (
          <Champ libelle="Société principale (espace de travail)" aide={peutAdminEntite ? "Société ouverte par défaut à la connexion" : "Réservé au Directeur Général"}>
            {(a) => (
              <Select
                value={f.entitePrincipaleId || AUCUNE}
                onValueChange={(v) => setF({ ...f, entitePrincipaleId: v === AUCUNE ? "" : v })}
                disabled={!peutAdminEntite}
              >
                <SelectTrigger id={a.id} className="w-full" aria-label="Société principale"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUCUNE}>— aucune —</SelectItem>
                  {entitesDisponibles.map((e) => <SelectItem key={e.entiteId} value={e.entiteId}>{e.nom}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </Champ>
        ) : null}
        <Champ libelle="Fiche employé" aide={f.employeId ? "Ses bulletins apparaissent dans « Mes bulletins »" : creation ? "Choisir la fiche remplit nom, téléphone et e-mail" : "À relier pour qu'il voie ses bulletins (sinon : même e-mail que la fiche)"}>
          {(a) => (
            <Select value={f.employeId || AUCUNE} onValueChange={(v) => {
              const id = v === AUCUNE ? "" : v;
              const e = employes.find((x) => String(x._id) === id);
              // À la création, la fiche choisie remplit ce qui est vide : nom, téléphone (WhatsApp), e-mail, société, poste.
              if (creation && e) setF({ ...f, employeId: id, nom: f.nom || e.nom, phone: f.phone || e.whatsapp || "", email: f.email || e.email || "", societe: f.societe || e.societe || "", poste: f.poste || e.fonction || "" });
              else setF({ ...f, employeId: id });
            }}>
              <SelectTrigger id={a.id} className="w-full" aria-label="Fiche employé"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={AUCUNE}>— aucune —</SelectItem>
                {employes.filter((e) => e.actif || String(e._id) === f.employeId).map((e) => <SelectItem key={e._id} value={String(e._id)}>{e.nom} · {e.matricule}{e.email && e.email.toLowerCase() === f.email.toLowerCase() ? " · même e-mail" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </Champ>
        <Champ libelle="Code d'accès personnel" aide={creation ? "Optionnel" : "Laisser vide pour ne pas le changer"}>
          {(a) => (
            <div className="relative">
              <KeyRoundIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-encre-pale" aria-hidden="true" />
              <Input {...a} type="password" autoComplete="new-password" value={f.codeAcces} onChange={(e) => setF({ ...f, codeAcces: e.target.value })} placeholder="••••••" className="pl-8" />
            </div>
          )}
        </Champ>
        {!creation ? (
          <div className="flex items-center justify-between rounded-lg border border-filet bg-papier px-3 py-2 min-[480px]:col-span-2">
            <div>
              <div className="text-xs font-semibold">{f.isActive ? "Compte actif" : "Compte désactivé"}</div>
              <div className="text-2xs text-encre-pale">{autorisation ? "L'enregistrement ouvre l'accès." : f.isActive ? "Le membre peut se connecter avec ses droits." : "Bloqué dès la connexion, la fiche est conservée."}</div>
            </div>
            {!autorisation ? (
              f.isActive ? (
                <BoutonConfirmation
                  variant="outline" size="sm" className="text-carmin hover:bg-carmin-clair hover:text-carmin"
                  disabled={estMoi || dernierDg}
                  libelle="Désactiver"
                  titre={`Désactiver ${fiche.nom || fiche.email} ?`}
                  consequence="Le membre ne pourra plus se connecter. Sa fiche et son historique sont conservés ; réactivable ici."
                  confirmer="Désactiver"
                  onConfirmer={onDesactiver}
                  succes="Compte désactivé"
                />
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={() => setF({ ...f, isActive: true })}>Réactiver à l'enregistrement</Button>
              )
            ) : null}
          </div>
        ) : null}
        {(estMoi || dernierDg) && !creation ? <p className="text-2xs text-encre-pale min-[480px]:col-span-2">{estMoi ? "Vous ne pouvez pas désactiver votre propre compte. " : ""}{dernierDg ? "Dernier Directeur Général actif : ni désactivation ni rétrogradation possible." : ""}</p> : null}
      </fieldset>
      {!creation && f.userId ? (
        <BlocAccesEntites membreId={f.userId} auteur={auteur} lectureSeule={!!lectureSeule} />
      ) : null}
      {onReinitialiser && !creation ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-filet bg-papier px-3 py-2">
          <div>
            <div className="text-xs font-semibold">Mot de passe</div>
            <div className="text-2xs text-encre-pale">Oublié ? Remettez le provisoire <span className="font-mono">{MOT_DE_PASSE_PROVISOIRE}</span> : le membre le change à sa prochaine connexion.</div>
          </div>
          <BoutonConfirmation
            variant="outline" size="sm"
            libelle={<><RotateCcwKeyIcon /> Réinitialiser</>}
            titre={`Réinitialiser le mot de passe de ${fiche.nom || fiche.email} ?`}
            consequence={`Son mot de passe redevient ${MOT_DE_PASSE_PROVISOIRE}, ses sessions ouvertes sont fermées, et il devra en choisir un nouveau à sa prochaine connexion. L'opération est journalisée.`}
            confirmer="Réinitialiser"
            onConfirmer={onReinitialiser}
            succes="Mot de passe réinitialisé"
          />
        </div>
      ) : null}
      <DialogFooter className="mt-5">
        <Button type="button" variant="outline" onClick={onFermer} disabled={enCours}>{lectureSeule ? "Fermer" : "Annuler"}</Button>
        {!lectureSeule ? <Button type="submit" disabled={enCours}>{creation ? "Créer le membre" : autorisation ? <><CheckIcon /> Accorder l'accès</> : "Enregistrer"}</Button> : null}
      </DialogFooter>
    </form>
  );
}

// --- Accès multi-société du membre (Lot 3) ----------------------------------------

function formaterDateAcces(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function BlocAccesEntites({ membreId, auteur, lectureSeule }: {
  membreId: string;
  auteur: Role | undefined;
  lectureSeule: boolean;
}) {
  const peutAdministrer = !!auteur && NIVEAU[auteur] >= 7 && !lectureSeule;
  const acces = useQuery(api.entites.accesDuMembre, { membreId: membreId as Id<"users"> });
  const toutesEntites = useQuery(api.entites.liste, peutAdministrer ? {} : "skip");
  const accorder = useMutation(api.entites.accorderAcces);
  const modifier = useMutation(api.entites.modifierAcces);
  const revoquer = useMutation(api.entites.revoquerAcces);

  const [nouvelleEntiteId, setNouvelleEntiteId] = React.useState<string>(AUCUNE);
  const [nouveauRole, setNouveauRole] = React.useState<string>(ROLE_GLOBAL);
  const [enCours, setEnCours] = React.useState<string | null>(null);

  // Réinitialise le mini-formulaire lorsqu'on ouvre une autre fiche membre.
  React.useEffect(() => {
    setNouvelleEntiteId(AUCUNE);
    setNouveauRole(ROLE_GLOBAL);
  }, [membreId]);

  const rolesAccordables = React.useMemo(
    () => (auteur ? ROLES.filter((r) => peutAccorderRole(auteur, r)) : []),
    [auteur],
  );

  const dejaPresentes = new Set((acces ?? []).map((a) => a.entiteId));
  const entitesDisponibles = (toutesEntites ?? []).filter(
    (e) => e.actif && !dejaPresentes.has(e.entiteId),
  );

  const accorderNouveau = async () => {
    if (nouvelleEntiteId === AUCUNE) {
      toast.error("Choisissez une société à accorder.");
      return;
    }
    setEnCours("ajout");
    try {
      await accorder({
        membreId: membreId as Id<"users">,
        entiteId: nouvelleEntiteId as Id<"entites">,
        role: nouveauRole === ROLE_GLOBAL ? undefined : nouveauRole,
      });
      const entite = entitesDisponibles.find((e) => e.entiteId === nouvelleEntiteId);
      toast.success(`Accès accordé à « ${entite?.nom ?? "la société"} »`);
      setNouvelleEntiteId(AUCUNE);
      setNouveauRole(ROLE_GLOBAL);
    } catch (err) {
      toast.error("Accès refusé", { description: messageErreur(err) });
    } finally {
      setEnCours(null);
    }
  };

  const changerRoleAcces = async (accesId: string, entiteNom: string, valeur: string) => {
    if (valeur === ROLE_GLOBAL) return;
    setEnCours(accesId);
    try {
      await modifier({ accesId: accesId as Id<"accesEntites">, role: valeur });
      toast.success(`Rôle mis à jour sur « ${entiteNom} »`, {
        description: valeur in LIBELLE ? libelleRole(valeur as Role) : valeur,
      });
    } catch (err) {
      toast.error("Modification du rôle refusée", { description: messageErreur(err) });
    } finally {
      setEnCours(null);
    }
  };

  const basculerActif = async (accesId: string, entiteNom: string, actif: boolean) => {
    setEnCours(accesId);
    try {
      if (actif) {
        await modifier({ accesId: accesId as Id<"accesEntites">, actif: true });
        toast.success(`Accès à « ${entiteNom} » réactivé`);
      } else {
        await revoquer({ accesId: accesId as Id<"accesEntites"> });
        toast.success(`Accès à « ${entiteNom} » révoqué`, {
          description: "La trace d'attribution est conservée.",
        });
      }
    } catch (err) {
      toast.error(actif ? "Réactivation refusée" : "Révocation refusée", {
        description: messageErreur(err),
      });
    } finally {
      setEnCours(null);
    }
  };

  return (
    <section className="mt-3 rounded-lg border border-filet bg-papier p-3" aria-label="Sociétés accessibles">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Building2 className="h-3.5 w-3.5 text-encre-pale" aria-hidden="true" />
          Sociétés accessibles
        </div>
        {acces ? (
          <span className="font-mono text-2xs text-encre-pale">
            {acces.filter((a) => a.actif).length} active(s) / {acces.length}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 text-2xs text-encre-pale">
        La société principale fait toujours partie du périmètre et ne peut pas être révoquée ici.
      </p>

      {acces === undefined ? (
        <p className="mt-2 text-2xs text-encre-pale">Chargement des accès…</p>
      ) : acces.length === 0 ? (
        <p className="mt-2 text-2xs text-encre-pale">Aucune société rattachée pour le moment.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {acces.map((a) => {
            const cle = a.accesId || `principale-${a.entiteId}`;
            const occupe = enCours === a.accesId;
            const roleActuel = a.role && a.role in LIBELLE ? (a.role as Role) : undefined;
            const metaAttribution = [
              a.accordeParNom ? `Accordé par ${a.accordeParNom}` : null,
              a.accordeLe ? formaterDateAcces(a.accordeLe) : null,
            ].filter(Boolean).join(" · ");

            return (
              <li
                key={cle}
                className={cn(
                  "flex flex-col gap-2 rounded-md border border-filet bg-surface px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between",
                  !a.actif && !a.principale && "opacity-65",
                )}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-semibold">{a.entiteNom}</span>
                    {a.principale ? (
                      <Flag variant="verrou" size="xs">Principale</Flag>
                    ) : a.actif ? (
                      <Flag variant="renseigne" size="xs">Actif</Flag>
                    ) : (
                      <Flag variant="neutre" size="xs">Révoqué</Flag>
                    )}
                  </div>
                  <div className="mt-0.5 text-2xs text-encre-pale">
                    {a.principale
                      ? `Périmètre principal · ${roleActuel ? libelleRole(roleActuel) : "Rôle global"}`
                      : metaAttribution || "Accès secondaire"}
                  </div>
                </div>

                {a.principale ? (
                  <span className="text-2xs text-encre-pale">Non révocable</span>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {peutAdministrer && a.accesId ? (
                      <Select
                        value={roleActuel ?? ROLE_GLOBAL}
                        disabled={occupe}
                        onValueChange={(v) => void changerRoleAcces(a.accesId, a.entiteNom, v)}
                      >
                        <SelectTrigger
                          size="sm"
                          className="h-7 w-48 text-2xs"
                          aria-label={`Rôle sur ${a.entiteNom}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {!roleActuel ? (
                            <SelectItem value={ROLE_GLOBAL}>Rôle global du membre</SelectItem>
                          ) : null}
                          {ROLES.filter((r) => (auteur ? peutAccorderRole(auteur, r) : false) || r === roleActuel).map((r) => (
                            <SelectItem
                              key={r}
                              value={r}
                              disabled={!!auteur && !peutAccorderRole(auteur, r)}
                            >
                              {libelleRole(r)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-2xs text-encre-douce">
                        {roleActuel ? libelleRole(roleActuel) : "Rôle global"}
                      </span>
                    )}

                    {peutAdministrer && a.accesId ? (
                      <label className="flex items-center gap-1.5 text-2xs text-encre-douce">
                        <Switch
                          checked={a.actif}
                          disabled={occupe}
                          onCheckedChange={(checked) => void basculerActif(a.accesId, a.entiteNom, checked)}
                          aria-label={a.actif ? `Révoquer l'accès à ${a.entiteNom}` : `Réactiver l'accès à ${a.entiteNom}`}
                        />
                        <span>{a.actif ? "Actif" : "Révoqué"}</span>
                      </label>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {peutAdministrer && entitesDisponibles.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-filet pt-2.5">
          <Select value={nouvelleEntiteId} onValueChange={setNouvelleEntiteId} disabled={enCours === "ajout"}>
            <SelectTrigger size="sm" className="h-8 min-w-44 flex-1 bg-surface text-xs" aria-label="Société à accorder">
              <SelectValue placeholder="Choisir une société…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUCUNE}>— choisir une société —</SelectItem>
              {entitesDisponibles.map((e) => (
                <SelectItem key={e.entiteId} value={e.entiteId}>{e.nom}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={nouveauRole} onValueChange={setNouveauRole} disabled={enCours === "ajout"}>
            <SelectTrigger size="sm" className="h-8 w-48 bg-surface text-xs" aria-label="Rôle pour cette société">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ROLE_GLOBAL}>Rôle global du membre</SelectItem>
              {rolesAccordables.map((r) => (
                <SelectItem key={r} value={r}>{libelleRole(r)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs"
            disabled={enCours === "ajout" || nouvelleEntiteId === AUCUNE}
            onClick={() => void accorderNouveau()}
          >
            <PlusIcon className="h-3.5 w-3.5" /> Accorder
          </Button>
        </div>
      ) : null}
    </section>
  );
}

// --- Ligne de saisie permanente : pré-provisionnement en série (skill §7) ----------

const CS = "bg-ocean-brume/40 align-middle";

function LigneSaisie({ auteur, onEnregistrer }: { auteur: Role | undefined; onEnregistrer: (f: Fiche) => Promise<void> }) {
  const vierge = (): Fiche => ({ userId: null, email: "", nom: "", role: "employe", poste: "", departement: "", societe: "", codeAcces: "", phone: "", isActive: true, enAttente: false, employeId: "", entitePrincipaleId: "" });
  const [f, setF] = React.useState<Fiche>(vierge);
  const [enCours, setEnCours] = React.useState(false);
  const premier = React.useRef<HTMLInputElement>(null);
  const vider = () => { setF(vierge()); premier.current?.focus(); };
  const valider = async () => {
    if (!f.email.trim() && !f.phone.trim()) { toast.error("Un e-mail ou un numéro de téléphone est requis."); premier.current?.focus(); return; }
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) { toast.error("Adresse e-mail invalide."); premier.current?.focus(); return; }
    setEnCours(true);
    try { await onEnregistrer(f); setF({ ...vierge(), role: f.role, societe: f.societe, departement: f.departement }); premier.current?.focus(); }
    catch (e) { toast.error("Membre non créé", { description: messageErreur(e) }); }
    finally { setEnCours(false); }
  };
  const k = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void valider(); } if (e.key === "Escape") { e.preventDefault(); vider(); } };
  return (
    <TableRow className={CS} aria-label="Pré-provisionner un membre">
      <TableCell className={CS}>
        <div className="flex flex-col gap-1">
          <Input ref={premier} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} onKeyDown={k} placeholder="E-mail (facultatif si téléphone)" aria-label="E-mail (nouveau membre)" className="h-8 w-56 text-xs" />
          <Input value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} onKeyDown={k} placeholder="Nom (optionnel)" aria-label="Nom (nouveau membre)" className="h-8 w-56 text-xs" />
          <ChampTelephone valeur={f.phone} onChange={(v) => setF({ ...f, phone: v })} onKeyDown={k} taille="sm" className="w-56" ariaLabel="Téléphone (nouveau membre)" />
        </div>
      </TableCell>
      <TableCell className={CS}>
        <SelectRole valeur={f.role} onChange={(r) => setF({ ...f, role: r })} auteur={auteur} taille="sm" className="w-64" ariaLabel="Rôle (nouveau membre)" />
      </TableCell>
      <TableCell className={CS}>
        <div className="flex flex-col gap-1">
          <Input value={f.poste} onChange={(e) => setF({ ...f, poste: e.target.value })} onKeyDown={k} placeholder="Poste" aria-label="Poste (nouveau membre)" className="h-8 w-36 text-xs" />
          <Input value={f.departement} onChange={(e) => setF({ ...f, departement: e.target.value })} onKeyDown={k} placeholder="Département" aria-label="Département (nouveau membre)" className="h-8 w-36 text-xs" />
        </div>
      </TableCell>
      <TableCell className={CS}>
        <Select value={f.societe || AUCUNE} onValueChange={(v) => setF({ ...f, societe: v === AUCUNE ? "" : v })}>
          <SelectTrigger size="sm" className="h-8 w-24 text-xs" aria-label="Société (nouveau membre)"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={AUCUNE}>—</SelectItem>{SOCIETES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
      </TableCell>
      <TableCell className={cn(CS, "text-2xs text-encre-pale")} colSpan={2}>Mot de passe provisoire {MOT_DE_PASSE_PROVISOIRE}, à changer à la première connexion</TableCell>
      <TableCell className={cn(CS, "text-right")}>
        <Button size="icon-sm" onClick={() => void valider()} disabled={enCours} aria-label="Créer le membre" title="Ajouter (Entrée) · vider (Échap)"><PlusIcon /></Button>
      </TableCell>
    </TableRow>
  );
}

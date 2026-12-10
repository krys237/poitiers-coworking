// Gestion des sociétés (entités) — Paramètres → Sociétés.
//
// Il manquait : `entites.creer` et `entites.modifier` existaient côté serveur depuis le lot M1,
// mais aucun écran ne les appelait. Les deux sociétés de recette avaient dû être créées par un
// import direct en base, et le propriétaire ne pouvait pas en ajouter lui-même — alors que c'est
// précisément l'exigence qu'il avait posée : « laisser à chaque responsable la latitude de
// rallonger la liste de ses sociétés ».
//
// Vocabulaire : à l'écran on dit « société », dans le code `entite` — pour ne jamais la confondre
// avec le déclarant de paie (`societe` : SESAME / SOFINA / SGC), qui est transversal.

import * as React from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { MODULES, type Categorie } from "../../../convex/rbac";
import { entiteConfiguree, MODULES_INCOMPRESSIBLES } from "../../../convex/lib/modulesEntite";
import { toast } from "sonner";
import { Building2, ImagePlusIcon, ListChecksIcon, LockIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { messageErreur } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Champ } from "@/components/app/champs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** Le code est un slug : il sert de clé stable dans les exports et les journaux. */
const slug = (x: string) =>
  x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 31);

type Entite = {
  entiteId: string; nom: string; code: string; actif: boolean; ordre: number;
  raisonSociale?: string; adresse?: string; telephone?: string;
  niu?: string; numeroCnps?: string; registreCommerce?: string;
  dirigeant?: string; emailExpediteur?: string;
  logoId?: Id<"_storage">; logoUrl?: string | null;
  /** `undefined` = non configurée (tous les modules) ; `[]` = configurée à vide (aucun). */
  modulesActifs?: string[];
};

const VIERGE = {
  nom: "", code: "", raisonSociale: "", adresse: "", telephone: "",
  niu: "", numeroCnps: "", registreCommerce: "", dirigeant: "", emailExpediteur: "",
};

export function GestionSocietes() {
  const entites = useQuery(api.entites.liste, {}) as Entite[] | undefined;
  const creer = useMutation(api.entites.creer);
  const modifier = useMutation(api.entites.modifier);

  const [ouvert, setOuvert] = React.useState(false);
  const [f, setF] = React.useState(VIERGE);
  const [enCours, setEnCours] = React.useState(false);
  // Le code se déduit du nom tant que l'utilisateur ne l'a pas touché lui-même : une saisie
  // commencée à la main ne doit jamais être écrasée par une suggestion qui arrive après.
  const [codeManuel, setCodeManuel] = React.useState(false);

  const champ = (cle: keyof typeof VIERGE, libelle: string, placeholder?: string, requis?: boolean) => (
    <Champ libelle={libelle} requis={requis}>
      {(a) => (
        <Input
          {...a} required={requis} placeholder={placeholder} value={f[cle]}
          onChange={(e) => {
            const v = e.target.value;
            setF((x) => ({ ...x, [cle]: v, ...(cle === "nom" && !codeManuel ? { code: slug(v) } : {}) }));
          }}
        />
      )}
    </Champ>
  );

  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.nom.trim()) { toast.error("Le nom de la société est requis."); return; }
    if (!f.code.trim()) { toast.error("Le code est requis : il sert de clé stable."); return; }
    setEnCours(true);
    try {
      await creer({
        nom: f.nom.trim(), code: f.code.trim(),
        raisonSociale: f.raisonSociale.trim() || undefined,
        adresse: f.adresse.trim() || undefined,
        telephone: f.telephone.trim() || undefined,
        niu: f.niu.trim() || undefined,
        numeroCnps: f.numeroCnps.trim() || undefined,
        registreCommerce: f.registreCommerce.trim() || undefined,
        dirigeant: f.dirigeant.trim() || undefined,
        emailExpediteur: f.emailExpediteur.trim() || undefined,
      });
      toast.success(`« ${f.nom.trim()} » créée`, {
        description: "Elle apparaît dans le sélecteur de société. Ses écrans sont vides : rien n'est repris d'une autre société.",
      });
      setF(VIERGE); setCodeManuel(false); setOuvert(false);
    } catch (err) {
      toast.error("Société non créée", { description: messageErreur(err) });
    } finally { setEnCours(false); }
  };

  const basculerActif = async (e: Entite) => {
    try {
      await modifier({ entiteId: e.entiteId as any, actif: !e.actif });
      toast.success(e.actif ? `« ${e.nom} » désactivée` : `« ${e.nom} » réactivée`);
    } catch (err) {
      toast.error("Modification refusée", { description: messageErreur(err) });
    }
  };

  return (
    <div className="rounded-2xl border border-filet bg-surface shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-filet px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Building2 className="h-4 w-4 text-ocean-profond" aria-hidden="true" />
            Sociétés
          </div>
          <p className="mt-0.5 max-w-2xl text-2xs text-encre-pale">
            Chaque société est une <strong>personne morale</strong> : son registre du commerce, son
            NIU, ses employés, ses comptes. Les écrans ne montrent que la société active, et le
            sélecteur du bandeau n'apparaît qu'à partir de deux sociétés accessibles.
          </p>
        </div>
        <Dialog open={ouvert} onOpenChange={setOuvert}>
          <DialogTrigger asChild>
            <Button size="sm"><PlusIcon /> Nouvelle société</Button>
          </DialogTrigger>
          <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
            <form onSubmit={enregistrer}>
              <DialogHeader>
                <DialogTitle>Nouvelle société</DialogTitle>
                <DialogDescription>
                  Elle démarre <strong>vide</strong> : aucun employé, aucun document, aucune écriture
                  n'est reprise d'une autre société. L'identité juridique saisie ici est celle qui
                  figurera sur ses contrats et ses déclarations.
                </DialogDescription>
              </DialogHeader>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">{champ("nom", "Nom affiché", "EDR-TIM", true)}</div>
                <Champ
                  libelle="Code"
                  requis
                  aide="Minuscules, chiffres et tirets. IMMUABLE après création : il sert de clé dans les exports et les journaux."
                >
                  {(a) => (
                    <Input
                      {...a} required placeholder="edrtim" value={f.code}
                      onChange={(e) => { setCodeManuel(true); setF((x) => ({ ...x, code: slug(e.target.value) })); }}
                    />
                  )}
                </Champ>
                {champ("raisonSociale", "Raison sociale", "EDR-TIM SARL")}
                {champ("registreCommerce", "N° registre du commerce", "RC/DLA/2019/B/1234")}
                {champ("niu", "NIU", "M0..............")}
                {champ("numeroCnps", "N° CNPS employeur")}
                {champ("dirigeant", "Dirigeant", "Signe les contrats et les actes")}
                <div className="sm:col-span-2">{champ("adresse", "Adresse", "Akwa, Douala")}</div>
                {champ("telephone", "Téléphone")}
                {champ("emailExpediteur", "E-mail expéditeur", "paie@societe.cm")}
              </div>
              <DialogFooter className="mt-5">
                <Button type="button" variant="outline" onClick={() => setOuvert(false)}>Annuler</Button>
                <Button type="submit" disabled={enCours}>{enCours ? "Création…" : "Créer la société"}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {entites === undefined ? (
        <p className="p-4 text-xs text-encre-pale">Chargement…</p>
      ) : entites.length === 0 ? (
        <p className="p-4 text-xs text-encre-pale">Aucune société. Créez la première.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nom</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Identité juridique</TableHead>
              <TableHead>Modules</TableHead>
              <TableHead>Active</TableHead>
              <TableHead className="text-right">Modifier</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entites.map((e) => {
              const manque = [
                !e.registreCommerce && "registre du commerce",
                !e.niu && "NIU",
                !e.dirigeant && "dirigeant",
              ].filter(Boolean) as string[];
              return (
                <TableRow key={e.entiteId}>
                  <TableCell className="font-semibold">
                    <div className="flex items-center gap-2">
                      {e.logoUrl ? (
                        <img src={e.logoUrl} alt="" className="h-6 w-6 rounded object-contain border border-filet bg-white p-0.5" />
                      ) : null}
                      <span>{e.nom}</span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-2xs text-encre-pale">{e.code}</TableCell>
                  <TableCell className="text-2xs">
                    {manque.length === 0
                      ? <span className="text-encre-douce">complète</span>
                      : <span className="text-ocre-fonce">à renseigner : {manque.join(", ")}</span>}
                  </TableCell>
                  <TableCell>
                    <BoutonModules entite={e} />
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={e.actif}
                      onCheckedChange={() => void basculerActif(e)}
                      aria-label={`Société ${e.nom} active`}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <BoutonModifierEntite entite={e} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <p className="border-t border-filet px-4 py-2.5 text-2xs text-encre-pale">
        Désactiver une société la retire du sélecteur de tous les membres sans rien supprimer :
        ses données restent en base et redeviennent visibles à la réactivation. Seul le super
        administrateur continue de la voir, pour pouvoir la rouvrir.
      </p>
    </div>
  );
}

// --- Édition d'une société (identité juridique + logo) -----------------------------------

function BoutonModifierEntite({ entite }: { entite: Entite }) {
  const modifier = useMutation(api.entites.modifier);
  const genererUploadUrlLogo = useMutation(api.entites.genererUploadUrlLogo);

  const [ouvert, setOuvert] = React.useState(false);
  const [enCours, setEnCours] = React.useState(false);
  const [uploadEnCours, setUploadEnCours] = React.useState(false);
  const [f, setF] = React.useState({
    nom: entite.nom,
    raisonSociale: entite.raisonSociale ?? "",
    registreCommerce: entite.registreCommerce ?? "",
    niu: entite.niu ?? "",
    numeroCnps: entite.numeroCnps ?? "",
    dirigeant: entite.dirigeant ?? "",
    adresse: entite.adresse ?? "",
    telephone: entite.telephone ?? "",
    emailExpediteur: entite.emailExpediteur ?? "",
  });
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!ouvert) return;
    setF({
      nom: entite.nom,
      raisonSociale: entite.raisonSociale ?? "",
      registreCommerce: entite.registreCommerce ?? "",
      niu: entite.niu ?? "",
      numeroCnps: entite.numeroCnps ?? "",
      dirigeant: entite.dirigeant ?? "",
      adresse: entite.adresse ?? "",
      telephone: entite.telephone ?? "",
      emailExpediteur: entite.emailExpediteur ?? "",
    });
  }, [ouvert, entite]);

  const champ = (cle: keyof typeof f, libelle: string, placeholder?: string, requis?: boolean) => (
    <Champ libelle={libelle} requis={requis}>
      {(a) => (
        <Input
          {...a}
          required={requis}
          placeholder={placeholder}
          value={f[cle]}
          onChange={(e) => setF((x) => ({ ...x, [cle]: e.target.value }))}
        />
      )}
    </Champ>
  );

  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.nom.trim()) {
      toast.error("Le nom de la société est requis.");
      return;
    }
    setEnCours(true);
    try {
      await modifier({
        entiteId: entite.entiteId as Id<"entites">,
        nom: f.nom.trim(),
        raisonSociale: f.raisonSociale.trim(),
        registreCommerce: f.registreCommerce.trim(),
        niu: f.niu.trim(),
        numeroCnps: f.numeroCnps.trim(),
        dirigeant: f.dirigeant.trim(),
        adresse: f.adresse.trim(),
        telephone: f.telephone.trim(),
        emailExpediteur: f.emailExpediteur.trim(),
      });
      toast.success(`« ${f.nom.trim()} » mise à jour`);
      setOuvert(false);
    } catch (err) {
      toast.error("Modification refusée", { description: messageErreur(err) });
    } finally {
      setEnCours(false);
    }
  };

  const televerserLogo = async (fichier: File) => {
    if (!fichier.type.startsWith("image/")) {
      toast.error("Choisissez un fichier image (PNG, JPEG, WebP, SVG).");
      return;
    }
    if (fichier.size > 2 * 1024 * 1024) {
      toast.error("Le logo ne doit pas dépasser 2 Mo.");
      return;
    }
    setUploadEnCours(true);
    try {
      const url = await genererUploadUrlLogo({});
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": fichier.type },
        body: fichier,
      });
      if (!res.ok) throw new Error("Échec du téléversement du logo.");
      const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
      await modifier({ entiteId: entite.entiteId as Id<"entites">, logoId: storageId });
      toast.success(`Logo de « ${entite.nom} » enregistré`);
    } catch (err) {
      toast.error("Logo non enregistré", { description: messageErreur(err) });
    } finally {
      setUploadEnCours(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const retirerLogo = async () => {
    setUploadEnCours(true);
    try {
      await modifier({ entiteId: entite.entiteId as Id<"entites">, logoId: null });
      toast.success(`Logo de « ${entite.nom} » retiré`);
    } catch (err) {
      toast.error("Suppression refusée", { description: messageErreur(err) });
    } finally {
      setUploadEnCours(false);
    }
  };

  return (
    <Dialog open={ouvert} onOpenChange={setOuvert}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-2xs">
          <PencilIcon className="h-3 w-3" />
          Éditer
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={enregistrer}>
          <DialogHeader>
            <DialogTitle>Modifier « {entite.nom} »</DialogTitle>
            <DialogDescription>
              Code immuable : <span className="font-mono">{entite.code}</span>. L'identité juridique
              et le logo s'appliquent dans l'interface, les bulletins et les actes de cette société.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-filet bg-papier p-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-filet bg-white p-1.5">
              {entite.logoUrl ? (
                <img src={entite.logoUrl} alt={entite.nom} className="h-full w-full object-contain" />
              ) : (
                <Building2 className="h-6 w-6 text-encre-pale" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold">Logo de la société</div>
              <div className="text-2xs text-encre-pale">Affiché dans la barre latérale lorsque cette société est active (PNG/JPEG/WebP, max 2 Mo).</div>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void televerserLogo(file);
              }}
            />
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploadEnCours}
                onClick={() => inputRef.current?.click()}
              >
                <ImagePlusIcon className="h-3.5 w-3.5" />
                {uploadEnCours ? "Envoi…" : entite.logoUrl ? "Changer" : "Ajouter"}
              </Button>
              {entite.logoId ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={uploadEnCours}
                  onClick={() => void retirerLogo()}
                  title="Retirer le logo"
                >
                  <Trash2Icon className="h-3.5 w-3.5 text-carmin" />
                </Button>
              ) : null}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">{champ("nom", "Nom affiché", "EDR-TIM", true)}</div>
            {champ("raisonSociale", "Raison sociale", "EDR-TIM SARL")}
            {champ("registreCommerce", "N° registre du commerce", "RC/DLA/2019/B/1234")}
            {champ("niu", "NIU", "M0..............")}
            {champ("numeroCnps", "N° CNPS employeur")}
            {champ("dirigeant", "Dirigeant", "Signe les contrats et les actes")}
            {champ("telephone", "Téléphone")}
            <div className="sm:col-span-2">{champ("adresse", "Adresse", "Akwa, Douala")}</div>
            <div className="sm:col-span-2">{champ("emailExpediteur", "E-mail expéditeur", "paie@societe.cm")}</div>
          </div>

          <DialogFooter className="mt-5">
            <Button type="button" variant="outline" onClick={() => setOuvert(false)} disabled={enCours}>
              Annuler
            </Button>
            <Button type="submit" disabled={enCours}>
              {enCours ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Modules ouverts sur une société ------------------------------------------------------
//
// Besoin du propriétaire, 07/12/2026 : passer de POITIERS (structure sanitaire) à EDR-TIM ou à
// la pharmacie LILAS ne doit pas imposer les mêmes écrans — mais rien n'est codé en dur : c'est
// la direction qui coche, ici, ce dont chaque société a besoin. La liste des cases et leurs
// libellés viennent de `rbac.MODULES`, jamais recopiés à la main.
//
// Deux états à ne jamais confondre à l'écran (voir `convex/lib/modulesEntite.ts`) :
//  - NON CONFIGURÉE (`modulesActifs` absent) : les sociétés d'avant ce champ (POITIERS, EDR-TIM)
//    — tous les écrans restent ouverts, pour ne rien éteindre d'un coup.
//  - CONFIGURÉE À VIDE (`modulesActifs: []`) : une société neuve, qui attend qu'on coche.

/** Regroupées comme le menu latéral les présente (Exploitation / Paie / Finances / Direction). */
const CATEGORIES_MODULES = Array.from(new Set(MODULES.map((m) => m.categorie))) as Categorie[];
const EST_INCOMPRESSIBLE = (cle: string) => (MODULES_INCOMPRESSIBLES as readonly string[]).includes(cle);

/** Les cases d'une catégorie. Le tableau de bord (« / ») n'est pas une ligne de `rbac.MODULES` —
 *  ce n'est pas une case de la matrice des droits, elle est ouverte à tout membre autorisé — mais
 *  c'est l'un des deux incompressibles, et le menu la range dans « Exploitation ». */
function casesDe(cat: Categorie): { cle: string; libelle: string; description?: string }[] {
  const base = MODULES.filter((m) => m.categorie === cat).map((m) => ({
    cle: m.cle,
    libelle: m.libelle,
    description: [m.voir, m.faire].filter(Boolean).join(" · ") || undefined,
  }));
  if (cat === "Exploitation") {
    return [{ cle: "/", libelle: "Tableau de bord", description: "Écran d'entrée, ouvert à tout membre autorisé" }, ...base];
  }
  return base;
}

function statutModules(modulesActifs: Entite["modulesActifs"]): { texte: string; classe: string } {
  if (!entiteConfiguree(modulesActifs)) {
    return { texte: "Non configurée : tous les écrans sont ouverts", classe: "text-ocre-fonce" };
  }
  if (modulesActifs!.length === 0) {
    return { texte: "Configurée à vide : aucun écran ouvert", classe: "text-carmin" };
  }
  return { texte: `Configurée : ${modulesActifs!.length} module(s) actif(s)`, classe: "text-encre-douce" };
}

function CaseModule({ cle, libelle, description, checked, verrou, onToggle }: {
  cle: string; libelle: string; description?: string; checked: boolean; verrou: boolean; onToggle: () => void;
}) {
  return (
    <label
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2 text-xs transition-colors",
        checked ? "border-ocean-ciel bg-ocean-brume/40" : "border-filet bg-papier",
        verrou ? "cursor-default" : "cursor-pointer",
      )}
    >
      <Checkbox checked={checked} disabled={verrou} onCheckedChange={onToggle} className="mt-0.5" aria-label={libelle} />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-semibold">
          {libelle}
          {verrou && <LockIcon className="h-3 w-3 shrink-0 text-encre-pale" aria-hidden="true" />}
        </span>
        {description && <span className="block text-2xs text-encre-pale">{description}</span>}
        {verrou && (
          <span className="block text-2xs text-ocean-profond">
            {cle === "/"
              ? "Toujours ouvert : c'est l'écran d'entrée."
              : "Toujours ouvert : sans lui, plus aucun écran pour configurer la société."}
          </span>
        )}
      </span>
    </label>
  );
}

function DialogModules({ entite, open, onOpenChange }: { entite: Entite; open: boolean; onOpenChange: (ouvert: boolean) => void }) {
  const enregistrerModules = useMutation(api.entites.enregistrerModules);
  const configuree = entiteConfiguree(entite.modulesActifs);
  // Non configurée : on part de TOUT (l'état effectif actuel), pas d'une liste vide — cocher
  // « Enregistrer » sans rien toucher ne doit pas soudain éteindre vingt écrans à la société.
  const initial = React.useMemo(
    () => new Set(configuree ? entite.modulesActifs! : MODULES.map((m) => m.cle).concat("/")),
    [configuree, entite.modulesActifs],
  );
  const [choix, setChoix] = React.useState<Set<string>>(initial);
  React.useEffect(() => { if (open) setChoix(new Set(initial)); }, [open, initial]);
  const [enCours, setEnCours] = React.useState(false);

  const toggle = (cle: string) => {
    if (EST_INCOMPRESSIBLE(cle)) return;
    setChoix((s) => {
      const n = new Set(s);
      n.has(cle) ? n.delete(cle) : n.add(cle);
      return n;
    });
  };

  const modifs = choix.size !== initial.size || [...choix].some((c) => !initial.has(c));
  const statut = statutModules(entite.modulesActifs);

  const enregistrer = async () => {
    setEnCours(true);
    try {
      await enregistrerModules({ entiteId: entite.entiteId as any, modules: [...choix] });
      toast.success(`Modules de « ${entite.nom} » enregistrés`, {
        description: `${choix.size} module(s) actif(s)`,
      });
      onOpenChange(false);
    } catch (err) {
      toast.error("Enregistrement refusé", { description: messageErreur(err) });
    } finally { setEnCours(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Modules de « {entite.nom} »</DialogTitle>
          <DialogDescription>
            <span className={statut.classe}>{statut.texte}</span>
            {" — "}cochez ce dont cette société a besoin. Fermer un module le retire du menu et
            de ses écrans pour tout le monde, quel que soit son rôle ; ouvrir un module ne donne
            aucun droit par lui-même.
          </DialogDescription>
        </DialogHeader>
        <div className="mt-3 space-y-4">
          {CATEGORIES_MODULES.map((cat) => (
            <div key={cat} className="space-y-1.5">
              <div className="px-0.5 text-2xs font-semibold uppercase tracking-wide text-ocean-nuit">{cat}</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {casesDe(cat).map((m) => (
                  <CaseModule
                    key={m.cle}
                    cle={m.cle}
                    libelle={m.libelle}
                    description={m.description}
                    checked={EST_INCOMPRESSIBLE(m.cle) || choix.has(m.cle)}
                    verrou={EST_INCOMPRESSIBLE(m.cle)}
                    onToggle={() => toggle(m.cle)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter className="mt-5">
          <Button type="button" variant="outline" size="sm" disabled={enCours || !modifs} onClick={() => setChoix(new Set(initial))}>
            <RotateCcwIcon /> Annuler les changements
          </Button>
          <Button type="button" size="sm" disabled={enCours || !modifs} onClick={() => void enregistrer()}>
            {enCours ? "Enregistrement…" : "Enregistrer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BoutonModules({ entite }: { entite: Entite }) {
  const [ouvert, setOuvert] = React.useState(false);
  const statut = statutModules(entite.modulesActifs);
  return (
    <div>
      <Button type="button" variant="outline" size="sm" onClick={() => setOuvert(true)}>
        <ListChecksIcon /> Modules
      </Button>
      <p className={cn("mt-1 text-2xs", statut.classe)}>{statut.texte}</p>
      <DialogModules entite={entite} open={ouvert} onOpenChange={setOuvert} />
    </div>
  );
}

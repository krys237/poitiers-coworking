import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuthActions } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Role, type Cellule } from "../../convex/rbac";
import { Header } from "./Header";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import logoCowork from "@/assets/logo-cowork-image.png";
import {
  LayoutDashboard,
  Wallet,
  FolderOpen,
  ClipboardCheck,
  ShoppingBag,
  Wrench,
  TrendingUp,
  LifeBuoy,
  Percent,
  Stethoscope,
  Users,
  TableProperties,
  ListOrdered,
  FileCheck2,
  FileText,
  Mail,
  CalendarDays,
  Archive,
  ShieldAlert,
  SlidersHorizontal,
  UserCog,
  History,
  Code2,
  Settings,
  LogOut,
  PanelLeftOpen,
  PanelLeftClose,
  FileSpreadsheet,
  FileSignature,
  Bell,
  Building2,
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FournisseurEntite, useEntite } from "@/app/EntiteActive";
import { droitsDansEntite, moduleOuvertSurEntite } from "../../convex/lib/modulesEntite";
import { BandeauEntite } from "@/components/app/bandeau-entite";
import { InvitationPush } from "@/components/app/invitation-push";
import { useMe } from "../auth/useMe";
import "../auth/auth.css";

// Mode « rail » : la barre latérale se replie en une colonne d'icônes de 64 px.
//
// Deux sources, une seule priorité : un écran très large (le récapitulatif salaires
// et ses 18 colonnes) peut SUGGÉRER le repli le temps qu'il est affiché
// (`useRailLateral`) — mais dès que la RH choisit elle-même l'état de la barre
// (bouton replier/déplier), ce choix est un CHOIX, pas une suggestion : il est
// mémorisé (localStorage) et gagne sur toute suggestion future, y compris après
// un rechargement. Avant cette distinction, la suggestion automatique reposait
// sur `setRail` recréée à chaque rendu de `Layout` : l'effet de `useRailLateral`
// se redéclenchait alors sans que l'écran change, et republiait aussitôt la barre
// — le bouton « Déplier » semblait ne jamais répondre (constat RH).
const CLE_RAIL_MANUEL = "rail-lateral:choix";

function lireRailManuel(): boolean | null {
  try {
    const v = window.localStorage.getItem(CLE_RAIL_MANUEL);
    return v === null ? null : v === "1";
  } catch {
    return null;
  }
}

const RailContext = createContext<{ rail: boolean; setRail: (rail: boolean) => void }>({
  rail: false,
  setRail: () => {},
});

/** Suggestion (pas un ordre) : un écran large peut proposer le repli tant qu'il est affiché. */
export function useRailLateral(actif: boolean) {
  const { setRail } = useContext(RailContext);
  useEffect(() => {
    setRail(actif);
    return () => setRail(false);
  }, [actif, setRail]);
}

type NavItem = {
  to: string;
  label: string;
  perm: string;
  icon: React.ComponentType<{ className?: string }>;
};

const NAV: { grp: string; items: NavItem[] }[] = [
  {
    grp: "Exploitation",
    items: [
      { to: "/", label: "Tableau de bord", perm: "/", icon: LayoutDashboard },
      { to: "/financier", label: "Récapitulatif financier", perm: "/financier", icon: Wallet },
      { to: "/documents", label: "Documents", perm: "/documents", icon: FolderOpen },
      { to: "/comptes-rendus", label: "Comptes rendus", perm: "/comptes-rendus", icon: ClipboardCheck },
      { to: "/mes-bulletins", label: "Mes bulletins", perm: "/mes-bulletins", icon: FileText },
      { to: "/notifications", label: "Mes notifications", perm: "/notifications", icon: Bell },
      { to: "/commandes", label: "Commandes", perm: "/commandes", icon: ShoppingBag },
      { to: "/interventions", label: "Interventions", perm: "/interventions", icon: Wrench },
      { to: "/caisse", label: "Caisse du mois", perm: "/caisse", icon: TrendingUp },
      { to: "/primes-medecins", label: "Primes médecins", perm: "/primes-medecins", icon: Stethoscope },
      { to: "/tickets", label: "Tickets", perm: "/tickets", icon: LifeBuoy },
    ],
  },
  {
    grp: "Paie",
    items: [
      { to: "/actes", label: "Actes RH", perm: "/actes", icon: FileSignature },
      { to: "/employes", label: "Employés", perm: "/employes", icon: Users },
      // `perm` reprend exactement la clé de la route correspondante dans App.tsx :
      // le menu et le garde d'accès lisent ainsi le même droit (`me.droits`, rbac.MODULES).
      { to: "/paie/saisie", label: "Récapitulatif salaires", perm: "/paie/saisie", icon: TableProperties },
      { to: "/paie/liste", label: "Liste des salaires", perm: "/paie/liste", icon: ListOrdered },
      { to: "/paie/bulletins", label: "Bulletins du mois", perm: "/paie/bulletins", icon: FileCheck2 },
      { to: "/paie/courrier", label: "Courrier de paie", perm: "/paie/courrier", icon: Mail },
      { to: "/paie/planning", label: "Planning des absences", perm: "/paie/planning", icon: CalendarDays },
      { to: "/paie/dipe", label: "DIPE (impôts & CNPS)", perm: "/paie/dipe", icon: FileSpreadsheet },
      { to: "/retenues-medecins", label: "Honoraires médecins", perm: "/retenues-medecins", icon: Percent },
      { to: "/paie/archives", label: "Archives", perm: "/paie/archives", icon: Archive },
    ],
  },
  {
    grp: "Contrôle",
    items: [
      { to: "/audit", label: "Audit confidentiel", perm: "/audit", icon: ShieldAlert },
      { to: "/bareme", label: "Barème", perm: "/bareme", icon: SlidersHorizontal },
      { to: "/membres", label: "Membres", perm: "/membres", icon: UserCog },
      { to: "/journal", label: "Journal d'activité", perm: "/journal", icon: History },
      { to: "/api-readme", label: "Fiche API", perm: "/api-readme", icon: Code2 },
      { to: "/parametres", label: "Paramètres", perm: "/parametres", icon: Settings },
    ],
  },
];

function SidebarContent({
  role: _role,
  me,
  onItemClick,
  signOut,
  onReplier,
}: {
  role: Role;
  me: any;
  onItemClick?: () => void;
  signOut: () => Promise<unknown>;
  /** Repli manuel vers le rail — absent sur la barre mobile (le tiroir se ferme autrement). */
  onReplier?: () => void;
}) {
  // INTERSECTION, jamais une substitution : la société dit ce qui existe chez elle, les droits
  // disent ce que CE membre y fait. Un module fermé sur la société disparaît du menu même pour
  // le Directeur Général ; un droit grand ouvert ne fait réapparaître aucun module fermé.
  const { entiteId, entite, nom, modulesActifs } = useEntite();
  const droits = useMemo(() => {
    const d = droitsDansEntite<Cellule>(me?.droits ?? {}, modulesActifs);
    if (me?.role === "super_admin" && me?.droits?.["/api-readme"]) {
      d["/api-readme"] = me.droits["/api-readme"];
    }
    return d;
  }, [me?.droits, me?.role, modulesActifs]);
  // Ce qui attend une décision de MA part sur les tickets (N5). La requête rend 0 pour qui
  // n'arbitre ni ne traite : la pastille ne s'affiche donc que chez les deux destinataires.
  const ticketsEnAttente = useQuery(
    api.tickets.enAttente,
    entiteId && droits?.["/tickets"]?.voir ? { entiteId: entiteId as Id<"entites"> } : "skip",
  ) ?? 0;
  return (
    <div className="relative flex h-full flex-col justify-between bg-gradient-to-b from-blue-600 via-[#0077b6] to-[#0077b6] text-slate-800 overflow-hidden border-r border-blue-700/30">
      {/*
        1. Fond bleu continu étendu sur toute la hauteur de la barre latérale :
        Descend du bleu supérieur jusqu'au bloc de déconnexion tout en bas.
      */}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-blue-600 via-[#0077b6] to-[#0077b6]"
        aria-hidden="true"
      />

      {onReplier && (
        <button
          type="button"
          onClick={onReplier}
          title="Replier la barre latérale"
          aria-label="Replier la barre latérale"
          className="absolute right-2 top-2 z-20 rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      )}

      {/* 2. En-tête : Logo & Titre Institutionnel de la société active */}
      <div className="relative z-10 flex flex-col items-center px-4 pt-5 pb-3 text-center">
        <div className="flex h-12 min-w-12 items-center justify-center rounded-2xl bg-white px-2.5 py-2 shadow-md ring-1 ring-black/5">
          {entite?.logoUrl ? (
            <img
              src={entite.logoUrl}
              alt={nom ?? "Logo société"}
              className="h-9 w-auto max-w-[140px] object-contain"
            />
          ) : !entite || entite.code === "poitiers" ? (
            <img
              src={logoCowork}
              alt={nom ?? "POITIERS COWORKING"}
              className="h-9 w-auto object-contain"
            />
          ) : (
            <Building2 className="h-7 w-7 text-ocean-profond" aria-hidden="true" />
          )}
        </div>
        <div className="mt-2.5 text-xs font-bold tracking-wider uppercase text-white drop-shadow-sm">
          {nom ?? "Plateforme"}
        </div>
        <div className="text-2xs font-medium text-blue-100/90">
          Plateforme de gestion & paie
        </div>
      </div>

      {/* 
        3. Carte blanche de navigation :
        Coins supérieurs arrondis généreux (rounded-t-[26px]) avec ombre douce
        diffuse vers le haut pour une transition organique et fluide avec le bleu.
      */}
      <div className="relative z-10 flex flex-1 flex-col mx-2.5 rounded-t-[26px] bg-white text-slate-700 shadow-[0_-8px_25px_rgba(13,80,208,0.12),0_2px_8px_rgba(0,0,0,0.03)] border-t border-white/60 overflow-hidden">
        {/* Liste des fonctionnalités scrollable */}
        <div className="flex-1 overflow-y-auto px-3 py-3.5">
          <nav className="space-y-4">
            {NAV.map((g) => {
              const items = g.items.filter((i) => !!droits?.[i.perm]?.voir);
              if (!items.length) return null;
              return (
                <div key={g.grp} className="space-y-1">
                  <div className="px-3 text-2xs font-bold uppercase tracking-wider text-slate-400">
                    {g.grp}
                  </div>
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          end={item.to === "/"}
                          onClick={onItemClick}
                          className={({ isActive }) =>
                            cn(
                              "group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium transition-all duration-150",
                              isActive
                                ? "!bg-gradient-to-r !from-blue-600 !to-[#0077b6] !text-white shadow-sm font-semibold"
                                : "text-slate-600 hover:bg-slate-50 hover:text-blue-600"
                            )
                          }
                        >
                          {({ isActive }) => (
                            <>
                              <Icon
                                className={cn(
                                  "h-4 w-4 shrink-0 transition-colors",
                                  isActive
                                    ? "!text-white"
                                    : "text-slate-400 group-hover:text-blue-600"
                                )}
                              />
                              <span className={cn("truncate", isActive ? "!text-white font-semibold" : "")}>
                                {item.label}
                              </span>
                              {/* « Envoyé à deux personnes » (N5) se traduit par un ACHEMINEMENT :
                                  le ticket apparaît chez le Directeur et chez le développeur, et
                                  la pastille dit ce qui attend une action de LEUR part. */}
                              {item.to === "/tickets" && ticketsEnAttente ? (
                                <span
                                  className={cn(
                                    "ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                                    isActive ? "bg-white/25 text-white" : "bg-carmin text-white",
                                  )}
                                  title={`${ticketsEnAttente} ticket(s) en attente de votre décision`}
                                >
                                  {ticketsEnAttente}
                                </span>
                              ) : null}
                            </>
                          )}
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>
      </div>

      {/* 
        4. Bas de la Sidebar : Profil utilisateur conservé en Bleu nuit
        comme demandé ("laisser le poste tout en bas en bleu comme actuellement")
      */}
      <div className="relative z-10 border-t border-ocean-profond/40 bg-ocean-nuit px-4 py-3.5 text-slate-200">
        {me === undefined ? (
          <div className="text-2xs text-slate-400">Chargement…</div>
        ) : me === null ? (
          <div className="rounded-lg bg-amber-950/40 p-2 text-2xs text-amber-200 border border-amber-800/40">
            Session expirée — rechargez la page.
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ocean-profond text-xs font-bold text-white shadow-sm ring-2 ring-ocean-ceruleen/40">
              {me.nom ? me.nom.charAt(0).toUpperCase() : "U"}
            </div>
            <Link to="/mon-compte" onClick={onItemClick} className="min-w-0 flex-1 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-white/60" title="Mon compte : identifiants et mot de passe">
              <div className="truncate text-xs font-semibold text-white">
                {me.nom ?? me.email}
              </div>
              <div className="flex items-center gap-1.5 text-2xs text-ocean-ciel/80">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-emerald-400/20" />
                <span className="truncate">{me.roleLibelle} · niv. {me.niveau}</span>
              </div>
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              title="Se déconnecter"
              aria-label="Se déconnecter"
              className="shrink-0 rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-ocean-profond hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Barre latérale repliée : mêmes entrées, même filtrage d'accès, icônes seules. */
function RailLateral({
  role: _role,
  me,
  signOut,
  onDeplier,
}: {
  role: Role;
  me: any;
  signOut: () => Promise<unknown>;
  onDeplier: () => void;
}) {
  // Même intersection que la barre dépliée (`SidebarContent`) : voir ce commentaire plus haut.
  const { entiteId, entite, nom, modulesActifs } = useEntite();
  const droits = useMemo(() => {
    const d = droitsDansEntite<Cellule>(me?.droits ?? {}, modulesActifs);
    if (me?.role === "super_admin" && me?.droits?.["/api-readme"]) {
      d["/api-readme"] = me.droits["/api-readme"];
    }
    return d;
  }, [me?.droits, me?.role, modulesActifs]);
  const items = NAV.flatMap((g) => g.items).filter((i) => !!droits?.[i.perm]?.voir);
  const ticketsEnAttente = useQuery(
    api.tickets.enAttente,
    entiteId && droits?.["/tickets"]?.voir ? { entiteId: entiteId as Id<"entites"> } : "skip",
  ) ?? 0;
  return (
    <div className="relative flex h-full flex-col justify-between overflow-hidden border-r border-blue-700/30 bg-gradient-to-b from-blue-600 via-[#0077b6] to-[#0077b6]">
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-blue-600 via-[#0077b6] to-[#0077b6]"
        aria-hidden="true"
      />
      {/* `min-h-0` et le défilement ne sont pas décoratifs : le conteneur du rail est en
          `overflow-hidden` + `justify-between`, et un compte qui voit beaucoup de modules — le
          super administrateur en a 27 — remplit la colonne au-delà de la hauteur d'écran. Sans
          eux, le bloc du haut pousse le pied HORS du cadre, où il est rogné : le bouton
          « Déplier » devient invisible et inatteignable, et la barre reste repliée pour toujours.
          Panne constatée en production le 23/11/2026. La barre dépliée, elle, défile depuis
          toujours (`flex-1 overflow-y-auto`) — c'est cette asymétrie qui a laissé passer le
          défaut. */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto px-3 pt-3.5">
        <div className="mb-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white shadow-md ring-1 ring-black/5">
          {entite?.logoUrl ? (
            <img src={entite.logoUrl} alt={nom ?? "Logo"} className="h-6 w-6 object-contain" />
          ) : !entite || entite.code === "poitiers" ? (
            <img src={logoCowork} alt={nom ?? "POITIERS COWORKING"} className="h-6 w-auto object-contain" />
          ) : (
            <Building2 className="h-5 w-5 text-ocean-profond" aria-hidden="true" />
          )}
        </div>
        <nav className="flex flex-col gap-1" aria-label="Navigation principale (repliée)">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                title={item.label}
                aria-label={item.label}
                className={({ isActive }) =>
                  cn(
                    "flex h-10 w-10 items-center justify-center rounded-xl transition-colors",
                    isActive
                      ? "!bg-gradient-to-r !from-blue-600 !to-[#0077b6] !text-white shadow-sm"
                      : "text-slate-500 hover:bg-slate-50 hover:text-blue-600"
                  )
                }
              >
                <span className="relative">
                  <Icon className="h-[18px] w-[18px]" />
                  {/* La barre repliée n'affiche que des icônes : une puce suffit à dire
                      « quelque chose attend », le compte se lit en dépliant. */}
                  {item.to === "/tickets" && ticketsEnAttente ? (
                    <span
                      className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-carmin ring-1 ring-white"
                      title={`${ticketsEnAttente} ticket(s) en attente de votre décision`}
                    />
                  ) : null}
                </span>
              </NavLink>
            );
          })}
        </nav>
      </div>
      {/* `shrink-0` : le pied porte la SEULE sortie du mode replié. Il ne doit jamais céder sa
          hauteur au bloc de navigation, quel que soit le nombre de modules visibles. */}
      <div className="relative z-10 flex shrink-0 flex-col items-center gap-2 border-t border-ocean-profond/40 bg-ocean-nuit py-3">
        <button
          type="button"
          onClick={onDeplier}
          title="Déplier la barre latérale"
          aria-label="Déplier la barre latérale"
          className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-ocean-profond hover:text-white"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
        <Link
          to="/mon-compte"
          className="flex h-9 w-9 items-center justify-center rounded-full bg-ocean-profond text-xs font-bold text-white shadow-sm ring-2 ring-ocean-ceruleen/40"
          title={`${me?.nom ?? me?.email ?? ""} · Mon compte`}
          aria-label="Mon compte"
        >
          {me?.nom ? me.nom.charAt(0).toUpperCase() : "U"}
        </Link>
        <button
          type="button"
          onClick={() => void signOut()}
          title="Se déconnecter"
          aria-label="Se déconnecter"
          className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-ocean-profond hover:text-white"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/**
 * Sélecteur de société (entité) active — Lot 2 du chantier multi-société.
 * Invisible lorsqu'un membre n'accède qu'à une seule société (ou aucune).
 */
export function SelecteurEntite() {
  const { entiteId, entites, basculer } = useEntite();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (entites.length < 2 || !entiteId) return null;
  const changer = (id: string) => {
    const cible = entites.find((e) => e.entiteId === id);
    basculer(id);
    if (cible) {
      if (pathname !== "/mon-compte" && !moduleOuvertSurEntite(cible.modulesActifs, pathname)) {
        navigate("/");
      }
      toast.info(`Société active : ${cible.nom}`);
    }
  };
  return (
    <div className="flex items-center justify-end gap-2 border-b border-filet bg-surface/80 px-4 py-1.5 print:hidden sm:px-6 lg:px-8">
      <Building2 className="h-3.5 w-3.5 text-encre-pale" aria-hidden="true" />
      <span className="text-2xs font-semibold uppercase tracking-wide text-encre-pale">Société</span>
      <Select value={entiteId} onValueChange={changer}>
        <SelectTrigger size="sm" className="h-7 w-auto min-w-44 bg-white text-xs font-medium" aria-label="Société active">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {entites.map((e) => (
            <SelectItem key={e.entiteId} value={e.entiteId}>
              {e.nom}{e.principale ? " · principale" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function Layout() {
  const me = useMe();
  const { signOut } = useAuthActions();
  // `PortailAuth` garantit qu'on n'arrive ici qu'avec un membre autorisé ; le repli sur
  // "employe" ne sert qu'au bref instant de rechargement d'une session.
  const role = (me?.role ?? "employe") as Role;
  const [mobileOpen, setMobileOpen] = useState(false);
  // Suggestion de l'écran courant (useRailLateral) : suivie tant que la RH n'a jamais
  // tranché elle-même. `railManuel` est SON choix, mémorisé et prioritaire dès qu'il existe.
  const [railDemande, setRailDemande] = useState(false);
  const [railManuel, setRailManuelBrut] = useState<boolean | null>(lireRailManuel);
  const setRailManuel = useCallback((v: boolean) => {
    setRailManuelBrut(v);
    try { window.localStorage.setItem(CLE_RAIL_MANUEL, v ? "1" : "0"); } catch { /* stockage indisponible */ }
  }, []);
  const rail = railManuel ?? railDemande;
  // Identité stable : une `setRail` qui changerait à chaque rendu de `Layout` redéclencherait
  // l'effet de `useRailLateral` (son tableau de dépendances la contient) sans que l'écran
  // n'ait changé — et republierait la barre juste après que la RH l'ait dépliée (bug constaté).
  const setRail = useCallback((r: boolean) => setRailDemande(r), []);
  const valeurRail = useMemo(() => ({ rail, setRail }), [rail, setRail]);

  return (
    <FournisseurEntite>
    <RailContext.Provider value={valeurRail}>
    <div className="flex min-h-screen bg-papier text-encre">
      {/* Sidebar Desktop Fixe (ou rail replié) */}
      <aside className={cn("hidden shrink-0 print:!hidden md:block", rail ? "w-16" : "w-64")}>
        <div className="sticky top-0 h-screen shadow-md">
          {rail ? (
            <RailLateral role={role} me={me} signOut={signOut} onDeplier={() => setRailManuel(false)} />
          ) : (
            <SidebarContent role={role} me={me} signOut={signOut} onReplier={() => setRailManuel(true)} />
          )}
        </div>
      </aside>

      {/* Sidebar Mobile en Drawer (Sheet) */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 p-0 border-r-0">
          <SheetTitle className="sr-only">Menu de navigation</SheetTitle>
          <SidebarContent
            role={role}
            me={me}
            signOut={signOut}
            onItemClick={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Conteneur Principal avec Header Bar et Contenu */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Tant que AUTH_DEV_BYPASS est actif, TOUTE personne disposant du lien est
            Directeur Général. Le bandeau doit rester visible et déplaisant. */}
        {me?.modeDev && (
          <div className="auth-bandeau-dev print:hidden">
            Mode développement actif (<code>AUTH_DEV_BYPASS</code>) — toute personne ayant ce lien
            dispose des droits de {me.roleLibelle}. À désactiver avant toute diffusion.
            {" "}<Link to="/connexion" className="underline underline-offset-2 hover:text-white/80">Se connecter avec un compte de test</Link>
          </div>
        )}
        <Header onOpenMobileMenu={() => setMobileOpen(true)} />
        <SelecteurEntite />
        <main className={cn("flex-1 p-4 print:p-0", rail ? "sm:p-5" : "sm:p-6 lg:p-8")}>
          <InvitationPush className="mb-4" />
          <BandeauEntite className="mb-4" />
          <ContenuEntite />
        </main>
      </div>
    </div>
    </RailContext.Provider>
    </FournisseurEntite>
  );
}

/** Démonte et réinitialise proprement tout écran actif dès que la société bascule. */
function ContenuEntite() {
  const { entiteId } = useEntite();
  return (
    <div key={entiteId ?? "chargement"}>
      <Outlet />
    </div>
  );
}

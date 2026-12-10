// Portail d'authentification et garde des routes.
//
// Deux composants, deux rôles distincts :
//  - `<PortailAuth>` décide s'il faut afficher l'application, l'écran de connexion
//    ou l'écran d'attente. Il enveloppe TOUTE l'application (voir App.tsx).
//  - `<Guard perm="/x">` vérifie qu'un membre déjà connecté a le droit d'ouvrir CE module.
//
// Le portail se fonde sur `users.me` (l'avis du serveur) et non sur l'état de session de
// Convex Auth : c'est ce qui permet au mode `AUTH_DEV_BYPASS` de continuer à fonctionner,
// puisqu'il produit un membre sans jamais ouvrir de session côté client.
import { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuthActions } from "@convex-dev/auth/react";
import { MODULES, MODULE_PAR_CLE, type Droits } from "../../convex/rbac";
import { moduleOuvertSurEntite } from "../../convex/lib/modulesEntite";
import { useEntite } from "@/app/EntiteActive";
import { useMe } from "./useMe";
import { Login } from "./Login";
import { MotDePasseObligatoire } from "./MotDePasseObligatoire";
import "./auth.css";

function Patiente({ message }: { message: string }) {
  const { nom } = useEntite();
  return (
    <div className="auth-page">
      <div className="auth-card auth-centre">
        <p className="auth-marque">{nom ?? "Plateforme de gestion"}</p>
        <p className="auth-attente-texte">{message}</p>
      </div>
    </div>
  );
}

/** Compte créé mais pas encore autorisé par un Directeur Général. */
function EnAttente({ email }: { email: string }) {
  const { signOut } = useAuthActions();
  const { nom } = useEntite();
  return (
    <div className="auth-page">
      <div className="auth-card auth-centre">
        <p className="auth-marque">{nom ?? "Plateforme de gestion"}</p>
        <h1 className="auth-titre">Compte en attente d'autorisation</h1>
        <p className="auth-attente-texte">
          Votre compte <b>{email}</b> a bien été créé, mais aucun accès ne lui a encore été attribué.
          Un Directeur Général doit vous autoriser et choisir votre niveau depuis l'écran « Membres ».
        </p>
        <p className="auth-aide">Cette page se mettra à jour d'elle-même dès que ce sera fait.</p>
        <button className="auth-lien" type="button" onClick={() => void signOut()}>Se déconnecter</button>
      </div>
    </div>
  );
}

/** Accès refusé à un module précis (le membre est bien connecté, mais ce module ne lui est pas ouvert). */
function Refuse({ module }: { module: string }) {
  const libelle = MODULE_PAR_CLE[module]?.libelle;
  return (
    <div className="auth-refus">
      <h1>Accès refusé</h1>
      <p>
        {libelle ? `Le module « ${libelle} »` : "Ce module"} ne vous est pas ouvert. Si vous pensez devoir y accéder,
        demandez au Directeur Général de vous l'accorder (Paramètres → Rôles & accès).
      </p>
    </div>
  );
}

/**
 * Accès refusé parce que le module est FERMÉ sur la société active — pas un problème de droits
 * de la personne, un problème de configuration de la société. Un refus qui ne dit pas sa cause
 * fait chercher au mauvais endroit : sans ce message distinct, « Membres & accès » et « Sociétés »
 * seraient confondus alors qu'ils ne se corrigent pas au même endroit.
 */
function RefuseModuleFerme({ module, entiteNom }: { module: string; entiteNom?: string }) {
  const libelle = MODULE_PAR_CLE[module]?.libelle;
  return (
    <div className="auth-refus">
      <h1>Accès refusé</h1>
      <p>
        {libelle ? `Le module « ${libelle} »` : "Ce module"} n'est pas activé pour {entiteNom ?? "cette société"}.
        Un Directeur Général peut l'ouvrir depuis Paramètres → Sociétés.
      </p>
    </div>
  );
}

/**
 * Le membre a « Voir » sans « Faire » : on dit d'emblée ce qui lui est ouvert, plutôt qu'au premier refus.
 * Les cases dépendantes du même écran (`<module>/…`, ex. « toutes les demandes », « validation ») sont
 * rangées selon ce que le membre détient, pour que le bandeau dise vrai pour lui.
 */
function DroitsPartiels({ module, droits }: { module: string; droits: Droits }) {
  const m = MODULE_PAR_CLE[module];
  if (!m) return null;
  const minuscule = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
  const ouverts: string[] = m.voir ? [minuscule(m.voir)] : [];
  const fermes: string[] = m.faire ? [minuscule(m.faire)] : [];
  for (const sous of MODULES.filter((x) => x.cle.startsWith(module + "/"))) {
    const c = droits[sous.cle];
    const texte = minuscule(sous.faire ?? sous.voir ?? sous.libelle);
    (sous.faire ? c?.faire : c?.voir) ? ouverts.push(texte) : fermes.push(texte);
  }
  return (
    <div data-droits="voir" className="mb-3 rounded-lg border border-ocean-ciel/60 bg-ocean-brume/40 px-3 py-2 text-xs text-ocean-nuit print:hidden" role="note">
      <b>Vos droits ici :</b> {ouverts.join(" · ")}.{fermes.length > 0 && <span className="text-encre-douce"> Non ouvert : {fermes.join(" · ")}.</span>}
    </div>
  );
}

/**
 * `/connexion` : l'écran de connexion, même quand le bypass de développement est actif.
 * Une session réelle prime sur le bypass (`getCurrentUser` regarde d'abord Convex Auth) :
 * dès qu'elle est ouverte, on renvoie à l'accueil. Se déconnecter ramène au compte « dev ».
 */
export function PageConnexion() {
  const me = useMe();
  if (me === undefined) return <Patiente message="Vérification de votre session…" />;
  if (me && !me.modeDev) return <Navigate to="/" replace />;
  return <Login />;
}

/**
 * Enveloppe toute l'application : connexion, attente d'autorisation, ou contenu.
 */
export function PortailAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me === undefined) return <Patiente message="Vérification de votre session…" />;
  if (me === null) return <Login />;
  if (me.enAttente) return <EnAttente email={me.email} />;
  // Mot de passe provisoire (décision du 13/10/2026) : le membre choisit le sien avant d'entrer.
  if (me.doitChangerMotDePasse) return <MotDePasseObligatoire me={me} />;
  return <>{children}</>;
}

/**
 * Garde d'un module. `perm` est une clé des droits effectifs (`me.droits`, voir rbac.MODULES).
 *
 * ⚠️ Toute route doit avoir sa clé dans `rbac.MODULES` (ou parmi les clés dérivées de
 * `droitsEffectifs`) : une clé absente est refusée à TOUT LE MONDE, Directeur Général compris.
 * C'est volontaire — mieux vaut fermer une route oubliée que l'ouvrir.
 */
export function Guard({ perm, children }: { perm: string; children: ReactNode }) {
  const me = useMe();
  const { modulesActifs, nom } = useEntite();
  // `PortailAuth` a déjà traité les cas « chargement » et « non connecté » en amont ;
  // ce garde-fou couvre le cas où la session tombe pendant la navigation.
  if (me === undefined) return <Patiente message="Chargement…" />;
  if (me === null) return <Login />;
  const d = me.droits?.[perm];
  if (!d?.voir) return <Refuse module={perm} />;
  // Confort d'écran seulement : le refus qui compte est celui du serveur, sur chaque requête
  // scopée par entité (travail d'un autre agent). Ici, on évite juste qu'un écran retiré du
  // menu reste atteignable par son URL. `/api-readme` est une clé technique réservée au super_admin.
  const ouvertEntite = (perm === "/api-readme" && me.role === "super_admin") || moduleOuvertSurEntite(modulesActifs, perm);
  if (!ouvertEntite) return <RefuseModuleFerme module={perm} entiteNom={nom} />;
  const lectureSeule = !d.faire && !!MODULE_PAR_CLE[perm]?.faire;
  return <>{lectureSeule && <DroitsPartiels module={perm} droits={me.droits ?? {}} />}{children}</>;
}

import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { PageIntrouvable } from "./pages/Introuvable";
import { PortailAuth, Guard, PageConnexion } from "./auth/Guard";
import { Layout } from "./components/Layout";
import { Dashboard } from "./pages/Dashboard";
import { Actes } from "./pages/Actes";
import { HonorairesMedecins } from "./pages/HonorairesMedecins";
import { Tickets } from "./pages/Tickets";
import { Employes } from "./pages/Employes";
import { SaisieMensuelle } from "./pages/SaisieMensuelle";
import { Bulletins } from "./pages/Bulletins";
import { Courrier } from "./pages/Courrier";
import { Planning } from "./pages/Planning";
import { Dipe } from "./pages/Dipe";
import { Archives } from "./pages/Archives";
import { MesBulletins } from "./pages/MesBulletins";
import { Notifications } from "./pages/Notifications";
import { MonCompte } from "./pages/MonCompte";
import { ListeSalaires } from "./pages/ListeSalaires";
import { Financier } from "./pages/Financier";
import { Documents } from "./pages/Documents";
import { Commandes } from "./pages/Commandes";
import { Interventions } from "./pages/Interventions";
import { ComptesRendus } from "./pages/ComptesRendus";
import { Caisse } from "./pages/Caisse";
import { PrimesMedecins } from "./pages/PrimesMedecins";
import { Parametres } from "./pages/Parametres";
import { Audit } from "./pages/Audit";
import { Membres } from "./pages/Membres";
import { Journal } from "./pages/Journal";
import { ApiReadme } from "./pages/ApiReadme";
import { Bareme } from "./pages/Bareme";
import { Charte } from "./pages/Charte";
import { ErrorBoundary } from "@/components/ui/error-boundary";

// Table des routes. `perm` est la clé du module (convex/rbac.ts, `MODULES`) dont le droit VOIR commande l'accès.
// Jusqu'ici le menu était filtré mais les routes ne l'étaient pas : taper une URL directement
// affichait la page (les données, elles, restaient protégées par le serveur). Chaque route est
// désormais enveloppée d'un `<Guard>`.
//
// AJOUT D'UN ÉCRAN : inscrire la route ici ET le module dans `rbac.MODULES` (libellé, Voir/Faire, niveaux
// par défaut). Une route sans module est refusée à tout le monde, Directeur Général compris.
const ROUTES: { path: string; perm: string; element: JSX.Element }[] = [
  { path: "/", perm: "/", element: <Dashboard /> },
  { path: "/actes", perm: "/actes", element: <Actes /> },
  { path: "/retenues-medecins", perm: "/retenues-medecins", element: <HonorairesMedecins /> },
  { path: "/tickets", perm: "/tickets", element: <Tickets /> },
  { path: "/employes", perm: "/employes", element: <Employes /> },
  { path: "/paie/saisie", perm: "/paie/saisie", element: <SaisieMensuelle /> },
  { path: "/paie/bulletins", perm: "/paie/bulletins", element: <Bulletins /> },
  { path: "/paie/liste", perm: "/paie/liste", element: <ListeSalaires /> },
  { path: "/paie/courrier", perm: "/paie/courrier", element: <Courrier /> },
  { path: "/paie/planning", perm: "/paie/planning", element: <Planning /> },
  { path: "/paie/dipe", perm: "/paie/dipe", element: <Dipe /> },
  { path: "/paie/archives", perm: "/paie/archives", element: <Archives /> },
  { path: "/mes-bulletins", perm: "/mes-bulletins", element: <MesBulletins /> },
  { path: "/notifications", perm: "/notifications", element: <Notifications /> },
  { path: "/financier", perm: "/financier", element: <Financier /> },
  { path: "/documents", perm: "/documents", element: <Documents /> },
  { path: "/commandes", perm: "/commandes", element: <Commandes /> },
  { path: "/interventions", perm: "/interventions", element: <Interventions /> },
  { path: "/comptes-rendus", perm: "/comptes-rendus", element: <ComptesRendus /> },
  { path: "/caisse", perm: "/caisse", element: <Caisse /> },
  { path: "/primes-medecins", perm: "/primes-medecins", element: <PrimesMedecins /> },
  { path: "/audit", perm: "/audit", element: <Audit /> },
  { path: "/membres", perm: "/membres", element: <Membres /> },
  { path: "/journal", perm: "/journal", element: <Journal /> },
  { path: "/api-readme", perm: "/api-readme", element: <ApiReadme /> },
  { path: "/bareme", perm: "/bareme", element: <Bareme /> },
  { path: "/parametres", perm: "/parametres", element: <Parametres /> },
  { path: "/mon-compte", perm: "/", element: <MonCompte /> },
];

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Reference visuelle de la charte. Hors de la coquille applicative et hors
            authentification : elle ne lit aucune donnee et doit rester consultable
            meme pendant la refonte du Layout. Voir REFONTE-UX.md. */}
        <Route path="/charte" element={<Charte />} />
        {/* Connexion explicite : en mode développement le bypass connecte d'office, cette
            route permet quand même d'ouvrir une session réelle (comptes de test par rôle). */}
        <Route path="/connexion" element={<PageConnexion />} />
        <Route path="/login" element={<Navigate to="/connexion" replace />} />
        <Route
          path="*"
          element={
            <PortailAuth>
              <Routes>
                {/* La coquille elle-même sous barrière d'erreur (incident du 08/12/2026) : une requête
                    du menu qui levait pendant le rendu démontait TOUTE l'application, juste après la
                    connexion — un flash, puis plus rien, sans message. Désormais l'erreur s'affiche. */}
                <Route element={<ErrorBoundary fallbackTitle="L'application n'a pas pu s'afficher"><Layout /></ErrorBoundary>}>
                  {ROUTES.map((r) => (
                    <Route
                      key={r.path}
                      path={r.path}
                      element={
                        <Guard perm={r.perm}>
                          {/* Une requête Convex qui lève pendant le rendu faisait disparaître l'écran
                              sans un mot : page blanche, aucune piste, et au rechargement l'onglet
                              revenait à son défaut, ce qui effaçait jusqu'au symptôme. La barrière
                              affiche le message d'erreur et laisse la coquille (menu, navigation) en
                              place. Posée ici, par route : React Router démonte l'écran précédent en
                              changeant de page, donc une erreur ne colle pas à l'écran suivant. */}
                          <ErrorBoundary>{r.element}</ErrorBoundary>
                        </Guard>
                      }
                    />
                  ))}
                  {/* « Caisse & primes médecins » a été scindé en deux écrans le 09/10/2026 :
                      les anciens liens et favoris arrivent sur la caisse. */}
                  <Route path="/statistiques" element={<Navigate to="/caisse" replace />} />
                  {/* Une adresse inconnue affichait une page vide : on le dit, et on propose l'accueil. */}
                  <Route path="*" element={<PageIntrouvable />} />
                </Route>
              </Routes>
            </PortailAuth>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

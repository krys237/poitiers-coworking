// Invitation discrète à activer les notifications système — demandée le 02/12/2026.
//
// Pourquoi ce bandeau existe, et pourquoi il ne demande rien tout seul.
//
// Le propriétaire demandait d'activer les notifications « dès la connexion ou dès
// l'installation ». Demander SANS geste de l'utilisateur n'est pas possible :
// `Notification.requestPermission()` exige un clic, strictement sur iOS, et Chrome pénalise
// durablement un site qui demande au chargement — passé un certain taux de refus, il remplace
// la demande par une icône discrète que plus personne ne voit. On perdrait l'autorisation pour
// tout le monde, y compris ceux qui auraient accepté.
//
// D'où ce compromis, qui est l'usage : une invitation visible **dans la coquille** — et non
// enfouie dans l'écran Notifications, où personne n'allait la chercher — avec un bouton qui
// déclenche la vraie demande. Celui qui a déjà activé ne la voit jamais.
//
// Elle se montre aux deux moments de forte intention : après la connexion (l'écran se charge
// avec elle), et juste après l'installation sur l'appareil (`appinstalled` sur Android et
// Windows ; sur iPhone, l'ouverture en mode autonome fait le même office).

import * as React from "react";
import { BellRing, X } from "lucide-react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  decrireAppareil,
  estIosSansPwa,
  lireEtatPermissionPush,
  obtenirJetonPush,
  type EtatPermissionPush,
} from "@/lib/push";

/** Report : « Plus tard » masque l'invitation une semaine, pas pour toujours. */
const REPORT_MS = 7 * 24 * 60 * 60 * 1000;
const CLE_REPORT = "poitiers:invitation-push-reportee";

function reportEnCours(): boolean {
  try {
    const t = Number(window.localStorage.getItem(CLE_REPORT) ?? "0");
    return Number.isFinite(t) && t > 0 && Date.now() - t < REPORT_MS;
  } catch {
    // Navigation privée, quota, stockage coupé : on préfère montrer l'invitation que la perdre.
    return false;
  }
}

function poserReport() {
  try {
    window.localStorage.setItem(CLE_REPORT, String(Date.now()));
  } catch {
    /* sans effet : l'invitation reviendra au prochain chargement, ce qui reste acceptable */
  }
}

function leverReport() {
  try {
    window.localStorage.removeItem(CLE_REPORT);
  } catch {
    /* idem */
  }
}

export function InvitationPush({ className }: { className?: string }) {
  const appareils = useQuery(api.appareils.mesAppareils);
  const enregistrerAppareil = useMutation(api.appareils.enregistrer);

  const [permission, setPermission] = React.useState<EtatPermissionPush>(() => lireEtatPermissionPush());
  const [reportee, setReportee] = React.useState<boolean>(() => reportEnCours());
  const [enCours, setEnCours] = React.useState(false);
  const iosSansPwa = estIosSansPwa();

  // L'installation sur l'appareil est le meilleur moment pour proposer : on lève le report,
  // pour que quelqu'un qui avait dit « plus tard » avant d'installer se le voie reproposer.
  React.useEffect(() => {
    const surInstallation = () => {
      leverReport();
      setReportee(false);
      setPermission(lireEtatPermissionPush());
    };
    window.addEventListener("appinstalled", surInstallation);
    return () => window.removeEventListener("appinstalled", surInstallation);
  }, []);

  async function activer() {
    setEnCours(true);
    try {
      const res = await obtenirJetonPush(true);
      setPermission(res.permission);
      if (res.ok && res.jeton) {
        await enregistrerAppareil({ jeton: res.jeton, ...decrireAppareil() });
        toast.success("Notifications activées sur cet appareil.");
        return;
      }
      // Jamais d'échec muet : c'est la leçon du 02/12, où l'écran annonçait « activées »
      // alors qu'aucun appareil n'était enregistré.
      toast.error(res.erreur ?? "Impossible d'activer les notifications sur cet appareil.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Échec de l'activation des notifications.");
    } finally {
      setEnCours(false);
    }
  }

  // Rien à proposer si le navigateur ne sait pas faire, si Firebase n'est pas configuré sur ce
  // déploiement, si l'autorisation a été refusée (il faut alors passer par les réglages du
  // navigateur, l'invitation serait inopérante), ou si le membre a déjà dit « plus tard ».
  if (permission === "non_supporte" || permission === "non_configure" || permission === "denied") return null;
  if (reportee) return null;

  // Tant que la liste des appareils n'est pas chargée, on ne montre rien : afficher puis
  // disparaître serait plus déroutant qu'attendre un instant.
  if (appareils === undefined) return null;

  // L'autorisation accordée ne prouve pas l'enregistrement. Un membre sans AUCUN appareil
  // n'est joignable par aucun push : l'invitation garde son sens, et son bouton réessaie.
  if (permission === "granted" && appareils.length > 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ocean-ceruleen/40 bg-ocean-brume/40 px-3.5 py-2 text-xs text-ocean-nuit print:hidden " +
        (className ?? "")
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <BellRing className="h-4 w-4 shrink-0 text-ocean-profond" aria-hidden="true" />
        {iosSansPwa ? (
          <span>
            Pour recevoir les notifications sur cet iPhone, installez la plateforme sur l&apos;écran
            d&apos;accueil : <strong>Partager</strong> puis <strong>Sur l&apos;écran d&apos;accueil</strong>,
            et rouvrez-la depuis son icône.
          </span>
        ) : permission === "granted" ? (
          <span>
            Cet appareil est autorisé mais <strong>n&apos;est pas encore enregistré</strong> : il ne
            recevra aucune notification tant qu&apos;il ne l&apos;est pas.
          </span>
        ) : (
          <span>
            Soyez prévenu des demandes à valider même quand la plateforme est fermée.
            <span className="text-encre-douce"> À activer une fois par appareil.</span>
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/* Sur iPhone non installé, aucun bouton : il serait inopérant, et un bouton mort
            fait chercher la panne au mauvais endroit. L'instruction suffit. */}
        {!iosSansPwa && (
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            disabled={enCours}
            onClick={() => void activer()}
          >
            {permission === "granted" ? "Enregistrer cet appareil" : "Activer les notifications"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-encre-douce"
          onClick={() => {
            poserReport();
            setReportee(true);
          }}
          aria-label="Masquer cette invitation pour une semaine"
          title="Masquer pour une semaine"
        >
          <X className="h-3.5 w-3.5" />
          <span className="ml-1 hidden sm:inline">Plus tard</span>
        </Button>
      </div>
    </div>
  );
}

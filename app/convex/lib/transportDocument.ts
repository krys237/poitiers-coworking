// Logique PURE du choix du fournisseur pour l'envoi d'un DOCUMENT par WhatsApp (bulletin en PDF).
//
// À ne pas confondre avec `lib/transport.ts`, qui porte les **notifications** du lot S3 : des
// messages de TEXTE fondés sur des modèles approuvés par Meta. Ici il s'agit d'un PDF en pièce
// jointe, avec une légende — un autre besoin, un autre contrat, d'où un fichier distinct.
//
// Pourquoi ce fichier existe (02/12/2026), et ce qu'il corrige dès aujourd'hui :
//
// 1. **`cleWa` était calculé à l'identique dans DEUX fichiers** — `paiePdf.ts` pour décider du
//    mode d'envoi, `courrier.ts` pour renseigner l'écran Paramètres. C'est la classe de défaut
//    que ce projet paie en boucle, nommée dans `PASSATION-DEPLOIEMENT.md` : « chaque fois que
//    deux endroits décrivent la même donnée, ils finissent par diverger ». Le remède appliqué au
//    lot C1 est le bon : **une seule description, exportée et importée, jamais recopiée.**
//
// 2. **L'administrateur du hub a confirmé le 02/12 que le hub porte les documents.** Le chemin
//    d'envoi des bulletins, lui, appelle UltraMsg **en direct** — `lib/transport.ts` ne couvre
//    que les notifications. Ce fichier pose donc la couture avant la bascule : le jour où l'on
//    connaît l'endpoint du hub, on ajoute un fournisseur au lieu de réécrire un appel.
//
// ⚠️ **La bascule ne doit pas se produire par accident.** Poser `NOTIFICATION_HUB_API_KEY` sur un
// déploiement suffirait à détourner les bulletins vers le hub si la précédence était « le hub dès
// qu'il est configuré ». C'est précisément ce qu'on ne veut pas : un canal d'envoi de bulletins ne
// change pas parce qu'une clé est apparue. D'où `fournisseurVoulu`, explicite, et le fait que le
// hub est déclaré **non implémenté** tant que son contrat d'envoi de document n'est pas connu.

export type CanalDocument = "ultramsg" | "hub";

/** Les clés lues sur le déploiement, passées explicitement pour rester testable. */
export interface ClesDocument {
  ultramsgInstance?: string;
  ultramsgToken?: string;
  hubCle?: string;
}

export type ModeDocument =
  | { mode: "reel"; fournisseur: CanalDocument }
  | { mode: "simulation"; raison: string };

/**
 * Les fournisseurs connus, et s'ils savent envoyer un document AUJOURD'HUI.
 *
 * `implemente: false` n'est pas un oubli : le hub est confirmé capable par son administrateur,
 * mais son endpoint, la forme de sa charge et l'éventuel modèle à en-tête `DOCUMENT` ne sont pas
 * connus. Le déclarer ici plutôt que de l'omettre rend le trou visible à l'écran et dans les
 * tests, au lieu de le laisser se découvrir à l'exécution.
 */
export const FOURNISSEURS_DOCUMENT: Record<
  CanalDocument,
  { libelle: string; implemente: boolean; clesRequises: string[] }
> = {
  ultramsg: {
    libelle: "UltraMsg",
    implemente: true,
    clesRequises: ["ULTRAMSG_INSTANCE_ID", "ULTRAMSG_TOKEN"],
  },
  hub: {
    libelle: "Hub interne",
    implemente: false,
    clesRequises: ["NOTIFICATION_HUB_API_KEY"],
  },
};

/** Un fournisseur est configuré quand TOUTES ses clés sont présentes. */
export function estConfigure(canal: CanalDocument, cles: ClesDocument): boolean {
  switch (canal) {
    case "ultramsg":
      return !!cles.ultramsgInstance && !!cles.ultramsgToken;
    case "hub":
      return !!cles.hubCle;
  }
}

/** Les fournisseurs utilisables : configurés ET implémentés. */
export function fournisseursDisponibles(cles: ClesDocument): CanalDocument[] {
  return (Object.keys(FOURNISSEURS_DOCUMENT) as CanalDocument[]).filter(
    (c) => FOURNISSEURS_DOCUMENT[c].implemente && estConfigure(c, cles),
  );
}

/**
 * Décide du mode d'envoi d'un document.
 *
 * Mêmes deux conditions que `transport.modeCanal` pour les notifications : il faut la clé **et**
 * l'interrupteur. Une clé sans interrupteur n'envoie rien, et c'est voulu — ça évite tout envoi
 * accidentel au déploiement.
 *
 * `fournisseurVoulu` n'est pas une préférence douce : s'il est donné et qu'il n'est pas
 * utilisable, on tombe en simulation **en le disant**, au lieu de se rabattre en silence sur un
 * autre canal. Détourner des bulletins de paie vers un fournisseur que personne n'a choisi serait
 * pire que de ne rien envoyer.
 */
export function modeDocument(
  cles: ClesDocument,
  interrupteurActif: boolean,
  fournisseurVoulu?: CanalDocument,
): ModeDocument {
  if (!interrupteurActif) return { mode: "simulation", raison: "interrupteur d'envoi réel fermé" };

  const dispos = fournisseursDisponibles(cles);

  if (fournisseurVoulu) {
    const f = FOURNISSEURS_DOCUMENT[fournisseurVoulu];
    if (!f.implemente) {
      return {
        mode: "simulation",
        raison: `${f.libelle} ne sait pas encore envoyer de document : contrat d'envoi non connu`,
      };
    }
    if (!estConfigure(fournisseurVoulu, cles)) {
      return {
        mode: "simulation",
        raison: `${f.libelle} demandé mais non configuré (${f.clesRequises.join(", ")})`,
      };
    }
    return { mode: "reel", fournisseur: fournisseurVoulu };
  }

  if (!dispos.length) {
    return { mode: "simulation", raison: "aucun fournisseur de document configuré" };
  }
  return { mode: "reel", fournisseur: dispos[0] };
}

/** Ce que l'écran Paramètres affiche, dérivé d'une seule source. */
export function etatDocument(cles: ClesDocument, interrupteurActif: boolean) {
  const m = modeDocument(cles, interrupteurActif);
  return {
    reel: m.mode === "reel",
    fournisseur: m.mode === "reel" ? m.fournisseur : null,
    cleConfiguree: fournisseursDisponibles(cles).length > 0,
    envoiActive: interrupteurActif,
    raison: m.mode === "simulation" ? m.raison : null,
  };
}

/**
 * Le SEUL endroit qui lit l'environnement pour ce canal.
 *
 * Tout le reste de ce fichier reçoit ses clés en argument, et reste donc testable sans
 * environnement. Ce lecteur existe pour qu'aucun appelant ne recopie la liste des variables —
 * c'était exactement le défaut corrigé le 02/12. Autorisé dans une *fonction* Convex, contrairement
 * à `auth.config.ts` où une variable absente fait échouer le déploiement.
 */
export function clesDocumentDeLEnvironnement(): ClesDocument {
  return {
    ultramsgInstance: process.env.ULTRAMSG_INSTANCE_ID,
    ultramsgToken: process.env.ULTRAMSG_TOKEN,
    hubCle: process.env.NOTIFICATION_HUB_API_KEY,
  };
}

import { query, mutation, type MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { v, ConvexError } from "convex/values";
import { requireDroit, requireEntiteSiFournie, droitsDuMembre, verifierAppartenanceEntite } from "./lib/authz";
import { atteintEntite } from "./lib/perimetre";
import { dateDouala, estDansFenetre, finFenetre, prochaineOuverture, pointsPour, pointsDuJour, heureDouala, evaluerFenetre, type Fenetre } from "./lib/fenetre";
import { lireReglages } from "./parametres";
import { NIVEAU, Role } from "./rbac";
import { notifier } from "./notifications";
import { serviceDuMembre } from "./services";
import { refusPieceJointe } from "./lib/piecesJointes";
import type { QueryCtx } from "./_generated/server";

const STATUT = v.union(v.literal("brouillon"), v.literal("en_relecture"), v.literal("valide"));
// Droit « plusieurs comptes rendus pour une même journée » (matrice des droits, rbac.MODULES).
const DROIT_PLUSIEURS = "/comptes-rendus/plusieurs-par-jour";
const heure = (iso: string) => { const h = heureDouala(new Date(iso)); return `${String(h.h).padStart(2, "0")}:${String(h.min).padStart(2, "0")}`; };

// Réglage de fenêtre complet (générale + règles par poste), tel que le lit `evaluerFenetre` — le
// point d'entrée UNIQUE de la précédence niveau ≥ 5 → dispensé (lib/fenetre.ts). Chaque appelant
// doit passer le poste DU MEMBRE CONCERNÉ, jamais celui de l'utilisateur connecté : `vueSuperviseur`
// parcourt des membres qui n'ont pas tous le même poste que le superviseur qui consulte l'écran.
async function reglageFenetreDe(ctx: Parameters<typeof lireReglages>[0]) {
  const r = await lireReglages(ctx);
  return { defaut: { ouverture: r.crHeureOuverture, fermeture: r.crHeureFermeture, samedi: r.crSamedi } as Fenetre, regles: r.crFenetresParPoste };
}
/**
 * Ce que `evaluerFenetre` doit savoir d'un membre pour lui trouver SA règle : niveau, poste, rôle,
 * identifiant, et service (porté par le membre ou, à défaut, par sa fiche employé). Ciblage par
 * membre et par service ajouté le 09/12/2026.
 */
async function membreFenetre(ctx: Parameters<typeof serviceDuMembre>[0], m: { _id: Id<"users">; role: string; poste?: string; serviceId?: Id<"services">; employeId?: Id<"employes"> }) {
  return {
    niveau: NIVEAU[m.role as Role] ?? 0, poste: m.poste, role: m.role,
    membreId: String(m._id), serviceId: (await serviceDuMembre(ctx, m)) ?? undefined,
  };
}

/** Les pièces jointes d'un compte rendu, avec leur adresse de lecture. */
async function piecesAvecUrl(ctx: QueryCtx, c: { piecesJointes?: { fichierId: Id<"_storage">; nom: string; taille: number; typeMime?: string }[] }) {
  const out = [];
  for (const p of c.piecesJointes ?? []) {
    out.push({ fichierId: p.fichierId, nom: p.nom, taille: p.taille, typeMime: p.typeMime ?? null, url: await ctx.storage.getUrl(p.fichierId) });
  }
  return out;
}

// Comptes rendus d'un membre pour une journée, dans l'ordre des dépôts : c'est cet ordre qui décide
// lequel porte le point de présence (voir lib/fenetre.pointsDuJour).
async function comptesRendusDuJour(ctx: MutationCtx, auteurId: Id<"users">, jour: string, entiteId?: Id<"entites">) {
  const l = entiteId
    ? await ctx.db
        .query("comptesRendus")
        .withIndex("by_entite_auteur_date", (q) => q.eq("entiteId", entiteId).eq("auteurId", auteurId).eq("date", jour))
        .collect()
    : await ctx.db
        .query("comptesRendus")
        .withIndex("by_auteur_date", (q) => q.eq("auteurId", auteurId).eq("date", jour))
        .collect();
  return l.sort((a, b) => a.soumisA.localeCompare(b.soumisA));
}

// INVARIANT (décision du 22/10/2026) : la somme des points d'une journée ne dépasse jamais 1 et vaut
// 1 dès qu'un dépôt est dans le créneau. Recalculé après chaque écriture plutôt que figé au dépôt :
// un second dépôt hors créneau ne fait pas perdre le point déjà acquis, et un dépôt dans le créneau
// après un retard le fait gagner.
async function recalculerPointsDuJour(ctx: MutationCtx, auteurId: Id<"users">, jour: string, entiteId?: Id<"entites">) {
  const duJour = await comptesRendusDuJour(ctx, auteurId, jour, entiteId);
  const points = pointsDuJour(duJour.map((c) => c.horsFenetre));
  for (let i = 0; i < duJour.length; i++) {
    if (duJour[i].points !== points[i]) await ctx.db.patch(duJour[i]._id, { points: points[i] });
  }
  return { pointsJour: points.reduce((t, p) => t + p, 0), nbDuJour: duJour.length };
}

function etatFenetre(f: Fenetre, now = new Date()) {
  return { maintenant: now.toISOString(), ouverte: estDansFenetre(now, f), finA: finFenetre(now, f)?.toISOString() ?? null, prochaine: prochaineOuverture(now, f).toISOString(), aujourdHui: dateDouala(now), ouverture: f.ouverture, fermeture: f.fermeture, samedi: f.samedi };
}

// Espace du membre : score, compte rendu du jour, état de la fenêtre, historique.
export const monEspace = query({
  args: { entiteId: v.optional(v.id("entites")) },
  handler: async (ctx, { entiteId }) => {
    const user = await requireDroit(ctx, "/comptes-rendus");
    await requireEntiteSiFournie(ctx, entiteId);
    // evaluerFenetre encapsule la précédence (niveau prime sur toute règle de poste) ET renvoie la
    // fenêtre DE SON POSTE — l'écran affiche désormais celle du membre connecté, pas la générale.
    const { dispense, fenetre } = evaluerFenetre(new Date(), await membreFenetre(ctx, user), await reglageFenetreDe(ctx));
    const fen = etatFenetre(fenetre);
    if (dispense) {
      fen.ouverte = true;
    }
    const droits = await droitsDuMembre(ctx, user);
    // Plusieurs comptes rendus par jour : l'ordre est (date, heure de dépôt) pour que l'historique
    // reste lisible quand une même journée en compte plusieurs.
    const miens = (
      entiteId
        ? await ctx.db
            .query("comptesRendus")
            .withIndex("by_entite_auteur_date", (q) => q.eq("entiteId", entiteId).eq("auteurId", user._id))
            .order("desc")
            .collect()
        : await ctx.db.query("comptesRendus").withIndex("by_auteur", (q) => q.eq("auteurId", user._id)).collect()
    ).sort((a, b) => b.date.localeCompare(a.date) || b.soumisA.localeCompare(a.soumisA));
    const score = miens.reduce((t, c) => t + c.points, 0);
    // Liste (et non plus document unique) : la journée peut porter plusieurs dépôts, rendus dans
    // l'ordre chronologique — l'écran les affiche comme « Dépôt 1, Dépôt 2… ».
    const duJour = miens.filter((c) => c.date === fen.aujourdHui).sort((a, b) => a.soumisA.localeCompare(b.soumisA));
    return {
      fenetre: fen, score, dispenseFenetre: dispense, superviseur: droits["/comptes-rendus"].faire,
      plusieursParJour: droits[DROIT_PLUSIEURS]?.faire ?? false,
      aujourdHui: await Promise.all(duJour.map(async (c) => ({ ...c, heure: heure(c.soumisA), horsFenetre: dispense ? false : c.horsFenetre, commentaires: c.commentaires ?? [], piecesJointes: await piecesAvecUrl(ctx, c) }))),
      pointsDuJour: duJour.reduce((t, c) => t + c.points, 0),
      historique: await Promise.all(miens.slice(0, 30).map(async (c) => ({ _id: c._id, date: c.date, heure: heure(c.soumisA), horsFenetre: dispense ? false : c.horsFenetre, points: c.points, statut: c.statut, contenu: c.contenu, commentaires: c.commentaires ?? [], piecesJointes: await piecesAvecUrl(ctx, c) }))),
    };
  },
});

// Dépôt d'un compte rendu pour un jour. Hors fenêtre : accepté mais marqué, 0 point.
// Décision du 19/10/2026 : les postes de niveau >= 5 (DAF, DG, Super Admin) déposent librement sans restriction de créneau.
// Décision du 22/10/2026 : avec le droit « plusieurs par jour », le dépôt S'AJOUTE à la journée ;
// sans ce droit, il REMPLACE le compte rendu du jour (comportement d'origine). Dans les deux cas,
// les points de la journée sont recalculés : une journée ne vaut jamais plus d'un point.
// La correction du texte d'un compte rendu déjà déposé passe par `modifier` (ni heure ni point touchés).
export const soumettre = mutation({
  args: { entiteId: v.optional(v.id("entites")), date: v.optional(v.string()), contenu: v.string() },
  handler: async (ctx, { entiteId, date, contenu }) => {
    const user = await requireDroit(ctx, "/comptes-rendus");
    await requireEntiteSiFournie(ctx, entiteId);
    const entiteEffective = entiteId ?? user.entitePrincipaleId;
    const plusieurs = (await droitsDuMembre(ctx, user))[DROIT_PLUSIEURS]?.faire ?? false;
    const now = new Date();
    const jour = date ?? dateDouala(now);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) throw new ConvexError("Date au format AAAA-MM-JJ.");
    if (jour > dateDouala(now)) throw new ConvexError("Impossible de soumettre un compte rendu pour une date future.");
    if (!contenu.trim()) throw new ConvexError("Le contenu est vide.");

    const duJour = await comptesRendusDuJour(ctx, user._id, jour, entiteEffective);
    // Sans le droit, on remplace le dernier compte rendu de la journée. (Il peut en exister plusieurs
    // si le droit a été retiré depuis : on remplace alors le plus récent plutôt que d'échouer.)
    const existant = plusieurs ? null : duJour[duJour.length - 1] ?? null;
    if (existant?.statut === "valide") throw new ConvexError("Ce compte rendu a été validé : il n'est plus modifiable.");

    // evaluerFenetre tranche dispense + fenêtre (celle DU POSTE de l'auteur) en un seul appel.
    const { dispense, horsFenetre: horsCreneauMaintenant } = evaluerFenetre(now, await membreFenetre(ctx, user), await reglageFenetreDe(ctx));
    // Dans la fenêtre si dispensé OU si (jour soumis est aujourd'hui ET heure dans le créneau) : un
    // rattrapage sur une date passée reste hors créneau même si l'instant présent y est.
    const horsFenetre = dispense ? false : !(jour === dateDouala(now) && !horsCreneauMaintenant);
    const doc = { contenu: contenu.trim(), soumisA: now.toISOString(), horsFenetre, points: pointsPour(horsFenetre), statut: "en_relecture" as const };
    let id: Id<"comptesRendus">;
    if (existant) { await ctx.db.patch(existant._id, doc); id = existant._id; }
    else id = await ctx.db.insert("comptesRendus", { entiteId: entiteEffective, auteurId: user._id, date: jour, ...doc });

    // L'invariant de la journée l'emporte sur le point calculé à l'instant du dépôt.
    const { pointsJour, nbDuJour } = await recalculerPointsDuJour(ctx, user._id, jour, entiteEffective);
    const points = (await ctx.db.get(id))?.points ?? 0;
    return { id, date: jour, horsFenetre, points, pointsJour, nbDuJour, ajout: !existant, heure: heure(doc.soumisA), dispenseFenetre: dispense };
  },
});

// Correction du texte d'un compte rendu déjà déposé, par son auteur (décision du 22/10/2026).
// Volontairement, la correction ne retouche NI `horsFenetre`, NI `points`, NI `soumisA` : réparer une
// faute de frappe ne doit pas coûter au collaborateur le point de présence acquis, ni réécrire l'heure
// de dépôt que lit la supervision. Un compte rendu validé reste figé.
export const modifier = mutation({
  args: { compteRenduId: v.id("comptesRendus"), contenu: v.string() },
  handler: async (ctx, { compteRenduId, contenu }) => {
    const user = await requireDroit(ctx, "/comptes-rendus");
    const c = await ctx.db.get(compteRenduId);
    if (!c) throw new ConvexError("Compte rendu introuvable.");
    if (String(c.auteurId) !== String(user._id)) throw new ConvexError("Vous ne pouvez corriger que vos propres comptes rendus.");
    if (c.statut === "valide") throw new ConvexError("Ce compte rendu a été validé : il n'est plus modifiable.");
    if (!contenu.trim()) throw new ConvexError("Le contenu est vide.");
    // Un compte rendu renvoyé en brouillon par le superviseur retourne dans sa file de relecture
    // dès qu'il est corrigé — sinon la correction resterait invisible pour lui.
    const statut = c.statut === "brouillon" ? ("en_relecture" as const) : c.statut;
    await ctx.db.patch(compteRenduId, { contenu: contenu.trim(), statut });
    return { id: compteRenduId, date: c.date, heure: heure(c.soumisA), points: c.points };
  },
});

// Vue superviseur (niveau 2+) : taux de soumission, statut par membre actif, contenus du jour.
export const vueSuperviseur = query({
  args: { entiteId: v.optional(v.id("entites")), date: v.optional(v.string()) },
  handler: async (ctx, { entiteId, date }) => {
    await requireDroit(ctx, "/comptes-rendus", "faire");
    await requireEntiteSiFournie(ctx, entiteId);
    const jour = date ?? dateDouala();
    const now = new Date();
    const reglage = await reglageFenetreDe(ctx);
    const allActifs = (await ctx.db.query("users").collect()).filter((u) => u.isActive);
    let membres = allActifs;
    if (entiteId) {
      const [entites, acces] = await Promise.all([
        ctx.db.query("entites").collect(),
        ctx.db.query("accesEntites").withIndex("by_entite", (q) => q.eq("entiteId", entiteId)).collect(),
      ]);
      const entitesBrutes = entites.map((e) => ({ entiteId: String(e._id), nom: e.nom, actif: e.actif, ordre: e.ordre }));
      const accesParMembre = new Map<string, typeof acces>();
      for (const a of acces) {
        const k = String(a.membreId);
        accesParMembre.set(k, [...(accesParMembre.get(k) ?? []), a]);
      }
      membres = allActifs.filter((u) =>
        atteintEntite(
          { role: u.role as Role, entitePrincipaleId: u.entitePrincipaleId ? String(u.entitePrincipaleId) : undefined },
          (accesParMembre.get(String(u._id)) ?? []).map((a) => ({
            entiteId: String(a.entiteId), role: a.role, droitsPerso: a.droitsPerso, actif: a.actif,
          })),
          entitesBrutes,
          String(entiteId),
        ),
      );
    }
    // Une seule lecture des comptes rendus de l'entité pour calculer tous les scores + le jour,
    // au lieu d'une requête `by_auteur` par membre actif (~82 lectures répétées à chaque rendu).
    const tousLesCr = entiteId
      ? await ctx.db.query("comptesRendus").withIndex("by_entite_date", (q) => q.eq("entiteId", entiteId)).collect()
      : await ctx.db.query("comptesRendus").collect();
    const scoreParAuteur = new Map<string, number>();
    for (const crItem of tousLesCr) {
      const k = String(crItem.auteurId);
      scoreParAuteur.set(k, (scoreParAuteur.get(k) ?? 0) + crItem.points);
    }
    // Décision du 22/10/2026 : un membre peut avoir plusieurs comptes rendus pour la journée. On les
    // regroupe par auteur dans l'ordre des dépôts ; aucun nombre attendu n'est suivi — `soumis` reste
    // « a déposé au moins un compte rendu ».
    const duJour = tousLesCr
      .filter((c) => c.date === jour)
      .sort((a, b) => a.soumisA.localeCompare(b.soumisA));
    const parAuteur = new Map<string, typeof duJour>();
    for (const c of duJour) parAuteur.set(String(c.auteurId), [...(parAuteur.get(String(c.auteurId)) ?? []), c]);
    const lignes = [];
    const dispenses = new Map<string, boolean>();
    for (const m of membres) {
      const siens = parAuteur.get(String(m._id)) ?? [];
      // La ligne porte le DERNIER dépôt (heure, statut, actions) ; le panneau déplié montre les autres.
      const c = siens[siens.length - 1] ?? null;
      // Chaque membre a SON poste : on évalue sa dispense avec SES réglages, jamais ceux du membre
      // qui consulte cette vue — sinon un surlignage réutilisant le poste du superviseur fausserait
      // tous les scores de l'équipe.
      const { dispense } = evaluerFenetre(now, await membreFenetre(ctx, m), reglage);
      dispenses.set(String(m._id), dispense);
      lignes.push({
        membreId: m._id, nom: m.nom ?? m.email, email: m.email, role: m.role,
        score: scoreParAuteur.get(String(m._id)) ?? 0,
        soumis: siens.length > 0, nbDepots: siens.length, heure: c ? heure(c.soumisA) : null,
        // Journée « hors créneau » seulement si AUCUN de ses dépôts n'est tombé dans le créneau :
        // c'est la même règle que le point de présence.
        horsFenetre: dispense ? false : (siens.length ? siens.every((x) => x.horsFenetre) : null),
        dispenseFenetre: dispense,
        points: siens.reduce((t, x) => t + x.points, 0), statut: c?.statut ?? null, id: c?._id ?? null,
        nbCommentaires: siens.reduce((t, x) => t + (x.commentaires ?? []).length, 0),
      });
    }
    const soumis = lignes.filter((l) => l.soumis).length;
    return {
      // Fenêtre générale affichée en bandeau : une information d'ensemble, pas une décision pour
      // un membre précis — chaque ligne et chaque contenu ci-dessous porte SA PROPRE dispense.
      date: jour, fenetre: etatFenetre(reglage.defaut), membres: membres.length, soumis, taux: membres.length ? Math.round((soumis / membres.length) * 100) : 0,
      lignes: lignes.sort((a, b) => Number(b.soumis) - Number(a.soumis) || a.nom.localeCompare(b.nom)),
      contenus: await Promise.all(duJour.map(async (c) => {
        const m = membres.find((mem) => mem._id === c.auteurId);
        // La dispense de l'auteur, calculée une fois par membre dans la boucle des lignes.
        const dispense = dispenses.get(String(c.auteurId)) ?? false;
        return {
          _id: c._id,
          auteur: m?.nom ?? "?",
          auteurId: c.auteurId,
          heure: heure(c.soumisA),
          horsFenetre: dispense ? false : c.horsFenetre,
          dispenseFenetre: dispense,
          statut: c.statut,
          contenu: c.contenu,
          commentaires: c.commentaires ?? [],
          piecesJointes: await piecesAvecUrl(ctx, c),
        };
      })),
    };
  },
});

// Statut éditorial (niveau 2+) : en_relecture → valide (ou retour brouillon / relecture), avec commentaire optionnel.
export const changerStatut = mutation({
  args: {
    compteRenduId: v.id("comptesRendus"),
    statut: STATUT,
    commentaire: v.optional(v.string()),
  },
  handler: async (ctx, { compteRenduId, statut, commentaire }) => {
    const user = await requireDroit(ctx, "/comptes-rendus", "faire");
    const c = await ctx.db.get(compteRenduId);
    if (!c) throw new ConvexError("Compte rendu introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);
    const auteur = user.nom ?? user.email;
    let commentaires = c.commentaires ?? [];
    if (commentaire?.trim()) {
      commentaires = [
        ...commentaires,
        {
          auteur,
          auteurId: user._id,
          texte: commentaire.trim(),
          date: new Date().toISOString(),
        },
      ];
    }
    await ctx.db.patch(compteRenduId, {
      statut,
      valideParId: statut === "valide" ? user._id : undefined,
      commentaires: commentaires.length ? commentaires : undefined,
    });
    if (statut === "valide") {
      await notifier(ctx, {
        entiteId: c.entiteId,
        type: "cr_valide",
        acteurId: user._id,
        acteurNom: auteur,
        proprietaireId: c.auteurId,
        objet: { table: "comptesRendus", id: compteRenduId },
        lien: "/comptes-rendus",
        rendu: { acteurNom: auteur },
      });
    }
  },
});

// Ajouter une remarque ou instruction pour le collaborateur (ou réponse du collaborateur).
export const ajouterCommentaire = mutation({
  args: {
    compteRenduId: v.id("comptesRendus"),
    texte: v.string(),
  },
  handler: async (ctx, { compteRenduId, texte }) => {
    const user = await requireDroit(ctx, "/comptes-rendus", "faire");
    if (!texte.trim()) throw new ConvexError("Commentaire vide.");
    const c = await ctx.db.get(compteRenduId);
    if (!c) throw new ConvexError("Compte rendu introuvable.");
    await verifierAppartenanceEntite(ctx, c.entiteId);

    const auteur = user.nom ?? user.email;
    const nouveau = {
      auteur,
      auteurId: user._id,
      texte: texte.trim(),
      date: new Date().toISOString(),
    };
    const existants = c.commentaires ?? [];
    await ctx.db.patch(compteRenduId, {
      commentaires: [...existants, nouveau],
    });
    await notifier(ctx, {
      entiteId: c.entiteId,
      type: "cr_remarque",
      acteurId: user._id,
      acteurNom: auteur,
      proprietaireId: c.auteurId,
      objet: { table: "comptesRendus", id: compteRenduId },
      lien: "/comptes-rendus",
      rendu: { acteurNom: auteur, extrait: texte.trim().slice(0, 120) },
    });
    return nouveau;
  },
});

// --- Pièces jointes (09/12/2026) ----------------------------------------------------------------
// Mêmes règles que le texte : l'AUTEUR seul ajoute ou retire, jusqu'à la validation. Le fichier est
// d'abord envoyé au stockage (adresse ci-dessous), puis rattaché ; les règles de lib/piecesJointes
// s'appliquent à la taille et au type RÉELLEMENT stockés, et un fichier refusé est supprimé.

export const genererUploadUrlPiece = mutation({
  args: {},
  handler: async (ctx) => {
    await requireDroit(ctx, "/comptes-rendus");
    return await ctx.storage.generateUploadUrl();
  },
});

async function compteRenduModifiable(ctx: MutationCtx, compteRenduId: Id<"comptesRendus">) {
  const user = await requireDroit(ctx, "/comptes-rendus");
  const c = await ctx.db.get(compteRenduId);
  if (!c) throw new ConvexError("Compte rendu introuvable.");
  await verifierAppartenanceEntite(ctx, c.entiteId);
  if (String(c.auteurId) !== String(user._id)) throw new ConvexError("Seul l'auteur du compte rendu peut en gérer les pièces jointes.");
  if (c.statut === "valide") throw new ConvexError("Ce compte rendu a été validé : ses pièces jointes ne sont plus modifiables.");
  return c;
}

export const ajouterPieceJointe = mutation({
  args: { compteRenduId: v.id("comptesRendus"), fichierId: v.id("_storage"), nom: v.string() },
  handler: async (ctx, { compteRenduId, fichierId, nom }) => {
    let c;
    try {
      c = await compteRenduModifiable(ctx, compteRenduId);
    } catch (e) {
      await ctx.storage.delete(fichierId);
      throw e;
    }
    // La taille et le type viennent du STOCKAGE, pas de l'écran.
    const meta = await ctx.db.system.get(fichierId);
    if (!meta) throw new ConvexError("Fichier introuvable dans le stockage.");
    const refus = refusPieceJointe({ nom, taille: meta.size }, (c.piecesJointes ?? []).length);
    if (refus) {
      await ctx.storage.delete(fichierId);
      throw new ConvexError(refus);
    }
    const piece = { fichierId, nom: nom.trim(), taille: meta.size, typeMime: meta.contentType ?? undefined, ajouteLe: new Date().toISOString() };
    await ctx.db.patch(compteRenduId, { piecesJointes: [...(c.piecesJointes ?? []), piece] });
    return { nom: piece.nom, taille: piece.taille };
  },
});

export const retirerPieceJointe = mutation({
  args: { compteRenduId: v.id("comptesRendus"), fichierId: v.id("_storage") },
  handler: async (ctx, { compteRenduId, fichierId }) => {
    const c = await compteRenduModifiable(ctx, compteRenduId);
    const reste = (c.piecesJointes ?? []).filter((p) => p.fichierId !== fichierId);
    if (reste.length === (c.piecesJointes ?? []).length) throw new ConvexError("Cette pièce n'est pas jointe à ce compte rendu.");
    await ctx.db.patch(compteRenduId, { piecesJointes: reste });
    await ctx.storage.delete(fichierId);
  },
});

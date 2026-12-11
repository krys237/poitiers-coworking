/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as actes from "../actes.js";
import type * as actesPdf from "../actesPdf.js";
import type * as appareils from "../appareils.js";
import type * as archives from "../archives.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as authResendOtp from "../authResendOtp.js";
import type * as bareme from "../bareme.js";
import type * as caisse from "../caisse.js";
import type * as commandes from "../commandes.js";
import type * as compte from "../compte.js";
import type * as comptesRendus from "../comptesRendus.js";
import type * as courrier from "../courrier.js";
import type * as crons from "../crons.js";
import type * as dipe from "../dipe.js";
import type * as documents from "../documents.js";
import type * as documentsIa from "../documentsIa.js";
import type * as employes from "../employes.js";
import type * as entites from "../entites.js";
import type * as envois from "../envois.js";
import type * as financier from "../financier.js";
import type * as fonctions from "../fonctions.js";
import type * as fournisseurs from "../fournisseurs.js";
import type * as honorairesMedecins from "../honorairesMedecins.js";
import type * as honorairesPdf from "../honorairesPdf.js";
import type * as http from "../http.js";
import type * as interventions from "../interventions.js";
import type * as journal from "../journal.js";
import type * as joursFeries from "../joursFeries.js";
import type * as lib_absences from "../lib/absences.js";
import type * as lib_absencesLegales from "../lib/absencesLegales.js";
import type * as lib_actes from "../lib/actes.js";
import type * as lib_allocationConge from "../lib/allocationConge.js";
import type * as lib_anciennete from "../lib/anciennete.js";
import type * as lib_apiSecurite from "../lib/apiSecurite.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_authz from "../lib/authz.js";
import type * as lib_calculBulletins from "../lib/calculBulletins.js";
import type * as lib_cloture from "../lib/cloture.js";
import type * as lib_commandes from "../lib/commandes.js";
import type * as lib_congesOuvrables from "../lib/congesOuvrables.js";
import type * as lib_courrier from "../lib/courrier.js";
import type * as lib_dipe from "../lib/dipe.js";
import type * as lib_echeancesContrat from "../lib/echeancesContrat.js";
import type * as lib_fenetre from "../lib/fenetre.js";
import type * as lib_honorairesMedecins from "../lib/honorairesMedecins.js";
import type * as lib_immatriculation from "../lib/immatriculation.js";
import type * as lib_journal from "../lib/journal.js";
import type * as lib_journalFamilles from "../lib/journalFamilles.js";
import type * as lib_joursFeriesCameroun from "../lib/joursFeriesCameroun.js";
import type * as lib_matricule from "../lib/matricule.js";
import type * as lib_modulesEntite from "../lib/modulesEntite.js";
import type * as lib_motDePasse from "../lib/motDePasse.js";
import type * as lib_notifications from "../lib/notifications.js";
import type * as lib_paie from "../lib/paie.js";
import type * as lib_perimetre from "../lib/perimetre.js";
import type * as lib_periode from "../lib/periode.js";
import type * as lib_piecesJointes from "../lib/piecesJointes.js";
import type * as lib_planningAnnuel from "../lib/planningAnnuel.js";
import type * as lib_pushFirebase from "../lib/pushFirebase.js";
import type * as lib_rappels from "../lib/rappels.js";
import type * as lib_recalculFeries from "../lib/recalculFeries.js";
import type * as lib_reglages from "../lib/reglages.js";
import type * as lib_reportPrimes from "../lib/reportPrimes.js";
import type * as lib_retenueMedecins from "../lib/retenueMedecins.js";
import type * as lib_rubriques from "../lib/rubriques.js";
import type * as lib_scopeEntite from "../lib/scopeEntite.js";
import type * as lib_servicesNotifs from "../lib/servicesNotifs.js";
import type * as lib_societes from "../lib/societes.js";
import type * as lib_stats from "../lib/stats.js";
import type * as lib_telephone from "../lib/telephone.js";
import type * as lib_tenant from "../lib/tenant.js";
import type * as lib_tickets from "../lib/tickets.js";
import type * as lib_transport from "../lib/transport.js";
import type * as lib_transportDocument from "../lib/transportDocument.js";
import type * as lib_tresorerie from "../lib/tresorerie.js";
import type * as lib_verrouSaisie from "../lib/verrouSaisie.js";
import type * as lib_vueRH from "../lib/vueRH.js";
import type * as mesBulletins from "../mesBulletins.js";
import type * as notifications from "../notifications.js";
import type * as paiePdf from "../paiePdf.js";
import type * as parametres from "../parametres.js";
import type * as payroll from "../payroll.js";
import type * as penseBetes from "../penseBetes.js";
import type * as planning from "../planning.js";
import type * as primes from "../primes.js";
import type * as primesMedecins from "../primesMedecins.js";
import type * as pushFirebase from "../pushFirebase.js";
import type * as rappels from "../rappels.js";
import type * as rbac from "../rbac.js";
import type * as retenueMedecins from "../retenueMedecins.js";
import type * as rubriques from "../rubriques.js";
import type * as seed from "../seed.js";
import type * as seedPhase3 from "../seedPhase3.js";
import type * as seedPhase4 from "../seedPhase4.js";
import type * as services from "../services.js";
import type * as tickets from "../tickets.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  actes: typeof actes;
  actesPdf: typeof actesPdf;
  appareils: typeof appareils;
  archives: typeof archives;
  audit: typeof audit;
  auth: typeof auth;
  authResendOtp: typeof authResendOtp;
  bareme: typeof bareme;
  caisse: typeof caisse;
  commandes: typeof commandes;
  compte: typeof compte;
  comptesRendus: typeof comptesRendus;
  courrier: typeof courrier;
  crons: typeof crons;
  dipe: typeof dipe;
  documents: typeof documents;
  documentsIa: typeof documentsIa;
  employes: typeof employes;
  entites: typeof entites;
  envois: typeof envois;
  financier: typeof financier;
  fonctions: typeof fonctions;
  fournisseurs: typeof fournisseurs;
  honorairesMedecins: typeof honorairesMedecins;
  honorairesPdf: typeof honorairesPdf;
  http: typeof http;
  interventions: typeof interventions;
  journal: typeof journal;
  joursFeries: typeof joursFeries;
  "lib/absences": typeof lib_absences;
  "lib/absencesLegales": typeof lib_absencesLegales;
  "lib/actes": typeof lib_actes;
  "lib/allocationConge": typeof lib_allocationConge;
  "lib/anciennete": typeof lib_anciennete;
  "lib/apiSecurite": typeof lib_apiSecurite;
  "lib/audit": typeof lib_audit;
  "lib/authz": typeof lib_authz;
  "lib/calculBulletins": typeof lib_calculBulletins;
  "lib/cloture": typeof lib_cloture;
  "lib/commandes": typeof lib_commandes;
  "lib/congesOuvrables": typeof lib_congesOuvrables;
  "lib/courrier": typeof lib_courrier;
  "lib/dipe": typeof lib_dipe;
  "lib/echeancesContrat": typeof lib_echeancesContrat;
  "lib/fenetre": typeof lib_fenetre;
  "lib/honorairesMedecins": typeof lib_honorairesMedecins;
  "lib/immatriculation": typeof lib_immatriculation;
  "lib/journal": typeof lib_journal;
  "lib/journalFamilles": typeof lib_journalFamilles;
  "lib/joursFeriesCameroun": typeof lib_joursFeriesCameroun;
  "lib/matricule": typeof lib_matricule;
  "lib/modulesEntite": typeof lib_modulesEntite;
  "lib/motDePasse": typeof lib_motDePasse;
  "lib/notifications": typeof lib_notifications;
  "lib/paie": typeof lib_paie;
  "lib/perimetre": typeof lib_perimetre;
  "lib/periode": typeof lib_periode;
  "lib/piecesJointes": typeof lib_piecesJointes;
  "lib/planningAnnuel": typeof lib_planningAnnuel;
  "lib/pushFirebase": typeof lib_pushFirebase;
  "lib/rappels": typeof lib_rappels;
  "lib/recalculFeries": typeof lib_recalculFeries;
  "lib/reglages": typeof lib_reglages;
  "lib/reportPrimes": typeof lib_reportPrimes;
  "lib/retenueMedecins": typeof lib_retenueMedecins;
  "lib/rubriques": typeof lib_rubriques;
  "lib/scopeEntite": typeof lib_scopeEntite;
  "lib/servicesNotifs": typeof lib_servicesNotifs;
  "lib/societes": typeof lib_societes;
  "lib/stats": typeof lib_stats;
  "lib/telephone": typeof lib_telephone;
  "lib/tenant": typeof lib_tenant;
  "lib/tickets": typeof lib_tickets;
  "lib/transport": typeof lib_transport;
  "lib/transportDocument": typeof lib_transportDocument;
  "lib/tresorerie": typeof lib_tresorerie;
  "lib/verrouSaisie": typeof lib_verrouSaisie;
  "lib/vueRH": typeof lib_vueRH;
  mesBulletins: typeof mesBulletins;
  notifications: typeof notifications;
  paiePdf: typeof paiePdf;
  parametres: typeof parametres;
  payroll: typeof payroll;
  penseBetes: typeof penseBetes;
  planning: typeof planning;
  primes: typeof primes;
  primesMedecins: typeof primesMedecins;
  pushFirebase: typeof pushFirebase;
  rappels: typeof rappels;
  rbac: typeof rbac;
  retenueMedecins: typeof retenueMedecins;
  rubriques: typeof rubriques;
  seed: typeof seed;
  seedPhase3: typeof seedPhase3;
  seedPhase4: typeof seedPhase4;
  services: typeof services;
  tickets: typeof tickets;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};

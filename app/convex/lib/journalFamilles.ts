// Vocabulaire PUR du journal d'activité (sans import serveur) : importable par les pages.
// Les actions elles-mêmes sont déclarées dans ./journal.ts ; ici, leur regroupement en familles.
export const ACTIONS_LIBELLES = [
  ["connexion", "Connexion"],
  ["connexion_attente", "Connexion (compte en attente)"],
  ["membre_creation", "Création de membre"],
  ["membre_rattachement", "Rattachement d'un compte"],
  ["membre_autorisation", "Autorisation d'un compte en attente"],
  ["membre_role", "Changement de rôle"],
  ["membre_activation", "Activation / désactivation"],
  ["membre_modification", "Modification de membre"],
  ["membre_droits", "Droits particuliers d'un membre"],
  ["membre_mot_de_passe", "Mot de passe réinitialisé par la Direction"],
  ["mot_de_passe_modifie", "Mot de passe changé par le membre"],
  ["droits_roles", "Droits des rôles"],
  ["cloture_paie", "Clôture de paie"],
  // Correction de données de paie faite au CLI admin : une prime versée deux fois, un montant
  // rattaché au mauvais déclarant. Ces gestes touchent de l'argent et doivent laisser une trace.
  ["paie_correction", "Correction de paie"],
  ["cloture_financier", "Clôture financière"],
  ["api_financial", "Appel API financière"],
  ["bareme_controle", "Contrôle du barème"],
  ["bareme_version", "Nouvelle version du barème"],
  ["audit_rapport", "Rapport d'audit"],
  ["verrous_purge", "Purge des verrous"],
  ["parametres_modification", "Modification des paramètres"],
  ["caisse_modification_tardive", "Caisse / prime médecin modifiée après le délai"],
  ["feries_modification", "Jours fériés modifiés"],
  // Retenue à la source sur les honoraires des médecins (lot R6). Une déclaration fiscale
  // mérite sa trace : qui a déclaré quoi, quand, et pour quel montant.
  ["retenue_medecin_creation", "Retenue médecin déclarée"],
  ["retenue_medecin_modification", "Retenue médecin modifiée"],
  ["retenue_medecin_suppression", "Retenue médecin retirée"],
  // Honoraires des médecins (11/12/2026) : la fiche porte le taux, la clôture fige la déclaration.
  ["honoraires_fiche", "Fiche médecin modifiée"],
  ["honoraires_saisie", "Honoraires médecin saisis"],
  ["honoraires_cloture", "Honoraires du mois clôturés"],
  ["honoraires_reouverture", "Honoraires du mois rouverts"],
  ["honoraires_envoi", "Coupon d'honoraires envoyé"],
  // Tickets (N5). Journalisés comme le reste : un besoin refusé doit laisser une trace de qui a
  // refusé et pourquoi.
  ["ticket_ouverture", "Ticket ouvert"],
  ["ticket_arbitrage", "Ticket arbitré"],
  ["ticket_traitement", "Ticket traité"],
] as const;
export type ActionJournal = typeof ACTIONS_LIBELLES[number][0];

// Familles d'actions, pour filtrer et colorer le journal à l'écran.
export const FAMILLES = [
  ["acces", "Accès & membres"],
  ["paie", "Paie"],
  ["finances", "Finances"],
  ["api", "API"],
  ["bareme", "Barème"],
  ["audit", "Audit"],
] as const;
export type FamilleJournal = typeof FAMILLES[number][0];
export const FAMILLE_ACTION: Record<ActionJournal, FamilleJournal> = {
  connexion: "acces", connexion_attente: "acces", membre_creation: "acces", membre_rattachement: "acces",
  membre_autorisation: "acces", membre_role: "acces", membre_activation: "acces", membre_modification: "acces",
  membre_droits: "acces", droits_roles: "acces", membre_mot_de_passe: "acces", mot_de_passe_modifie: "acces",
  cloture_paie: "paie", paie_correction: "paie", cloture_financier: "finances", verrous_purge: "finances", api_financial: "api",
  bareme_controle: "bareme", bareme_version: "bareme", audit_rapport: "audit", parametres_modification: "acces",
  caisse_modification_tardive: "finances", feries_modification: "paie",
  retenue_medecin_creation: "paie", retenue_medecin_modification: "paie",
  retenue_medecin_suppression: "paie",
  honoraires_fiche: "paie", honoraires_saisie: "paie", honoraires_cloture: "paie", honoraires_reouverture: "paie", honoraires_envoi: "paie",
  ticket_ouverture: "acces", ticket_arbitrage: "acces", ticket_traitement: "acces",
};

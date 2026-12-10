export type SourceIdentiteEntite = {
  code?: string;
  nom?: string;
  raisonSociale?: string;
  adresse?: string;
  telephone?: string;
  niu?: string;
  numeroCnps?: string;
  registreCommerce?: string;
  dirigeant?: string;
  logoUrl?: string | null;
};

export type SourceParametresGlobaux = {
  nom?: string;
  adresse?: string;
  telephone?: string;
  niu?: string;
  numeroCnps?: string;
  registreCommerce?: string;
  dirigeant?: string;
  couleurEntete?: string;
  filigrane?: string;
  responsableRH?: string;
};

export type IdentiteAffichageEntite = {
  nom: string;
  nomCourt: string;
  adresse?: string;
  telephone?: string;
  niu?: string;
  numeroCnps?: string;
  registreCommerce?: string;
  dirigeant?: string;
  couleurEntete?: string;
  filigrane?: string;
  responsableRH?: string;
  logoUrl?: string | null;
  estPoitiers: boolean;
};

/**
 * Fusionne l'identité juridique d'une entité active avec les réglages visuels globaux.
 * Règle stricte : les champs légaux de `parametresEntreprise` (qui historiquement portent
 * Poitiers) ne fuient JAMAIS sur une autre société (eDrTim, Lilas, etc.).
 */
export function identiteAffichageEntite(
  entite: SourceIdentiteEntite | null | undefined,
  parametres: SourceParametresGlobaux | null | undefined,
): IdentiteAffichageEntite {
  const estPoitiers = !entite || !entite.code || entite.code.trim().toLowerCase() === "poitiers";
  const nomCourt = entite?.nom || (estPoitiers ? parametres?.nom : undefined) || "";
  const nom = entite?.raisonSociale || entite?.nom || (estPoitiers ? parametres?.nom : undefined) || "";

  return {
    nom,
    nomCourt,
    adresse: entite?.adresse ?? (estPoitiers ? parametres?.adresse : undefined),
    telephone: entite?.telephone ?? (estPoitiers ? parametres?.telephone : undefined),
    niu: entite?.niu ?? (estPoitiers ? parametres?.niu : undefined),
    numeroCnps: entite?.numeroCnps ?? (estPoitiers ? parametres?.numeroCnps : undefined),
    registreCommerce: entite?.registreCommerce ?? (estPoitiers ? parametres?.registreCommerce : undefined),
    dirigeant: entite?.dirigeant ?? (estPoitiers ? parametres?.dirigeant : undefined),
    couleurEntete: parametres?.couleurEntete,
    filigrane: parametres?.filigrane,
    responsableRH: parametres?.responsableRH,
    logoUrl: entite?.logoUrl ?? null,
    estPoitiers,
  };
}

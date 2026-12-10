// Tests automatisés d'isolation multi-société (Option A, lot 2D).
// Vérifie :
//   1. Non-fuite de l'identité juridique de Poitiers vers les autres sociétés ;
//   2. Isolation du périmètre, des droits par société et des modules actifs ;
//   3. Cohérence exacte des 30 tables scopées entre `lib/tenant.ts` et `entites.ts` ;
//   4. Extraction propre des erreurs métier (`ConvexError`) côté frontend.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { identiteAffichageEntite } from "../src/lib/identiteEntite.ts";
import { messageErreur } from "../src/lib/format.ts";
import {
  atteintEntite,
  droitsDansEntite as droitsDansEntitePerimetre,
  type AccesEntite,
  type EntiteBrute,
  type MembrePerimetre,
} from "../convex/lib/perimetre.ts";
import { droitsDansEntite as droitsDansEntiteModules, moduleOuvertSurEntite } from "../convex/lib/modulesEntite.ts";

const ENTITES: EntiteBrute[] = [
  { entiteId: "ent_poitiers", nom: "POLYCLINIQUE DE POITIERS", actif: true, ordre: 1 },
  { entiteId: "ent_edrtim", nom: "EDR-TIM", actif: true, ordre: 2 },
];

const PARAMETRES_POITIERS = {
  nom: "POLYCLINIQUE DE POITIERS",
  adresse: "BP 1254 Yaoundé",
  telephone: "+237 222 00 00 00",
  niu: "M0123456789A",
  numeroCnps: "012-3456789-A",
  registreCommerce: "RC/YAO/2020/B/001",
  dirigeant: "Dr. M. Directeur",
  couleurEntete: "#0f3460",
  filigrane: "DOCUMENT CONFIDENTIEL",
  responsableRH: "Mme. RH",
};

describe("Isolation identité juridique — identiteAffichageEntite", () => {
  it("Poitiers hérite des champs légaux de parametresEntreprise s'ils manquent sur l'entité", () => {
    const id = identiteAffichageEntite({ code: "poitiers", nom: "POLYCLINIQUE DE POITIERS" }, PARAMETRES_POITIERS);
    assert.equal(id.estPoitiers, true);
    assert.equal(id.nom, "POLYCLINIQUE DE POITIERS");
    assert.equal(id.adresse, "BP 1254 Yaoundé");
    assert.equal(id.niu, "M0123456789A");
    assert.equal(id.numeroCnps, "012-3456789-A");
    assert.equal(id.dirigeant, "Dr. M. Directeur");
    assert.equal(id.responsableRH, "Mme. RH");
  });

  it("eDrTim n'hérite JAMAIS de l'identité légale de Poitiers, uniquement des réglages visuels", () => {
    const id = identiteAffichageEntite({ code: "edrtim", nom: "EDR-TIM" }, PARAMETRES_POITIERS);
    assert.equal(id.estPoitiers, false);
    assert.equal(id.nom, "EDR-TIM");
    assert.equal(id.adresse, undefined);
    assert.equal(id.telephone, undefined);
    assert.equal(id.niu, undefined);
    assert.equal(id.numeroCnps, undefined);
    assert.equal(id.registreCommerce, undefined);
    assert.equal(id.dirigeant, undefined);
    // Réglages visuels partagés conservés
    assert.equal(id.couleurEntete, "#0f3460");
    assert.equal(id.filigrane, "DOCUMENT CONFIDENTIEL");
    assert.equal(id.responsableRH, "Mme. RH");
  });

  it("Les champs propres à eDrTim priment systématiquement", () => {
    const id = identiteAffichageEntite(
      {
        code: "edrtim",
        nom: "EDR-TIM",
        raisonSociale: "EDR-TIM SARL",
        adresse: "Douala Akwa",
        telephone: "+237 699 00 00 00",
        niu: "M999999999Z",
        numeroCnps: "999-8887776-Z",
        dirigeant: "M. DG eDrTim",
      },
      PARAMETRES_POITIERS,
    );
    assert.equal(id.nom, "EDR-TIM SARL");
    assert.equal(id.nomCourt, "EDR-TIM");
    assert.equal(id.adresse, "Douala Akwa");
    assert.equal(id.niu, "M999999999Z");
    assert.equal(id.numeroCnps, "999-8887776-Z");
    assert.equal(id.dirigeant, "M. DG eDrTim");
  });
});

describe("Isolation périmètre, rôles par société et modules actifs", () => {
  it("Un membre Poitiers-only n'atteint pas eDrTim et ne peut recevoir de notification eDrTim", () => {
    const membre: MembrePerimetre = { role: "comptable", entitePrincipaleId: "ent_poitiers" };
    const acces: AccesEntite[] = [];
    assert.equal(atteintEntite(membre, acces, ENTITES, "ent_poitiers"), true);
    assert.equal(atteintEntite(membre, acces, ENTITES, "ent_edrtim"), false);
  });

  it("Un membre multi-société avec rôle différent (dg sur Poitiers, employe sur eDrTim) garde des droits distincts", () => {
    const membre: MembrePerimetre = { role: "dg", entitePrincipaleId: "ent_poitiers" };
    const acces: AccesEntite[] = [{ entiteId: "ent_edrtim", role: "employe", actif: true }];
    const modulesEdrtim = ["/", "/comptes-rendus", "/employes", "/paie/bulletins"];

    const droitsPerim = droitsDansEntitePerimetre(membre, acces, ENTITES, "ent_edrtim", [], []);
    assert.ok(droitsPerim);
    const droitsEffectifsEdrtim = droitsDansEntiteModules(droitsPerim, modulesEdrtim);

    // En tant qu'employé sur eDrTim, il n'a pas /membres et /financier est fermé sur eDrTim
    assert.equal(droitsEffectifsEdrtim["/membres"], undefined);
    assert.equal(droitsEffectifsEdrtim["/financier"], undefined);
    assert.equal(droitsEffectifsEdrtim["/comptes-rendus"]?.voir, true);
  });

  it("Les modules fermés sur eDrTim (/financier, /caisse) sont refusés même pour un rôle ayant ce droit globalement", () => {
    const membre: MembrePerimetre = { role: "comptable", entitePrincipaleId: "ent_edrtim" };
    const modulesEdrtim = ["/", "/documents", "/comptes-rendus", "/commandes"];
    const droitsPerim = droitsDansEntitePerimetre(membre, [], ENTITES, "ent_edrtim", [], []);
    assert.ok(droitsPerim);
    const effectifs = droitsDansEntiteModules(droitsPerim, modulesEdrtim);

    assert.equal(moduleOuvertSurEntite(modulesEdrtim, "/financier"), false);
    assert.equal(moduleOuvertSurEntite(modulesEdrtim, "/caisse"), false);
    assert.equal(effectifs["/financier"], undefined);
    assert.equal(effectifs["/caisse"], undefined);
    assert.equal(effectifs["/commandes"]?.voir, true);
  });
});

describe("Cohérence des tables scopées RLS entre tenant.ts et entites.ts", () => {
  it("TABLES_SCOPEES_TENANT (tenant.ts) et TABLES_SCOPEES (entites.ts) déclarent exactement les mêmes 30 tables", () => {
    const tenantSrc = fs.readFileSync(path.resolve("convex/lib/tenant.ts"), "utf8");
    const entitesSrc = fs.readFileSync(path.resolve("convex/entites.ts"), "utf8");

    const extraire = (src: string, nom: string) => {
      const m = src.match(new RegExp(`const\\s+${nom}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s+as\\s+const`));
      assert.ok(m, `Constante ${nom} introuvable`);
      return [...m[1].matchAll(/"([a-zA-Z0-9_]+)"/g)].map((x) => x[1]).sort();
    };

    const tTenant = extraire(tenantSrc, "TABLES_SCOPEES_TENANT");
    const tEntites = extraire(entitesSrc, "TABLES_SCOPEES");
    assert.equal(tTenant.length, 30);
    assert.deepEqual(tTenant, tEntites);
  });
});

describe("Restitution propre des ConvexError côté client", () => {
  it("extrait le payload métier des ConvexError et masque les erreurs serveur génériques", () => {
    assert.equal(messageErreur({ data: "Cet employé appartient à une autre société." }), "Cet employé appartient à une autre société.");
    assert.equal(messageErreur({ data: { message: "Module fermé pour eDrTim." } }), "Module fermé pour eDrTim.");
    assert.equal(messageErreur(new Error("Server Error (Request ID: abc123def)")), "Le serveur a rencontré une erreur. Référence à communiquer : abc123def.");
  });
});

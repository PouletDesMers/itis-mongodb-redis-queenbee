import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { createApp } from "../src/app.js";
import { controlerMesure } from "../src/coherence.js";

const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const mongoHost = new URL(mongoUri).hostname;
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(mongoHost)) {
    throw new Error("Les tests détruisent une base temporaire et ne ciblent que MongoDB local.");
}

const databaseName = `queenbee_api_test_${process.pid}_${randomUUID().slice(0, 8)}`;
const hiveCode = "RU-API-TEST";
const validInspection = () => ({
    client_uuid: randomUUID(),
    ruche_id: hiveCode,
    date: "2026-12-17T10:00:00.000Z",
    etat: "bon",
    observations: [
        { type: "couvain", etat: "compact" },
        { type: "varroa", niveau: 2, photos: ["varroa_test.jpg"] },
        { type: "note", texte: "Inspection de test." }
    ]
});

// Référentiel climatique de Kolda (Sénégal), comme mongo/referentiel_sites.js
const koldaRef = {
    _id: "Kolda-03",
    pays: "Sénégal",
    temperature_min_par_mois: [9, 11, 13, 15, 17, 17, 16, 16, 16, 16, 12, 9],
    temperature_max_ruche: 50
};

// Date récente arrondie à la minute (les règles refusent le futur et le trop ancien)
const ilYa = (minutes) => new Date(Math.floor(Date.now() / 60000) * 60000 - minutes * 60000).toISOString();

describe("API QueenBee", () => {
    let client;
    let db;
    let server;
    let baseUrl;

    before(async () => {
        client = new MongoClient(mongoUri);
        await client.connect();
        db = client.db(databaseName);
        await db.collection("hives").insertMany([
            { code: hiveCode },
            { code: "RU-9990", site: "Kolda-03", actif: true },
            { code: "RU-9992", site: "Lune-01", actif: true }
        ]);
        await db.collection("sites_ref").insertOne(koldaRef);
        await db.collection("inspections").createIndex(
            { client_uuid: 1 },
            { unique: true, sparse: true }
        );
        await db.collection("measures").createIndex({ ruche_id: 1, date: -1 }, { unique: true });

        server = createApp({ db }).listen(0, "127.0.0.1");
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    beforeEach(async () => {
        await db.collection("inspections").deleteMany({});
        await db.collection("measures").deleteMany({});
        await db.collection("rejets").deleteMany({});
    });

    after(async () => {
        if (server) {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        }
        if (db) {
            await db.dropDatabase();
        }
        if (client) {
            await client.close();
        }
    });

    async function request(path, options = {}) {
        return fetch(`${baseUrl}${path}`, {
            ...options,
            headers: {
                "content-type": "application/json",
                ...options.headers
            }
        });
    }

    it("crée une inspection, relit par id et rejoue un POST idempotent", async () => {
        const payload = validInspection();
        const createdResponse = await request("/inspections", {
            method: "POST",
            body: JSON.stringify(payload)
        });
        assert.equal(createdResponse.status, 201);

        const created = await createdResponse.json();
        assert.equal(created.replayed, false);
        assert.equal(created.inspection.version, 1);
        assert.equal(created.inspection.ruche_id, hiveCode);

        const readResponse = await request(`/inspections/${created.inspection._id}`);
        assert.equal(readResponse.status, 200);
        assert.equal((await readResponse.json()).inspection._id, created.inspection._id);

        const replayResponse = await request("/inspections", {
            method: "POST",
            body: JSON.stringify(payload)
        });
        assert.equal(replayResponse.status, 200);
        assert.equal((await replayResponse.json()).replayed, true);
        assert.equal(await db.collection("inspections").countDocuments(), 1);
    });

    it("refuse un corps avec opérateur MongoDB avant toute écriture", async () => {
        const payload = validInspection();

        // Démonstration locale de la logique vulnérable : un objet fourni à la
        // place d'une valeur de filtre est interprété comme un opérateur.
        const legacyMatch = await db.collection("hives").findOne({
            code: { $ne: null }
        });
        assert.ok(legacyMatch);

        payload.ruche_id = { $ne: null };
        const response = await request("/inspections", {
            method: "POST",
            body: JSON.stringify(payload)
        });

        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /clés commençant par \$/);
        assert.equal(await db.collection("inspections").countDocuments(), 0);
    });

    it("retourne 409 si un UUID existant est réutilisé avec un autre contenu", async () => {
        const payload = validInspection();
        await request("/inspections", {
            method: "POST",
            body: JSON.stringify(payload)
        });

        const conflictingPayload = { ...payload, etat: "critique" };
        const response = await request("/inspections", {
            method: "POST",
            body: JSON.stringify(conflictingPayload)
        });

        assert.equal(response.status, 409);
        assert.equal((await response.json()).code, "IDEMPOTENCY_CONFLICT");
        assert.equal(await db.collection("inspections").countDocuments(), 1);
    });

    it("rejette les types incorrects et les ObjectId invalides", async () => {
        const payload = validInspection();
        payload.ruche_id = 42;
        const badBodyResponse = await request("/inspections", {
            method: "POST",
            body: JSON.stringify(payload)
        });
        assert.equal(badBodyResponse.status, 400);

        const badIdResponse = await request("/inspections/not-an-object-id");
        assert.equal(badIdResponse.status, 400);
    });

    it("pose les champs de traçabilité à la création (J2-09)", async () => {
        const avant = new Date();
        const response = await request("/inspections", {
            method: "POST",
            body: JSON.stringify({ ...validInspection(), auteur: "u-1042", origine: "app_terrain" })
        });
        assert.equal(response.status, 201);

        const { inspection } = await response.json();
        assert.equal(inspection.auteur, "u-1042");
        assert.equal(inspection.origine, "app_terrain");
        assert.ok(new Date(inspection.cree_le) >= avant);
        assert.equal(inspection.modifie_le, inspection.cree_le);

        const sansAuteur = await request("/inspections", {
            method: "POST",
            // autre date : la même inspection serait refusée comme doublon
            body: JSON.stringify({ ...validInspection(), date: "2026-12-17T11:00:00.000Z" })
        });
        assert.equal(sansAuteur.status, 201);
        const defaut = (await sansAuteur.json()).inspection;
        assert.equal(defaut.auteur, "u-anonyme");
        assert.equal(defaut.origine, "api");
    });

    it("refuse un auteur non pseudonyme (pas d'e-mail ni de nom)", async () => {
        const response = await request("/inspections", {
            method: "POST",
            body: JSON.stringify({ ...validInspection(), auteur: "jean.dupont@example.org" })
        });
        assert.equal(response.status, 400);
    });

    it("journalise les rejets sans le corps brut (J2-09)", async () => {
        const payload = validInspection();
        payload.ruche_id = { $ne: null };
        payload.observations = [{ type: "note", texte: "Texte libre qui ne doit pas être journalisé." }];
        await request("/inspections", { method: "POST", body: JSON.stringify(payload) });
        await request("/inspections", {
            method: "POST",
            body: JSON.stringify({ ...validInspection(), ruche_id: "RU-9999" })
        });

        const journal = await db.collection("rejets").find().sort({ date: 1 }).toArray();
        assert.equal(journal.length, 2);
        assert.equal(journal[0].code_http, 400);
        assert.equal(journal[0].route, "POST /inspections");
        assert.match(journal[0].motif, /clés commençant par \$/);
        assert.equal(journal[0].ruche_id, undefined);
        assert.ok(!JSON.stringify(journal[0]).includes("Texte libre"));
        assert.equal(journal[1].code_http, 404);
        assert.equal(journal[1].ruche_id, "RU-9999");
    });

    it("journalise aussi les refus de modification (PUT)", async () => {
        const uuid = "0b7c1f6e-2d3a-4c5b-9e8f-1a2b3c4d5e6f";
        const response = await request(`/inspections/${uuid}`, {
            method: "PUT",
            body: JSON.stringify({ version: 1, etat: "bon", observations: [] })
        });
        assert.equal(response.status, 404);

        const entree = await db.collection("rejets").findOne({ route: "PUT /inspections/:client_uuid" });
        assert.ok(entree);
        assert.equal(entree.code_http, 404);
        assert.equal(entree.client_uuid, uuid);
    });

    it("sert la documentation Swagger et le contrat OpenAPI", async () => {
        const docs = await fetch(`${baseUrl}/docs/`);
        assert.equal(docs.status, 200);
        assert.match(await docs.text(), /swagger/i);

        // Le script d'initialisation de la page doit être du JavaScript valide
        // (une page blanche venait d'un script corrompu) et pointer vers le contrat.
        const init = await (await fetch(`${baseUrl}/docs/swagger-ui-init.js`)).text();
        assert.doesNotThrow(() => new Function(init));
        assert.match(init, /\/openapi\.json/);

        const contrat = await (await fetch(`${baseUrl}/openapi.json`)).json();
        assert.equal(contrat.openapi, "3.0.3");
        assert.deepEqual(
            Object.keys(contrat.paths).sort(),
            ["/health", "/inspections", "/inspections/{id}", "/mesures", "/ruches/{id}/inspections", "/sites/{site}/synthese"]
        );
    });

    // J2-07 (Membre 3 - Perfs & Sync) : MODIFIE - apres/suivant renommes en cursor/nextCursor
    it("pagine par curseur (date, _id) sans doublon ni saut (J2-07)", async () => {
        // 5 inspections, dont deux à la même date : le _id départage l'ordre.
        const dates = ["01", "02", "03", "03", "04"];
        for (const [rang, heure] of dates.entries()) {
            // contenu différent à chaque fois : deux inspections identiques seraient un doublon
            const response = await request("/inspections", {
                method: "POST",
                body: JSON.stringify({
                    ...validInspection(),
                    date: `2026-12-17T${heure}:00:00.000Z`,
                    observations: [{ type: "note", texte: `Visite ${rang}` }]
                })
            });
            assert.equal(response.status, 201);
        }

        const vus = [];
        let cursor = null;
        let pages = 0;
        do {
            const url = `/ruches/${hiveCode}/inspections?limit=2${cursor ? `&cursor=${cursor}` : ""}`;
            const response = await request(url);
            assert.equal(response.status, 200);
            const { items, pagination } = await response.json();
            vus.push(...items);
            cursor = pagination.nextCursor;
            pages++;

            if (pages === 1) {
                // Une inspection plus récente arrive entre deux pages : avec skip, la
                // page suivante serait décalée ; avec le curseur, elle ne change pas.
                await request("/inspections", {
                    method: "POST",
                    body: JSON.stringify({ ...validInspection(), date: "2026-12-17T09:00:00.000Z" })
                });
            }
        } while (cursor);

        assert.equal(pages, 3);
        assert.equal(vus.length, 5);
        assert.equal(new Set(vus.map((i) => i._id)).size, 5, "aucun doublon");
        assert.deepEqual(
            vus.map((i) => i.date.slice(11, 13)),
            ["04", "03", "03", "02", "01"],
            "ordre date décroissante, sans saut"
        );
    });

    // J2-07 (Membre 3 - Perfs & Sync) : MODIFIE - parametres cursor / nextCursor ;
    // le mode page reste accepte (compatibilite J2-05), mais pas avec un cursor.
    it("refuse un curseur invalide et le melange cursor + page", async () => {
        assert.equal((await request(`/ruches/${hiveCode}/inspections?cursor=pas-un-curseur!`)).status, 400);
        const faux = Buffer.from(JSON.stringify({ d: "x", id: "y" })).toString("base64url");
        assert.equal((await request(`/ruches/${hiveCode}/inspections?cursor=${faux}`)).status, 400);
        assert.equal((await request(`/ruches/${hiveCode}/inspections?cursor=${faux}&page=2`)).status, 400);
        assert.equal((await request(`/ruches/${hiveCode}/inspections?limit=500`)).status, 400);
    });

    
    // J2-07 (Membre 3 - Perfs & Sync) : AJOUT - parcours complet par curseur
    it("parcourt toutes les inspections par curseur sans doublon ni oubli (J2-07)", async () => {
        // 5 inspections dont 2 a la MEME date -> le departage par _id est teste.
        // Etats differents : sinon la regle anti-doublon (409 DOUBLON) refuserait la 2e.
        const heures = ["01", "02", "02", "03", "04"];
        for (const [index, heure] of heures.entries()) {
            await request("/inspections", {
                method: "POST",
                body: JSON.stringify({
                    ...validInspection(),
                    date: `2026-12-17T${heure}:00:00.000Z`,
                    etat: index % 2 === 0 ? "bon" : "surveillance"
                })
            });
        }

        // Page 1 sans curseur, puis pages suivantes avec nextCursor (limit=2)
        const vus = [];
        let url = `/ruches/${hiveCode}/inspections?limit=2`;
        while (url) {
            const page = await (await request(url)).json();
            vus.push(...page.items);
            const suite = page.pagination.nextCursor;
            url = suite ? `/ruches/${hiveCode}/inspections?limit=2&cursor=${suite}` : null;
        }

        // 5 elements distincts (pas de doublon) et tries par date decroissante
        assert.equal(new Set(vus.map((item) => item._id)).size, 5);
        const dates = vus.map((item) => item.date);
        assert.deepEqual(dates, [...dates].sort().reverse());

        const invalide = await request(`/ruches/${hiveCode}/inspections?cursor=abc`);
        assert.equal(invalide.status, 400);
    });

    // ---- Contrôles de cohérence : données possibles, logiques, sans doublon ----

    it("refuse une inspection incohérente (422) : futur, trop ancienne, varroa contradictoire", async () => {
        const cas = [
            [{ ...validInspection(), date: "2099-01-01T10:00:00.000Z" }, "DATE_FUTURE"],
            [{ ...validInspection(), date: "2020-01-01T10:00:00.000Z" }, "DATE_TROP_ANCIENNE"],
            [{ ...validInspection(), observations: [{ type: "varroa", niveau: 8 }] }, "VARROA_INCOHERENT"]
        ];
        for (const [corps, regle] of cas) {
            const response = await request("/inspections", { method: "POST", body: JSON.stringify(corps) });
            assert.equal(response.status, 422, regle);
            assert.equal((await response.json()).regle, regle);
        }
        assert.equal(await db.collection("inspections").countDocuments(), 0, "rien n'est écrit");
        assert.equal(await db.collection("rejets").countDocuments({ code_http: 422 }), 3, "refus journalisés");

        // Même règle pour une modification hors connexion
        const creee = validInspection();
        await request("/inspections", { method: "POST", body: JSON.stringify(creee) });
        const put = await request(`/inspections/${creee.client_uuid}`, {
            method: "PUT",
            body: JSON.stringify({ version: 1, etat: "bon", observations: [{ type: "varroa", niveau: 9 }] })
        });
        assert.equal(put.status, 422);
    });

    it("refuse le doublon d'une inspection envoyée avec un autre client_uuid (409)", async () => {
        const premiere = validInspection();
        assert.equal((await request("/inspections", { method: "POST", body: JSON.stringify(premiere) })).status, 201);

        const copie = { ...premiere, client_uuid: randomUUID() };
        const response = await request("/inspections", { method: "POST", body: JSON.stringify(copie) });
        assert.equal(response.status, 409);
        assert.equal((await response.json()).code, "DOUBLON");
        assert.equal(await db.collection("inspections").countDocuments(), 1);
    });

    it("accepte une mesure plausible, rejoue sans doublon et refuse un doublon différent", async () => {
        const mesure = { ruche_id: "RU-9990", date: ilYa(60), temperature: 35.2, humidite: 62, poids_kg: 30.5 };
        const envoyer = (corps) => request("/mesures", { method: "POST", body: JSON.stringify(corps) });

        assert.equal((await envoyer(mesure)).status, 201);
        const rejeu = await envoyer(mesure);
        assert.equal(rejeu.status, 200);
        assert.equal((await rejeu.json()).replayed, true);

        const autre = await envoyer({ ...mesure, temperature: 34.1 });
        assert.equal(autre.status, 409);
        assert.equal((await autre.json()).code, "DOUBLON");
        assert.equal(await db.collection("measures").countDocuments(), 1);
    });

    it("refuse une mesure impossible dans son contexte (422)", async () => {
        const base = { ruche_id: "RU-9990", date: ilYa(120), temperature: 35, humidite: 60, poids_kg: 30 };
        const envoyer = (corps) => request("/mesures", { method: "POST", body: JSON.stringify(corps) });
        assert.equal((await envoyer(base)).status, 201);

        const cas = [
            [{ ...base, date: ilYa(30), temperature: -2 }, "TEMPERATURE_IMPOSSIBLE"],
            [{ ...base, date: ilYa(30), temperature: 72 }, "TEMPERATURE_IMPOSSIBLE"],
            [{ ...base, date: ilYa(105), temperature: 22 }, "SAUT_TEMPERATURE"],
            [{ ...base, date: ilYa(105), poids_kg: 55 }, "SAUT_POIDS"],
            [{ ...base, date: ilYa(30), poids_kg: 2 }, "POIDS_IMPOSSIBLE"],
            [{ ...base, date: "2099-01-01T00:00:00.000Z" }, "DATE_FUTURE"],
            [{ ...base, date: "2026-01-01T00:00:00.000Z" }, "DATE_TROP_ANCIENNE"]
        ];
        for (const [corps, regle] of cas) {
            const response = await envoyer(corps);
            assert.equal(response.status, 422, regle);
            const body = await response.json();
            assert.equal(body.regle, regle);
            assert.equal(body.code, "INCOHERENT");
        }
        assert.equal(await db.collection("measures").countDocuments(), 1, "seule la mesure plausible est en base");

        assert.equal((await envoyer({ ...base, humidite: 150 })).status, 400, "mal formée : 400");
        assert.equal((await envoyer({ ...base, ruche_id: "RU-0000" })).status, 404);
        const sansReferentiel = await envoyer({ ...base, ruche_id: "RU-9992" });
        assert.equal(sansReferentiel.status, 422);
        assert.equal((await sansReferentiel.json()).regle, "SITE_SANS_REFERENTIEL");
    });

    it("tient compte de la saison : 10 °C possible à Kolda en janvier, pas en juillet", () => {
        const ruche = { code: "RU-9990", site: "Kolda-03", actif: true };
        const maintenant = new Date("2026-07-20T12:00:00Z");
        const mesure = (date) => ({ ruche_id: "RU-9990", date: new Date(date), temperature: 10, humidite: 60, poids_kg: 30 });

        assert.equal(controlerMesure(mesure("2026-01-15T05:00:00Z"),
            { ruche, site: koldaRef, maintenant: new Date("2026-01-20T12:00:00Z") }), null);
        assert.equal(controlerMesure(mesure("2026-07-15T05:00:00Z"),
            { ruche, site: koldaRef, maintenant }).regle, "TEMPERATURE_IMPOSSIBLE");
    });
});

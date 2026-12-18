// J3-08 - Alertes en publication/abonnement sur alertes:<site>.
// Un abonné Redis écoute le canal pendant que le test enregistre des inspections.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { createApp, publierAlerte } from "../src/app.js";
import { createRedisClient, closeRedisClient } from "../src/redis.js";

const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

for (const [label, raw] of [["MONGODB_URI", mongoUri], ["REDIS_URL", redisUrl]]) {
    const host = new URL(raw).hostname;
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
        throw new Error(`Les tests (${label}) ne ciblent que les services locaux.`);
    }
}

const databaseName = `queenbee_alertes_test_${process.pid}_${randomUUID().slice(0, 8)}`;
const testSite = `SiteTest-${randomUUID().slice(0, 8)}`;   // canal propre au test
const testHiveCode = "RU-9902";
const attendre = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Inspection récente (les contrôles de cohérence refusent le futur et le trop ancien)
const inspection = (etat) => ({
    client_uuid: randomUUID(),
    ruche_id: testHiveCode,
    date: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    etat,
    auteur: "u-1042",
    observations: [{ type: "note", texte: `Inspection ${etat} ${randomUUID()}` }]
});

describe("Alertes en publication/abonnement (J3-08)", () => {
    let mongoClient;
    let db;
    let redis;
    let abonne;
    let server;
    let baseUrl;
    const recues = [];

    const poster = (corps) => fetch(`${baseUrl}/inspections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corps)
    });

    before(async () => {
        mongoClient = new MongoClient(mongoUri);
        await mongoClient.connect();
        db = mongoClient.db(databaseName);
        await db.collection("hives").insertOne({ code: testHiveCode, site: testSite, actif: true });
        await db.collection("inspections").createIndex({ client_uuid: 1 }, { unique: true, sparse: true });

        redis = createRedisClient(redisUrl);
        await redis.connect();

        // L'abonné : une connexion dédiée (une connexion abonnée ne peut plus rien faire d'autre)
        abonne = redis.duplicate();
        await abonne.connect();
        await abonne.subscribe(`alertes:${testSite}`, (message, canal) => {
            recues.push({ canal, ...JSON.parse(message) });
        });

        server = createApp({ db, redis }).listen(0, "127.0.0.1");
        await new Promise((resolve) => server.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    beforeEach(() => {
        recues.length = 0;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        if (abonne?.isOpen) {
            await abonne.unsubscribe();
        }
        await closeRedisClient(abonne);
        await closeRedisClient(redis);
        if (db) {
            await db.dropDatabase();
        }
        if (mongoClient) {
            await mongoClient.close();
        }
    });

    it("publie sur alertes:<site> à l'enregistrement d'une inspection critique", async () => {
        const response = await poster(inspection("critique"));
        assert.equal(response.status, 201);
        const { inspection: creee } = await response.json();
        await attendre(200);

        assert.equal(recues.length, 1);
        assert.equal(recues[0].canal, `alertes:${testSite}`);
        assert.equal(recues[0].type, "inspection_critique");
        assert.equal(recues[0].ruche_id, testHiveCode);
        assert.equal(recues[0].inspection_id, creee._id);
        assert.equal(recues[0].auteur, undefined, "pas de donnée personnelle dans l'alerte");
        assert.equal(recues[0].observations, undefined, "pas de texte libre dans l'alerte");
    });

    it("ne republie pas sur un rejeu idempotent, ni pour une inspection non critique", async () => {
        const critique = inspection("critique");
        assert.equal((await poster(critique)).status, 201);
        assert.equal((await poster(critique)).status, 200, "rejeu après coupure réseau");
        assert.equal((await poster(inspection("bon"))).status, 201);
        assert.equal((await poster(inspection("surveillance"))).status, 201);
        await attendre(200);

        assert.equal(recues.length, 1, "une seule alerte : celle de la création critique");
    });

    it("n'est pas durable : un message publié sans abonné est perdu", async () => {
        // PUBLISH renvoie le nombre d'abonnés qui ont reçu le message
        assert.equal(await redis.publish(`alertes:${testSite}-sans-abonne`, "perdu"), 0);
    });

    it("n'empêche pas l'enregistrement si Redis est absent", async () => {
        assert.equal(await publierAlerte(null, testSite, { etat: "critique" }), 0);
        const sansRedis = createApp({ db }).listen(0, "127.0.0.1");
        await new Promise((resolve) => sansRedis.once("listening", resolve));
        const response = await fetch(`http://127.0.0.1:${sansRedis.address().port}/inspections`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(inspection("critique"))
        });
        await new Promise((resolve) => sansRedis.close(resolve));
        assert.equal(response.status, 201, "MongoDB reste la source de vérité");
    });
});

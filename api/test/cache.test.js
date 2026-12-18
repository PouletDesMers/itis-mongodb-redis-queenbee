import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { createApp } from "../src/app.js";
import { createRedisClient, closeRedisClient } from "../src/redis.js";
import { cacheKeySynthese, lockKeySynthese } from "../src/cache.js";

const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

for (const [label, raw] of [["MONGODB_URI", mongoUri], ["REDIS_URL", redisUrl]]) {
    const host = new URL(raw).hostname;
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
        throw new Error(`Les tests (${label}) ne ciblent que les services locaux.`);
    }
}

const databaseName = `queenbee_cache_test_${process.pid}_${randomUUID().slice(0, 8)}`;
const testSite = `SiteTest-${randomUUID().slice(0, 8)}`;
const testHiveCode = "RU-9901";

describe("Cache Redis & synthèse par site (J3-02)", () => {
    let mongoClient;
    let db;
    let redis;
    let server;
    let baseUrl;

    before(async () => {
        mongoClient = new MongoClient(mongoUri);
        await mongoClient.connect();
        db = mongoClient.db(databaseName);

        redis = createRedisClient(redisUrl);
        await redis.connect();
        await redis.del([cacheKeySynthese(testSite), lockKeySynthese(testSite)]);

        await db.collection("hives").insertOne({
            code: testHiveCode,
            site: testSite,
            espece: "Apis mellifera",
            actif: true,
            tags: ["test"],
            position: { type: "Point", coordinates: [-14.95, 12.88] }
        });

        await db.collection("measures").insertMany([
            {
                ruche_id: testHiveCode,
                date: new Date("2026-12-17T10:00:00Z"),
                temperature: 34.0,
                humidite: 60,
                poids_kg: 28.0
            },
            {
                ruche_id: testHiveCode,
                date: new Date("2026-12-17T11:00:00Z"),
                temperature: 36.0,
                humidite: 62,
                poids_kg: 29.0
            }
        ]);

        // J3-06 MODIFIE - compteur de debit propre au test
        const app = createApp({ db, redis, limiteDebit: { prefixe: `debit_test_${process.pid}` } });
        server = app.listen(0, "127.0.0.1");
        await new Promise((resolve) => server.once("listening", resolve));
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        if (redis?.isReady) {
            await redis.del([cacheKeySynthese(testSite), lockKeySynthese(testSite)]);
        }
        await closeRedisClient(redis);
        if (db) {
            await db.dropDatabase();
        }
        if (mongoClient) {
            await mongoClient.close();
        }
    });

    it("renvoie 404 sur un site inconnu et 400 sur un nom de site invalide", async () => {
        const res404 = await fetch(`${baseUrl}/sites/SiteInconnu-999/synthese`);
        assert.equal(res404.status, 404);

        const res400 = await fetch(`${baseUrl}/sites/$ne/synthese`);
        assert.equal(res400.status, 400);
    });

    it("met en cache la synthèse (MISS puis HIT avec TTL variable) et l'invalide sur POST/PUT inspection", async () => {
        const r1 = await fetch(`${baseUrl}/sites/${testSite}/synthese`);
        assert.equal(r1.status, 200);
        assert.equal(r1.headers.get("x-cache"), "MISS");
        const b1 = await r1.json();
        assert.equal(b1.cache, "MISS");
        assert.equal(b1.synthese.site, testSite);
        assert.equal(b1.synthese.nb_mesures, 2);
        assert.equal(b1.synthese.temperature_moy, 35);
        assert.deepEqual(b1.synthese.inspections, {});

        const r2 = await fetch(`${baseUrl}/sites/${testSite}/synthese`);
        assert.equal(r2.status, 200);
        assert.equal(r2.headers.get("x-cache"), "HIT");
        const b2 = await r2.json();
        assert.equal(b2.cache, "HIT");

        const ttl = await redis.ttl(cacheKeySynthese(testSite));
        assert.ok(ttl >= 200 && ttl <= 330, `TTL inattendu : ${ttl}`);

        const clientUuid = randomUUID();
        const dateRecente = new Date(Date.now() - 60_000).toISOString();
        const postRes = await fetch(`${baseUrl}/inspections`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                client_uuid: clientUuid,
                ruche_id: testHiveCode,
                date: dateRecente,
                etat: "bon",
                observations: [{ type: "note", texte: "Visite cache test" }]
            })
        });
        assert.equal(postRes.status, 201);
        assert.equal(await redis.exists(cacheKeySynthese(testSite)), 0);

        const r3 = await fetch(`${baseUrl}/sites/${testSite}/synthese`);
        assert.equal(r3.status, 200);
        assert.equal(r3.headers.get("x-cache"), "MISS");
        const b3 = await r3.json();
        assert.deepEqual(b3.synthese.inspections, { bon: 1 });

        const putRes = await fetch(`${baseUrl}/inspections/${clientUuid}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                version: 1,
                etat: "critique",
                observations: [{ type: "note", texte: "Passage en critique" }]
            })
        });
        assert.equal(putRes.status, 200);
        assert.equal(await redis.exists(cacheKeySynthese(testSite)), 0);

        const r4 = await fetch(`${baseUrl}/sites/${testSite}/synthese`);
        assert.equal(r4.status, 200);
        assert.equal(r4.headers.get("x-cache"), "MISS");
        const b4 = await r4.json();
        assert.deepEqual(b4.synthese.inspections, { critique: 1 });
    });

    it("bascule en BYPASS si Redis n'est pas fourni", async () => {
        const appSansRedis = createApp({ db });
        const srv = appSansRedis.listen(0, "127.0.0.1");
        await new Promise((resolve) => srv.once("listening", resolve));
        try {
            const { port } = srv.address();
            const res = await fetch(`http://127.0.0.1:${port}/sites/${testSite}/synthese`);
            assert.equal(res.status, 200);
            assert.equal(res.headers.get("x-cache"), "BYPASS");
            const body = await res.json();
            assert.equal(body.cache, "BYPASS");
            assert.equal(body.synthese.site, testSite);
        } finally {
            await new Promise((resolve) => srv.close(resolve));
        }
    });
});

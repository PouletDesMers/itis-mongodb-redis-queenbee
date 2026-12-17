import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { createApp } from "../src/app.js";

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

describe("API QueenBee", () => {
    let client;
    let db;
    let server;
    let baseUrl;

    before(async () => {
        client = new MongoClient(mongoUri);
        await client.connect();
        db = client.db(databaseName);
        await db.collection("hives").insertOne({ code: hiveCode });
        await db.collection("inspections").createIndex(
            { client_uuid: 1 },
            { unique: true, sparse: true }
        );

        server = createApp({ db }).listen(0, "127.0.0.1");
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    beforeEach(async () => {
        await db.collection("inspections").deleteMany({});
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

    it("liste les inspections d'une ruche avec pagination bornée", async () => {
        for (const [index, etat] of ["bon", "surveillance", "critique"].entries()) {
            await request("/inspections", {
                method: "POST",
                body: JSON.stringify({
                    ...validInspection(),
                    date: `2026-12-17T0${index + 1}:00:00.000Z`,
                    etat
                })
            });
        }

        const firstPage = await request(`/ruches/${hiveCode}/inspections?page=1&limit=2`);
        assert.equal(firstPage.status, 200);
        const result = await firstPage.json();
        assert.equal(result.items.length, 2);
        assert.equal(result.pagination.total, 3);
        assert.equal(result.pagination.nextPage, 2);
        assert.equal(result.items[0].date, "2026-12-17T03:00:00.000Z");
    });
});

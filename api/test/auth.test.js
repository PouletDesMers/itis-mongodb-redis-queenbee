// J3-04/05/06 (Securite API) : AJOUT - tests sessions, blocage, debit
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import { MongoClient } from "mongodb";
import { createApp } from "../src/app.js";
import { createRedisClient, closeRedisClient } from "../src/redis.js";
import { hacherMotDePasse, ouvrirSession, SESSION_TTL, cleEchecsLogin, cleEchecsIp } from "../src/auth.js";
import { limiterDebit } from "../src/rateLimit.js";

const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const suffixe = randomUUID().slice(0, 8);
const LOGIN = `test_${suffixe}`;
const MOT_DE_PASSE = randomUUID(); 
const IP = "127.0.0.1";
// Gouvernance : les cles contiennent une empreinte, jamais le login ni l'IP en clair
const CLES_ECHECS = [cleEchecsLogin(LOGIN), cleEchecsIp(IP)];

describe("Securite API : sessions, blocage, debit (J3-04/05/06)", () => {
    let mongoClient, db, redis, server, baseUrl;

    // Envoie une requete JSON et renvoie { status, body }
    async function appel(methode, chemin, { corps, jeton } = {}) {
        const headers = { "content-type": "application/json" };
        if (jeton) headers.authorization = `Bearer ${jeton}`;
        const res = await fetch(baseUrl + chemin, {
            method: methode,
            headers,
            body: corps === undefined ? undefined : JSON.stringify(corps)
        });
        const texte = await res.text();
        return { status: res.status, body: texte ? JSON.parse(texte) : null };
    }
    const login = (password) =>
        appel("POST", "/auth/login", { corps: { login: LOGIN, password } });

    before(async () => {
        mongoClient = new MongoClient(mongoUri);
        await mongoClient.connect();
        db = mongoClient.db(`queenbee_auth_test_${suffixe}`);
        await db.collection("users").insertOne({
            login: LOGIN,
            role: "apiculteur",
            mot_de_passe: await hacherMotDePasse(MOT_DE_PASSE)
        });
        redis = createRedisClient(redisUrl);
        await redis.connect();
        const app = createApp({ db, redis, limiteDebit: { prefixe: `debit_test_${suffixe}` } });
        server = app.listen(0, "127.0.0.1");
        await new Promise((resolve) => server.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    // Chaque test part de compteurs d'echecs vides
    beforeEach(async () => {
        await redis.del(CLES_ECHECS);
    });

    after(async () => {
        if (server) await new Promise((resolve) => server.close(resolve));
        if (redis?.isReady) await redis.del(CLES_ECHECS);
        await closeRedisClient(redis);
        if (db) await db.dropDatabase();
        await mongoClient?.close();
    });

    it("J3-04 : ouvre une session, la cle expire au plus tard avec le jeton", async () => {
        const ouverture = await login(MOT_DE_PASSE);
        assert.equal(ouverture.status, 200);
        assert.equal(ouverture.body.expiresIn, SESSION_TTL);
        const ttl = await redis.ttl(`session:${ouverture.body.jeton}`);
        assert.ok(ttl > 0 && ttl <= SESSION_TTL);
        const moi = await appel("GET", "/auth/me", { jeton: ouverture.body.jeton });
        assert.equal(moi.status, 200);
        assert.deepEqual(moi.body, { login: LOGIN, role: "apiculteur" });
    });

    it("J3-04 : revoque la session par jti, le jeton ne marche plus", async () => {
        const { body } = await login(MOT_DE_PASSE);
        assert.equal((await appel("POST", "/auth/logout", { jeton: body.jeton })).status, 204);
        assert.equal((await appel("GET", "/auth/me", { jeton: body.jeton })).status, 401);
        assert.equal((await appel("POST", "/auth/logout", { jeton: body.jeton })).status, 401);
    });

    it("J3-04 : la session expire avec son TTL", async () => {
        const { jeton } = await ouvrirSession(redis, { login: LOGIN, role: "apiculteur" }, 1);
        assert.equal((await appel("GET", "/auth/me", { jeton })).status, 200);
        await new Promise((fin) => setTimeout(fin, 1500));
        assert.equal((await appel("GET", "/auth/me", { jeton })).status, 401);
    });

    it("J3-05 : six tentatives -> 5 x 401 puis 429 meme avec le bon mot de passe", async () => {
        for (let i = 1; i <= 5; i++) {
            assert.equal((await login("mauvais")).status, 401, `tentative ${i}`);
        }
        assert.equal((await login(MOT_DE_PASSE)).status, 429);
        assert.equal(await redis.get(cleEchecsLogin(LOGIN)), "5");
        assert.ok(await redis.ttl(cleEchecsLogin(LOGIN)) > 0);
    });

    it("J3-05 : un succes remet a zero le compteur du login, pas celui de l'IP", async () => {
        for (let i = 1; i <= 3; i++) await login("mauvais");
        assert.equal((await login(MOT_DE_PASSE)).status, 200);
        assert.equal(await redis.get(cleEchecsLogin(LOGIN)), null);
        assert.equal(await redis.get(cleEchecsIp(IP)), "3");
    });

    it("J3-05 : refuse un objet a la place du mot de passe (400, injection J2-04)", async () => {
        assert.equal((await login({ $ne: null })).status, 400);
    });

    it("J3-06 : 429 au-dela de la limite, avec Retry-After", async () => {
        const mini = express();
        mini.use(limiterDebit({ redis, max: 5, fenetre: 3600, prefixe: `debit_test_${randomUUID()}` }));
        mini.get("/ping", (req, res) => res.json({ ok: true }));
        const petit = mini.listen(0, "127.0.0.1");
        await new Promise((resolve) => petit.once("listening", resolve));
        try {
            const reponses = [];
            for (let i = 0; i < 7; i++) {
                const r = await fetch(`http://127.0.0.1:${petit.address().port}/ping`);
                await r.text();
                reponses.push(r);
            }
            assert.deepEqual(reponses.map((r) => r.status), [200, 200, 200, 200, 200, 429, 429]);
            assert.equal(reponses[0].headers.get("x-ratelimit-remaining"), "4");
            assert.ok(Number(reponses[6].headers.get("retry-after")) > 0);
        } finally {
            await new Promise((resolve) => petit.close(resolve));
        }
    });
});
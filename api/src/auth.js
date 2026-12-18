// J3-04 (Securite API) : AJOUT - authentification et sessions
import { createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { isValidUuid } from "./validation.js";
import express from "express";

const scryptAsync = promisify(scrypt);

// Hache un mot de passe : "sel:hachage" en hexadecimal
export async function hacherMotDePasse(motDePasse) {
    const sel = randomBytes(16).toString("hex");
    const hache = await scryptAsync(motDePasse, sel, 64);
    return `${sel}:${hache.toString("hex")}`;
}

// Compare un mot de passe avec le "sel:hachage" stocke
export async function verifierMotDePasse(motDePasse, stocke) {
    const [sel, hacheHex] = String(stocke).split(":");
    if (!sel || !hacheHex) return false;
    const attendu = Buffer.from(hacheHex, "hex");
    const calcule = await scryptAsync(motDePasse, sel, 64);
    return attendu.length === calcule.length
        && timingSafeEqual(attendu, calcule);
}

// J3-04 (Securite API) : AJOUT - sessions Redis
// Cle session:<jti> ; la cle expire avec le jeton (TTL)
export const SESSION_TTL = Number(process.env.SESSION_TTL ?? 900);

const cleSession = (jti) => `session:${jti}`;

// Ouvre une session et renvoie le jeton (= jti)
export async function ouvrirSession(redis, utilisateur, ttl = SESSION_TTL) {
    const jti = randomUUID();
    const contenu = JSON.stringify({ login: utilisateur.login, role: utilisateur.role });
    await redis.set(cleSession(jti), contenu, {
        expiration: { type: "EX", value: ttl }
    });
    return { jeton: jti, expiresIn: ttl };
}

// Renvoie { login, role } ou null (expiree, revoquee ou jeton invalide)
export async function lireSession(redis, jti) {
    if (!isValidUuid(jti)) return null;
    const contenu = await redis.get(cleSession(jti));
    return contenu ? JSON.parse(contenu) : null;
}

// Revoque une session : true si elle existait
export async function revoquerSession(redis, jti) {
    if (!isValidUuid(jti)) return false;
    return (await redis.del(cleSession(jti))) === 1;
}

// J3-05 (Securite API) : AJOUT - blocage apres 5 echecs (UC-T01)
// Compteurs echecs:login:<empreinte> et echecs:ip:<empreinte>, avec expiration
export const MAX_ECHECS_LOGIN = 5;
export const MAX_ECHECS_IP = 20;
export const BLOCAGE_TTL = Number(process.env.BLOCAGE_TTL ?? 900);

// Gouvernance (axe 7, minimisation) : ni login ni adresse IP EN CLAIR dans une clé
// Redis. La clé contient une empreinte HMAC-SHA256 (16 caractères), calculée avec
// un secret généré au démarrage (/secrets/jwt_secret, voir redis/demarrer_api.sh).
// Un simple SHA-256 ne suffirait pas : les 4 milliards d'adresses IPv4 se
// retrouvent par force brute. Sans secret (tests), une clé aléatoire par processus.
const CLE_EMPREINTE = process.env.JWT_SECRET || randomBytes(32).toString("hex");

export function empreinte(valeur) {
    return createHmac("sha256", CLE_EMPREINTE).update(String(valeur)).digest("hex").slice(0, 16);
}

export const cleEchecsLogin = (login) => `echecs:login:${empreinte(login)}`;
export const cleEchecsIp = (ip) => `echecs:ip:${empreinte(ip)}`;
const cleLogin = cleEchecsLogin;
const cleIp = cleEchecsIp;

// true si le login OU l'IP a atteint son seuil
export async function estBloque(redis, login, ip) {
    const [parLogin, parIp] = await redis.mGet([cleLogin(login), cleIp(ip)]);
    return Number(parLogin) >= MAX_ECHECS_LOGIN
        || Number(parIp) >= MAX_ECHECS_IP;
}

// J3-05 MODIFIE - MULTI remplace par un script Lua (option du sujet)
// L'ACL J3-07 de l'API autorise EVAL mais pas MULTI/EXEC (moindre privilege)
const SCRIPT_COMPTEUR = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

// INCR + EXPIRE a la creation, en un seul bloc atomique ; renvoie le compteur
export async function compterAvecExpiration(redis, cle, ttl) {
    return redis.eval(SCRIPT_COMPTEUR, { keys: [cle], arguments: [String(ttl)] });
}

export async function noterEchec(redis, login, ip) {
    await compterAvecExpiration(redis, cleLogin(login), BLOCAGE_TTL);
    await compterAvecExpiration(redis, cleIp(ip), BLOCAGE_TTL);
}

// Succes : remise a zero du compteur du login seulement
export async function effacerEchecs(redis, login) {
    await redis.del(cleLogin(login));
}

// J3-04/05 (Securite API) : AJOUT - routes /auth
// POST /auth/login, GET /auth/me, POST /auth/logout

// Lit l'en-tete "Authorization: Bearer <jeton>"
function lireJeton(req) {
    const entete = req.get("authorization") ?? "";
    return entete.startsWith("Bearer ") ? entete.slice(7) : null;
}

export function creerRoutesAuth({ db, redis }) {
    const router = express.Router();
    const users = db.collection("users");

    // Sans Redis : ni session ni blocage -> on refuse (503)
    router.use((req, res, next) => {
        if (redis) return next();
        res.status(503).json({ error: "Authentification indisponible." });
    });

    router.post("/login", async (req, res) => {
        const { login, password } = req.body ?? {};
        // Types stricts : bloque l'injection { "$ne": null } (J2-04)
        if (typeof login !== "string" || typeof password !== "string"
            || login.length === 0 || login.length > 50 || password.length > 200) {
            res.status(400).json({ error: "login et password doivent etre des chaines." });
            return;
        }
        // J3-05 : un compte bloque ne coute ni findOne ni scrypt
        if (await estBloque(redis, login, req.ip)) {
            res.status(429).json({ error: "Trop d'echecs, reessayer plus tard." });
            return;
        }
        const user = await users.findOne({ login });
        const valide = user !== null
            && await verifierMotDePasse(password, user.mot_de_passe);
        if (!valide) {
            await noterEchec(redis, login, req.ip);
            res.status(401).json({ error: "Identifiants invalides." });
            return;
        }
        await effacerEchecs(redis, login);
        res.status(200).json(await ouvrirSession(redis, user));
    });

    router.get("/me", async (req, res) => {
        const session = await lireSession(redis, lireJeton(req));
        if (!session) {
            res.status(401).json({ error: "Session invalide ou expiree." });
            return;
        }
        res.status(200).json(session);
    });

    // J3-04 : revocation par jti
    router.post("/logout", async (req, res) => {
        if (await revoquerSession(redis, lireJeton(req))) {
            res.status(204).end();
            return;
        }
        res.status(401).json({ error: "Session invalide ou expiree." });
    });

    return router;
}
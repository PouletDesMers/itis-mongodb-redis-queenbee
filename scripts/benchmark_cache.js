#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";

const API_BASE = process.env.API_URL ?? "http://127.0.0.1:3000";
const SITE = process.env.BENCH_SITE ?? "Kolda-03";
const NB_REQUETES = Number(process.env.BENCH_COUNT ?? 100);
const CONCURRENCE = Number(process.env.BENCH_CONCURRENCY ?? 10);
const REDIS_CONTAINER = process.env.REDIS_CONTAINER ?? "queenbee-redis";
const MONGO_CONTAINER = process.env.MONGO_CONTAINER ?? "queenbee-mongodb";
const MONGO_DB = process.env.MONGODB_DB ?? "queenbee";

// Redis est protégé par mot de passe (J3-07) : redis-cli s'authentifie comme
// administrateur avec le mot de passe lu DANS le conteneur (jamais dans ce script).
// Sans cela, Redis répond NOAUTH, redis-cli sort quand même avec le code 0, et
// le taux de réussite afficherait 0 succès / 0 échec sans erreur.
function redisCli(...args) {
    return execFileSync("docker", ["exec", REDIS_CONTAINER, "sh", "-c",
        'REDISCLI_AUTH="$(cat /secrets/redis_password)" redis-cli "$@"', "redis-cli", ...args], {
        encoding: "utf8"
    }).trim();
}

function mongoEval(js) {
    return execFileSync(
        "docker",
        ["exec", MONGO_CONTAINER, "mongosh", MONGO_DB, "--quiet", "--eval", js],
        { encoding: "utf8" }
    ).trim();
}

function getRedisStats() {
    const raw = redisCli("INFO", "stats");
    const hitsMatch = raw.match(/^keyspace_hits:(\d+)/m);
    const missesMatch = raw.match(/^keyspace_misses:(\d+)/m);
    return {
        hits: hitsMatch ? Number(hitsMatch[1]) : 0,
        misses: missesMatch ? Number(missesMatch[1]) : 0
    };
}

function getMongoAggregateTotal() {
    return Number(
        mongoEval("print(Number(db.serverStatus().metrics.commands.aggregate.total))")
    );
}

function summarize(times) {
    const sorted = [...times].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
    return {
        count: sorted.length,
        minMs: Number(sorted[0].toFixed(2)),
        meanMs: Number((sum / sorted.length).toFixed(2)),
        p50Ms: Number(pct(0.50).toFixed(2)),
        p95Ms: Number(pct(0.95).toFixed(2)),
        maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
        totalMs: Number(sum.toFixed(2))
    };
}

async function timedGet(url) {
    const t0 = performance.now();
    const res = await fetch(url);
    await res.arrayBuffer();
    const dt = performance.now() - t0;
    if (res.status === 429) {
        // J3-06 : la limitation de débit (60 requêtes/min par défaut) bloque la mesure.
        throw new Error("429 : limite de débit atteinte. Relever la limite le temps de la mesure :\n"
            + "  PowerShell : $env:RATE_LIMIT_MAX=1000; docker compose up -d api\n"
            + "  puis, après la mesure : Remove-Item Env:RATE_LIMIT_MAX; docker compose up -d api");
    }
    if (res.status !== 200) {
        throw new Error(`Statut HTTP inattendu (${res.status}) sur ${url}`);
    }
    return {
        ms: dt,
        cache: res.headers.get("x-cache") ?? "UNKNOWN"
    };
}

async function main() {
    const url = `${API_BASE}/sites/${SITE}/synthese`;
    const nbMesures = Number(mongoEval("print(db.measures.countDocuments())"));
    const nbHives = Number(mongoEval("print(db.hives.countDocuments())"));
    if (nbMesures < 100000) {
        throw new Error(`Jeu volumineux requis (>= 100 000 mesures), trouvé : ${nbMesures}`);
    }

    // Chauffe légère pour stabiliser les pools Node/Mongo/Redis
    await timedGet(url);

    // Série A : 100 requêtes sans cache (DEL hors chrono)
    const timesSansCache = [];
    const aggAvantA = getMongoAggregateTotal();
    for (let i = 0; i < NB_REQUETES; i++) {
        redisCli("DEL", `synthese:${SITE}`);
        const { ms, cache } = await timedGet(url);
        if (cache !== "MISS") {
            throw new Error(`Attendu X-Cache: MISS sans cache, reçu ${cache}`);
        }
        timesSansCache.push(ms);
    }
    const aggApresA = getMongoAggregateTotal();
    const statsA = summarize(timesSansCache);
    const mongoAggA = aggApresA - aggAvantA;

    // Série B : 100 requêtes avec cache (1 MISS + 99 HIT)
    redisCli("DEL", `synthese:${SITE}`);
    const redisAvantB = getRedisStats();
    const aggAvantB = getMongoAggregateTotal();
    const timesAvecCache = [];
    let hitsHeaderB = 0;
    let missesHeaderB = 0;

    for (let i = 0; i < NB_REQUETES; i++) {
        const { ms, cache } = await timedGet(url);
        timesAvecCache.push(ms);
        if (cache === "HIT") hitsHeaderB++;
        else if (cache === "MISS") missesHeaderB++;
    }

    const aggApresB = getMongoAggregateTotal();
    const redisApresB = getRedisStats();
    const statsB = summarize(timesAvecCache);
    const mongoAggB = aggApresB - aggAvantB;

    const deltaHits = redisApresB.hits - redisAvantB.hits;
    const deltaMisses = redisApresB.misses - redisAvantB.misses;
    const hitRatioPct = deltaHits + deltaMisses > 0
        ? Number(((deltaHits / (deltaHits + deltaMisses)) * 100).toFixed(2))
        : 0;

    // Série C : 10 requêtes concurrentes à froid (anti-avalanche)
    redisCli("DEL", `synthese:${SITE}`, `verrou:synthese:${SITE}`);
    const aggAvantC = getMongoAggregateTotal();
    const t0C = performance.now();
    const resultsC = await Promise.all(
        Array.from({ length: CONCURRENCE }, () => timedGet(url))
    );
    const wallMsC = Number((performance.now() - t0C).toFixed(2));
    const aggApresC = getMongoAggregateTotal();
    const mongoAggC = aggApresC - aggAvantC;
    const missC = resultsC.filter((r) => r.cache === "MISS").length;
    const hitC = resultsC.filter((r) => r.cache === "HIT").length;

    const speedup = Number((statsA.meanMs / statsB.meanMs).toFixed(2));
    const gainPct = Number((((statsA.meanMs - statsB.meanMs) / statsA.meanMs) * 100).toFixed(2));

    const rapport = {
        date: new Date().toISOString(),
        endpoint: url,
        dataset: { measures: nbMesures, hives: nbHives },
        sansCache: { ...statsA, mongoAggregations: mongoAggA },
        avecCache: {
            ...statsB,
            mongoAggregations: mongoAggB,
            xCache: { hit: hitsHeaderB, miss: missesHeaderB },
            redisInfoStats: {
                deltaHits,
                deltaMisses,
                hitRatioPct
            }
        },
        comparaison: {
            facteurAcceleration: speedup,
            gainLatencePct: gainPct,
            reductionMongoPct: Number((((mongoAggA - mongoAggB) / mongoAggA) * 100).toFixed(2))
        },
        antiAvalanche: {
            requetesConcurrentes: CONCURRENCE,
            wallMs: wallMsC,
            xCache: { miss: missC, hit: hitC },
            mongoAggregations: mongoAggC
        }
    };

    console.log(JSON.stringify(rapport, null, 2));
}

main().catch((err) => {
    console.error("Erreur benchmark :", err);
    process.exitCode = 1;
});

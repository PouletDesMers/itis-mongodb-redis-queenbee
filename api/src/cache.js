import { randomInt, randomUUID } from "node:crypto";

export const DEFAULT_TTL_SECONDS = Number(process.env.CACHE_TTL_SYNTHESE ?? 300);
export const DEFAULT_JITTER_SECONDS = Number(process.env.CACHE_TTL_JITTER ?? 30);

const LOCK_TTL_SECONDS = 10;
const LOCK_WAIT_ATTEMPTS = 25;
const LOCK_WAIT_MS = 50;

// Libération atomique du verrou par propriétaire (évite de supprimer le verrou d'une autre requête)
const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

export function cacheKeySynthese(site) {
    return `synthese:${site}`;
}

export function lockKeySynthese(site) {
    return `verrou:synthese:${site}`;
}

// Étalement des expirations pour éviter une avalanche de recalculs
export function ttlAvecJitter(base = DEFAULT_TTL_SECONDS, jitter = DEFAULT_JITTER_SECONDS) {
    if (jitter <= 0) {
        return Math.max(1, Math.round(base));
    }
    const min = Math.max(1, Math.round(base - jitter));
    const max = Math.max(min, Math.round(base + jitter));
    return randomInt(min, max + 1);
}

function attendre(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function libererVerrou(redis, lockKey, ownerToken) {
    try {
        await redis.eval(RELEASE_LOCK_LUA, {
            keys: [lockKey],
            arguments: [ownerToken]
        });
    } catch (error) {
        console.warn("Impossible de libérer le verrou Redis :", error.message);
    }
}

export async function getOrSetSynthese({
    redis,
    site,
    compute,
    ttl = DEFAULT_TTL_SECONDS,
    jitter = DEFAULT_JITTER_SECONDS
}) {
    if (!redis || !redis.isReady) {
        const value = await compute();
        return { value, cache: "BYPASS" };
    }

    const cacheKey = cacheKeySynthese(site);
    const lockKey = lockKeySynthese(site);

    try {
        const cached = await redis.get(cacheKey);
        if (cached !== null) {
            return { value: JSON.parse(cached), cache: "HIT" };
        }

        const ownerToken = randomUUID();
        const lockResult = await redis.set(lockKey, ownerToken, {
            condition: "NX",
            expiration: { type: "EX", value: LOCK_TTL_SECONDS }
        });

        if (lockResult === "OK") {
            try {
                const value = await compute();
                if (value !== null) {
                    const ttlSecondes = ttlAvecJitter(ttl, jitter);
                    await redis.set(cacheKey, JSON.stringify(value), {
                        expiration: { type: "EX", value: ttlSecondes }
                    });
                }
                return { value, cache: "MISS" };
            } finally {
                await libererVerrou(redis, lockKey, ownerToken);
            }
        }

        for (let essai = 0; essai < LOCK_WAIT_ATTEMPTS; essai++) {
            await attendre(LOCK_WAIT_MS);
            const refreshed = await redis.get(cacheKey);
            if (refreshed !== null) {
                return { value: JSON.parse(refreshed), cache: "HIT" };
            }
        }

        const value = await compute();
        return { value, cache: "MISS" };
    } catch (error) {
        console.warn("Cache Redis indisponible, repli sur MongoDB :", error.message);
        const value = await compute();
        return { value, cache: "BYPASS" };
    }
}

// Une panne Redis ne doit jamais faire échouer l'écriture MongoDB
export async function invalidateSiteSynthese(redis, site) {
    if (!redis || !redis.isReady || !site) {
        return;
    }

    try {
        await redis.del(cacheKeySynthese(site));
    } catch (error) {
        console.warn("Impossible d'invalider le cache Redis :", error.message);
    }
}

export async function calculerRapportSite(db, site) {
    const codes = await db.collection("hives").distinct("code", { site });
    if (codes.length === 0) {
        return null;
    }

    const etapes = [
        { $match: { ruche_id: { $in: codes } } },
        {
            $group: {
                _id: "$ruche_id",
                n: { $sum: 1 },
                somme_t: { $sum: "$temperature" },
                somme_h: { $sum: "$humidite" },
                somme_p: { $sum: "$poids_kg" },
                derniere_mesure: { $max: "$date" }
            }
        },
        { $lookup: { from: "hives", localField: "_id", foreignField: "code", as: "ruche" } },
        { $unwind: "$ruche" },
        {
            $group: {
                _id: "$ruche.site",
                ruches_mesurees: { $sum: 1 },
                ruches_actives: { $sum: { $cond: ["$ruche.actif", 1, 0] } },
                codes: { $push: "$_id" },
                nb_mesures: { $sum: "$n" },
                somme_t: { $sum: "$somme_t" },
                somme_h: { $sum: "$somme_h" },
                somme_p: { $sum: "$somme_p" },
                derniere_mesure: { $max: "$derniere_mesure" }
            }
        },
        {
            $lookup: {
                from: "inspections",
                let: { codes: "$codes" },
                pipeline: [
                    { $match: { $expr: { $in: ["$ruche_id", "$$codes"] } } },
                    { $group: { _id: "$etat", n: { $sum: 1 } } }
                ],
                as: "inspections"
            }
        },
        {
            $project: {
                _id: 0,
                site: "$_id",
                ruches_mesurees: 1,
                ruches_actives: 1,
                nb_mesures: 1,
                temperature_moy: { $round: [{ $divide: ["$somme_t", "$nb_mesures"] }, 2] },
                humidite_moy: { $round: [{ $divide: ["$somme_h", "$nb_mesures"] }, 1] },
                poids_moy_kg: { $round: [{ $divide: ["$somme_p", "$nb_mesures"] }, 2] },
                derniere_mesure: 1,
                inspections: {
                    $arrayToObject: {
                        $map: { input: "$inspections", in: { k: "$$this._id", v: "$$this.n" } }
                    }
                }
            }
        }
    ];

    const rows = await db.collection("measures").aggregate(etapes).toArray();
    if (rows.length > 0) {
        return rows[0];
    }

    const [ruchesActives, inspRows] = await Promise.all([
        db.collection("hives").countDocuments({ site, actif: true }),
        db.collection("inspections").aggregate([
            { $match: { ruche_id: { $in: codes } } },
            { $group: { _id: "$etat", n: { $sum: 1 } } }
        ]).toArray()
    ]);

    const inspections = {};
    for (const row of inspRows) {
        inspections[row._id] = row.n;
    }

    return {
        site,
        ruches_mesurees: 0,
        ruches_actives: ruchesActives,
        nb_mesures: 0,
        temperature_moy: null,
        humidite_moy: null,
        poids_moy_kg: null,
        derniere_mesure: null,
        inspections
    };
}

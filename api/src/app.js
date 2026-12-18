import { readFileSync } from "node:fs";
import express from "express";
import { ObjectId } from "mongodb";
import swaggerUi from "swagger-ui-express";
import { parse as parseYaml } from "yaml";
import { validateInspection, validateInspectionUpdate, isValidUuid, validateMesure } from "./validation.js";
import { controlerInspection, controlerEtat, controlerMesure, SEUILS } from "./coherence.js";
import { getOrSetSynthese, invalidateSiteSynthese, calculerRapportSite } from "./cache.js";
//routes d'authentification
import { creerRoutesAuth } from "./auth.js";
//limitation de debit
import { limiterDebit } from "./rateLimit.js";

function sameInspection(existing, requested) {
    return existing.ruche_id === requested.ruche_id
        && existing.date instanceof Date
        && existing.date.getTime() === requested.date.getTime()
        && existing.etat === requested.etat
        && JSON.stringify(existing.observations) === JSON.stringify(requested.observations);
}

// Minimisation : ni corps brut ni IP stockés
async function journaliserRejet(rejets, req, codeHttp, motif) {
    const body = req.body !== null && typeof req.body === "object" && !Array.isArray(req.body)
        ? req.body
        : {};
    const entree = {
        date: new Date(),
        route: `${req.method} ${req.route?.path ?? req.path}`,
        code_http: codeHttp,
        motif,
        champs_recus: Object.keys(body).slice(0, 20)
    };
    const clientUuid = req.params?.client_uuid ?? body.client_uuid;
    if (typeof clientUuid === "string" && clientUuid.length <= 36) {
        entree.client_uuid = clientUuid;
    }
    if (typeof body.ruche_id === "string" && body.ruche_id.length <= 50) {
        entree.ruche_id = body.ruche_id;
    }
    try {
        await rejets.insertOne(entree);
    } catch (error) {
        console.error("Journal des rejets indisponible :", error.message);
    }
}

const openapi = parseYaml(readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8"));

function parsePositiveInteger(value, fallback, maximum) {
    if (value === undefined) {
        return fallback;
    }
    if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
        return null;
    }

    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

// J3-08 - Alerte en temps réel : publication sur le canal alertes:<site> quand une
// inspection CRITIQUE est enregistrée. Les abonnés connectés à cet instant la
// reçoivent ; rien n'est stocké (publication/abonnement, pas de file durable).
// Redis n'est pas la source de vérité : si la publication échoue, l'inspection
// reste enregistrée dans MongoDB et l'API répond normalement.
export async function publierAlerte(redis, site, inspection) {
    if (!redis || !redis.isReady || !site || inspection.etat !== "critique") {
        return 0;
    }
    try {
        // Minimisation : ni auteur ni texte libre dans le message (données personnelles)
        return await redis.publish(`alertes:${site}`, JSON.stringify({
            type: "inspection_critique",
            ruche_id: inspection.ruche_id,
            site,
            date: inspection.date,
            inspection_id: inspection._id.toString()
        }));
    } catch (error) {
        console.warn("Alerte non publiée :", error.message);
        return 0;
    }
}

function serializeInspection(inspection) {
    return {
        ...inspection,
        _id: inspection._id.toString()
    };
}


const GRAVITE = { bon: 0, surveillance: 1, critique: 2 };

function plusGrave(etatA, etatB) {
    return GRAVITE[etatB] > GRAVITE[etatA] ? etatB : etatA;
}

function fusionnerObservations(serveur, client) {
    const resultat = [...serveur];
    const dejaVues = new Set(serveur.map((obs) => JSON.stringify(obs)));

    for (const obs of client) {
        const cle = JSON.stringify(obs);
        if (!dejaVues.has(cle)) {
            resultat.push(obs);
            dejaVues.add(cle);
        }
    }
    return resultat;
}


function encoderCurseur(inspection) {
    const marque = { d: inspection.date.toISOString(), id: inspection._id.toString() };
    return Buffer.from(JSON.stringify(marque)).toString("base64url");
}

function decoderCurseur(texte) {
    if (typeof texte !== "string" || texte.length > 200) {
        return null;
    }
    try {
        const marque = JSON.parse(Buffer.from(texte, "base64url").toString());
        const date = new Date(marque.d);
        if (typeof marque.d !== "string" || Number.isNaN(date.getTime())
            || typeof marque.id !== "string" || !/^[0-9a-f]{24}$/i.test(marque.id)) {
            return null;
        }
        return { date, id: new ObjectId(marque.id) };
    } catch {
        return null;
    }
}

// J3-06 (Membre 3) : MODIFIE - option limiteDebit (prefixe/max), utile aux tests
export function createApp({ db, redis = null, limiteDebit = {} }) {
    const app = express();
    const inspections = db.collection("inspections");
    const hives = db.collection("hives");
    const rejets = db.collection("rejets");
    const measures = db.collection("measures");
    const sitesRef = db.collection("sites_ref");

    async function refuserIncoherence(req, res, incoherence) {
        await journaliserRejet(rejets, req, 422, `${incoherence.regle} : ${incoherence.message}`);
        res.status(422).json({ error: incoherence.message, code: "INCOHERENT", regle: incoherence.regle });
    }

    app.disable("x-powered-by");
       app.use(limiterDebit({ redis, ...limiteDebit }));
    app.use(express.json({ limit: "100kb", strict: true }));

    app.get("/openapi.json", (req, res) => res.json(openapi));
    app.use("/docs", swaggerUi.serve, swaggerUi.setup(null, {
        customSiteTitle: "API QueenBee",
        swaggerOptions: { url: "/openapi.json", tryItOutEnabled: true }
    }));

    app.get("/health", async (req, res, next) => {
        try {
            await db.command({ ping: 1 });
            res.status(200).json({ status: "ok" });
        } catch (error) {
            next(error);
        }
    });

        // J3-04/05 (Securite API) : AJOUT - /auth/login, /auth/me, /auth/logout
    app.use("/auth", creerRoutesAuth({ db, redis }));

    app.post("/inspections", async (req, res, next) => {
        const validation = validateInspection(req.body);
        if (validation.error) {
            await journaliserRejet(rejets, req, 400, validation.error);
            res.status(400).json({ error: validation.error });
            return;
        }

        const requested = validation.value;

        try {
            const hive = await hives.findOne(
                { code: requested.ruche_id },
                { projection: { _id: 1, site: 1 } }
            );
            if (!hive) {
                await journaliserRejet(rejets, req, 404, "Ruche introuvable.");
                res.status(404).json({ error: "Ruche introuvable." });
                return;
            }

            const incoherence = controlerInspection(requested);
            if (incoherence) {
                await refuserIncoherence(req, res, incoherence);
                return;
            }

            const doublon = await inspections.findOne(
                {
                    ruche_id: requested.ruche_id,
                    date: requested.date,
                    etat: requested.etat,
                    observations: requested.observations,
                    client_uuid: { $ne: requested.client_uuid }
                },
                { projection: { _id: 1 } }
            );
            if (doublon) {
                await journaliserRejet(rejets, req, 409, "Doublon : inspection identique déjà enregistrée.");
                res.status(409).json({
                    error: "Une inspection identique (même ruche, date, état et observations) existe déjà.",
                    code: "DOUBLON",
                    existante: doublon._id.toString()
                });
                return;
            }

            const maintenant = new Date();
            const document = { ...requested, version: 1, cree_le: maintenant, modifie_le: maintenant };
            let inserted = false;

            try {
                const result = await inspections.updateOne(
                    { client_uuid: requested.client_uuid },
                    { $setOnInsert: document },
                    { upsert: true }
                );
                inserted = result.upsertedCount === 1;
            } catch (error) {
                if (error.code === 121) {
                    await journaliserRejet(rejets, req, 400, "Document refusé par le schéma MongoDB.");
                    res.status(400).json({ error: "Document refusé par le schéma MongoDB." });
                    return;
                }
                if (error.code !== 11000) {
                    throw error;
                }
            }

            const existing = await inspections.findOne({
                client_uuid: requested.client_uuid
            });

            if (!existing) {
                throw new Error("Inspection absente après écriture idempotente.");
            }

            if (!inserted && !sameInspection(existing, requested)) {
                await journaliserRejet(rejets, req, 409, "Conflit d'idempotence : client_uuid déjà utilisé.");
                res.status(409).json({
                    error: "Une inspection différente utilise déjà ce client_uuid.",
                    code: "IDEMPOTENCY_CONFLICT"
                });
                return;
            }

            if (inserted && hive.site) {
                await invalidateSiteSynthese(redis, hive.site);
                // J3-08 : seulement à la CRÉATION. Un renvoi après coupure réseau
                // (200, rejeu idempotent) ne déclenche pas une seconde alerte.
                await publierAlerte(redis, hive.site, existing);
            }

            res.status(inserted ? 201 : 200).json({
                replayed: !inserted,
                inspection: serializeInspection(existing)
            });
        } catch (error) {
            next(error);
        }
    });

    app.put("/inspections/:client_uuid", async (req, res, next) => {
        if (!isValidUuid(req.params.client_uuid)) {
            await journaliserRejet(rejets, req, 400, "client_uuid doit être un UUID valide.");
            res.status(400).json({ error: "client_uuid doit être un UUID valide." });
            return;
        }

        const validation = validateInspectionUpdate(req.body);
        if (validation.error) {
            await journaliserRejet(rejets, req, 400, validation.error);
            res.status(400).json({ error: validation.error });
            return;
        }

        const incoherence = controlerEtat(validation.value);
        if (incoherence) {
            await refuserIncoherence(req, res, incoherence);
            return;
        }

        const clientUuid = req.params.client_uuid.toLowerCase();
        const { version, etat, observations } = validation.value;

        try {
            const updated = await inspections.findOneAndUpdate(
                { client_uuid: clientUuid, version },
                {
                    $set: { etat, observations, modifie_le: new Date() },
                    $inc: { version: 1 }
                },
                { returnDocument: "after" }
            );

            if (updated) {
                const hive = await hives.findOne(
                    { code: updated.ruche_id },
                    { projection: { _id: 0, site: 1 } }
                );
                await invalidateSiteSynthese(redis, hive?.site);
                res.status(200).json({ fusion: false, inspection: serializeInspection(updated) });
                return;
            }

            for (let essai = 1; essai <= 3; essai++) {
                const current = await inspections.findOne({ client_uuid: clientUuid });

                if (!current) {
                    await journaliserRejet(rejets, req, 404, "Inspection introuvable.");
                    res.status(404).json({ error: "Inspection introuvable." });
                    return;
                }

                if (version > current.version) {
                    await journaliserRejet(rejets, req, 409, "Version inconnue du serveur.");
                    res.status(409).json({
                        error: "Version inconnue du serveur.",
                        code: "VERSION_INCONNUE",
                        version_envoyee: version,
                        version_serveur: current.version
                    });
                    return;
                }

                const etatFusionne = plusGrave(current.etat, etat);
                const observationsFusionnees = fusionnerObservations(current.observations ?? [], observations);

                if (etatFusionne === current.etat
                    && JSON.stringify(observationsFusionnees) === JSON.stringify(current.observations)) {
                    res.status(200).json({ fusion: false, replayed: true, inspection: serializeInspection(current) });
                    return;
                }

                const merged = await inspections.findOneAndUpdate(
                    { client_uuid: clientUuid, version: current.version },
                    {
                        $set: {
                            etat: etatFusionne,
                            observations: observationsFusionnees,
                            modifie_le: new Date(),
                            derniere_resolution: {
                                regle: "fusion",
                                version_client: version,
                                version_serveur: current.version,
                                le: new Date()
                            }
                        },
                        $inc: { version: 1 }
                    },
                    { returnDocument: "after" }
                );

                if (merged) {
                    const hive = await hives.findOne(
                        { code: merged.ruche_id },
                        { projection: { _id: 0, site: 1 } }
                    );
                    await invalidateSiteSynthese(redis, hive?.site);
                    res.status(200).json({ fusion: true, inspection: serializeInspection(merged) });
                    return;
                }
            }

            await journaliserRejet(rejets, req, 409, "Trop d'écritures concurrentes.");
            res.status(409).json({
                error: "Trop d'écritures concurrentes, réessayer plus tard.",
                code: "VERSION_CONFLICT"
            });
        } catch (error) {
            if (error.code === 121) {
                await journaliserRejet(rejets, req, 400, "Document refusé par le schéma MongoDB.");
                res.status(400).json({ error: "Document refusé par le schéma MongoDB." });
                return;
            }
            next(error);
        }
    });

    app.post("/mesures", async (req, res, next) => {
        const validation = validateMesure(req.body);
        if (validation.error) {
            await journaliserRejet(rejets, req, 400, validation.error);
            res.status(400).json({ error: validation.error });
            return;
        }
        const mesure = validation.value;

        try {
            const ruche = await hives.findOne(
                { code: mesure.ruche_id },
                { projection: { _id: 0, code: 1, site: 1 } }
            );
            if (!ruche) {
                await journaliserRejet(rejets, req, 404, "Ruche introuvable.");
                res.status(404).json({ error: "Ruche introuvable." });
                return;
            }

            const fenetre = SEUILS.fenetre_saut_min * 60 * 1000;
            const [site, voisines] = await Promise.all([
                sitesRef.findOne({ _id: ruche.site }),
                measures.find({
                    ruche_id: mesure.ruche_id,
                    date: {
                        $gte: new Date(mesure.date.getTime() - fenetre),
                        $lte: new Date(mesure.date.getTime() + fenetre),
                        $ne: mesure.date
                    }
                }).project({ _id: 0, date: 1, temperature: 1, poids_kg: 1 }).limit(10).toArray()
            ]);

            const incoherence = controlerMesure(mesure, { ruche, site, voisines });
            if (incoherence) {
                await refuserIncoherence(req, res, incoherence);
                return;
            }

            try {
                const { insertedId } = await measures.insertOne({ ...mesure });
                res.status(201).json({ replayed: false, mesure: { _id: insertedId.toString(), ...mesure } });
                return;
            } catch (error) {
                if (error.code === 121) {
                    await journaliserRejet(rejets, req, 400, "Document refusé par le schéma MongoDB.");
                    res.status(400).json({ error: "Document refusé par le schéma MongoDB." });
                    return;
                }
                if (error.code !== 11000) {
                    throw error;
                }
            }

            const existante = await measures.findOne({ ruche_id: mesure.ruche_id, date: mesure.date });
            const identique = existante
                && existante.temperature === mesure.temperature
                && existante.humidite === mesure.humidite
                && existante.poids_kg === mesure.poids_kg;
            if (identique) {
                res.status(200).json({ replayed: true, mesure: { ...existante, _id: existante._id.toString() } });
                return;
            }
            await journaliserRejet(rejets, req, 409, "Doublon : autre mesure pour la même ruche à la même date.");
            res.status(409).json({
                error: "Une mesure différente existe déjà pour cette ruche à cette date.",
                code: "DOUBLON"
            });
        } catch (error) {
            next(error);
        }
    });

    app.get("/inspections/:id", async (req, res, next) => {
        if (!/^[0-9a-f]{24}$/i.test(req.params.id)) {
            res.status(400).json({ error: "L'identifiant doit être un ObjectId valide." });
            return;
        }

        try {
            const inspection = await inspections.findOne({
                _id: new ObjectId(req.params.id)
            });

            if (!inspection) {
                res.status(404).json({ error: "Inspection introuvable." });
                return;
            }

            res.status(200).json({ inspection: serializeInspection(inspection) });
        } catch (error) {
            next(error);
        }
    });

    app.get("/ruches/:id/inspections", async (req, res, next) => {
        const page = parsePositiveInteger(req.query.page, 1, 1000000);
        const limit = parsePositiveInteger(req.query.limit, 20, 100);
        if (page === null || limit === null) {
            res.status(400).json({
                error: "page doit être un entier positif et limit doit être compris entre 1 et 100."
            });
            return;
        }

        const modeCurseur = req.query.cursor !== undefined;
        if (modeCurseur && req.query.page !== undefined) {
            res.status(400).json({ error: "Utiliser cursor ou page, pas les deux." });
            return;
        }
        const curseur = modeCurseur ? decoderCurseur(req.query.cursor) : null;
        if (modeCurseur && !curseur) {
            res.status(400).json({ error: "cursor invalide." });
            return;
        }

        try {
            const hive = await hives.findOne(
                { code: req.params.id },
                { projection: { _id: 1 } }
            );
            if (!hive) {
                res.status(404).json({ error: "Ruche introuvable." });
                return;
            }

            const filter = { ruche_id: req.params.id };

            if (curseur) {
                filter.$or = [
                    { date: { $lt: curseur.date } },
                    { date: curseur.date, _id: { $lt: curseur.id } }
                ];
            }

            // limit + 1 pour détecter une page suivante sans countDocuments
            const lus = await inspections.find(filter)
                .sort({ date: -1, _id: -1 })
                .skip(curseur ? 0 : (page - 1) * limit)
                .limit(limit + 1)
                .toArray();
            const items = lus.slice(0, limit);
            const nextCursor = lus.length > limit ? encoderCurseur(items[items.length - 1]) : null;

            if (curseur) {
                res.status(200).json({
                    items: items.map(serializeInspection),
                    pagination: { limit, nextCursor }
                });
                return;
            }

            const total = await inspections.countDocuments({ ruche_id: req.params.id });
            const totalPages = Math.ceil(total / limit);

            res.status(200).json({
                items: items.map(serializeInspection),
                pagination: {
                    page,
                    limit,
                    total,
                    totalPages,
                    nextPage: page < totalPages ? page + 1 : null,
                    nextCursor
                }
            });
        } catch (error) {
            next(error);
        }
    });

    app.get("/sites/:site/synthese", async (req, res, next) => {
        const site = req.params.site;
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(site)) {
            res.status(400).json({ error: "Nom de site invalide." });
            return;
        }

        try {
            const { value, cache } = await getOrSetSynthese({
                redis,
                site,
                compute: () => calculerRapportSite(db, site)
            });

            if (!value) {
                res.status(404).json({ error: "Site introuvable." });
                return;
            }

            res.set("X-Cache", cache);
            res.status(200).json({ cache, synthese: value });
        } catch (error) {
            next(error);
        }
    });

    app.use((req, res) => {
        res.status(404).json({ error: "Route introuvable." });
    });

    app.use((error, req, res, next) => {
        if (res.headersSent) {
            next(error);
            return;
        }

        if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
            res.status(400).json({ error: "Corps JSON invalide ou trop volumineux." });
            return;
        }

        console.error(error);
        res.status(500).json({ error: "Erreur interne du serveur." });
    });

    return app;
}

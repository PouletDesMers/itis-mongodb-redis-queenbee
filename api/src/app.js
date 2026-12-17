import express from "express";
import { ObjectId } from "mongodb";
import { validateInspection } from "./validation.js";

function sameInspection(existing, requested) {
    return existing.ruche_id === requested.ruche_id
        && existing.date instanceof Date
        && existing.date.getTime() === requested.date.getTime()
        && existing.etat === requested.etat
        && JSON.stringify(existing.observations) === JSON.stringify(requested.observations);
}

// J2-09 - Journal des documents refusés.
// Minimisation : on ne garde ni le corps brut (une note peut contenir des
// informations personnelles), ni l'adresse IP ; seulement le motif, la route,
// les identifiants techniques s'ils sont bien formés et la liste des champs reçus.
// La collection a un index TTL (90 jours) créé au démarrage du serveur.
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
    if (typeof body.client_uuid === "string" && body.client_uuid.length <= 36) {
        entree.client_uuid = body.client_uuid;
    }
    if (typeof body.ruche_id === "string" && body.ruche_id.length <= 50) {
        entree.ruche_id = body.ruche_id;
    }
    try {
        await rejets.insertOne(entree);
    } catch (error) {
        // Le journal ne doit jamais faire échouer la réponse au client.
        console.error("Journal des rejets indisponible :", error.message);
    }
}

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

function serializeInspection(inspection) {
    return {
        ...inspection,
        _id: inspection._id.toString()
    };
}

export function createApp({ db }) {
    const app = express();
    const inspections = db.collection("inspections");
    const hives = db.collection("hives");
    const rejets = db.collection("rejets");

    app.disable("x-powered-by");
    app.use(express.json({ limit: "100kb", strict: true }));

    app.get("/health", async (req, res, next) => {
        try {
            await db.command({ ping: 1 });
            res.status(200).json({ status: "ok" });
        } catch (error) {
            next(error);
        }
    });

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
                { projection: { _id: 1 } }
            );
            if (!hive) {
                await journaliserRejet(rejets, req, 404, "Ruche introuvable.");
                res.status(404).json({ error: "Ruche introuvable." });
                return;
            }

            // J2-09 - Champs de traçabilité, posés une seule fois à la création.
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
                    // Refus par le schéma JSON de la collection (J2-03).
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

            res.status(inserted ? 201 : 200).json({
                replayed: !inserted,
                inspection: serializeInspection(existing)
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
            const [total, items] = await Promise.all([
                inspections.countDocuments(filter),
                inspections.find(filter)
                    .sort({ date: -1, _id: -1 })
                    .skip((page - 1) * limit)
                    .limit(limit)
                    .toArray()
            ]);
            const totalPages = Math.ceil(total / limit);

            res.status(200).json({
                items: items.map(serializeInspection),
                pagination: {
                    page,
                    limit,
                    total,
                    totalPages,
                    nextPage: page < totalPages ? page + 1 : null
                }
            });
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

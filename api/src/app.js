import { readFileSync } from "node:fs";
import express from "express";
import { ObjectId } from "mongodb";
import swaggerUi from "swagger-ui-express";
import { parse as parseYaml } from "yaml";
// J2-06 (Membre 3) : ajout de validateInspectionUpdate et isValidUuid
import { validateInspection, validateInspectionUpdate, isValidUuid, validateMesure } from "./validation.js";
// Contrôles de cohérence métier (422) : la donnée est bien formée, mais est-elle possible ?
import { controlerInspection, controlerEtat, controlerMesure, SEUILS } from "./coherence.js";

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
    // PUT /inspections/:client_uuid : l'identifiant est dans l'URL, pas dans le corps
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
        // Le journal ne doit jamais faire échouer la réponse au client.
        console.error("Journal des rejets indisponible :", error.message);
    }
}

// Documentation OpenAPI (Swagger), lue une fois au chargement du module.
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

function serializeInspection(inspection) {
    return {
        ...inspection,
        _id: inspection._id.toString()
    };
}

// J2-06 (Membre 3 - Perfs & Sync) : AJOUT - regle de resolution des conflits
// Regle choisie : FUSION DES OBSERVATIONS

const GRAVITE = { bon: 0, surveillance: 1, critique: 2 };

// Renvoie l'etat le plus grave des deux
function plusGrave(etatA, etatB) {
    return GRAVITE[etatB] > GRAVITE[etatA] ? etatB : etatA;
}

// Union des observations 
// celles du client qui n'existent pas deja 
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


// J2-07 (Membre 3 - Perfs & Sync) : AJOUT - curseur de pagination
// Curseur = (date, _id) du dernier element de la page, encode en base64url :
// le client le renvoie tel quel, sans le construire.
function encoderCurseur(inspection) {
    const marque = { d: inspection.date.toISOString(), id: inspection._id.toString() };
    return Buffer.from(JSON.stringify(marque)).toString("base64url");
}

// Renvoie { date, id } ou null si le curseur est invalide (jamais d'exception)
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

export function createApp({ db }) {
    const app = express();
    const inspections = db.collection("inspections");
    const hives = db.collection("hives");
    const rejets = db.collection("rejets");
    const measures = db.collection("measures");
    const sitesRef = db.collection("sites_ref");

    // Donnée bien formée mais impossible dans son contexte : 422, règle nommée, journalisée.
    async function refuserIncoherence(req, res, incoherence) {
        await journaliserRejet(rejets, req, 422, `${incoherence.regle} : ${incoherence.message}`);
        res.status(422).json({ error: incoherence.message, code: "INCOHERENT", regle: incoherence.regle });
    }

    app.disable("x-powered-by");
    app.use(express.json({ limit: "100kb", strict: true }));

    // Swagger UI : http://127.0.0.1:3000/docs (contrat brut : /openapi.json)
    app.get("/openapi.json", (req, res) => res.json(openapi));
    // La page Swagger charge le contrat depuis /openapi.json au lieu de l'embarquer :
    // swagger-ui-express insère le document avec String.replace, qui interprète
    // les séquences $` $' $& du texte et rendait la page blanche.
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

            // Cohérence : date possible, état compatible avec le varroa
            const incoherence = controlerInspection(requested);
            if (incoherence) {
                await refuserIncoherence(req, res, incoherence);
                return;
            }

            // Doublon de contenu : même ruche, même date, même état, mêmes observations,
            // mais un autre client_uuid (application réinstallée, saisie recopiée...).
            // Le même client_uuid, lui, est un rejeu idempotent traité plus bas.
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

    // J2-06 (Membre 3 - Perfs & Sync) : AJOUT - modification hors connexion
    // PUT /inspections/:client_uuid   corps : { version, etat, observations }
    // Verrouillage optimiste + resolution des conflits par FUSION.
    app.put("/inspections/:client_uuid", async (req, res, next) => {
        // 1. L'UUID de l'URL doit etre valide
        if (!isValidUuid(req.params.client_uuid)) {
            await journaliserRejet(rejets, req, 400, "client_uuid doit être un UUID valide.");
            res.status(400).json({ error: "client_uuid doit être un UUID valide." });
            return;
        }

        // 2. Le corps doit etre valide (etape 2a)
        const validation = validateInspectionUpdate(req.body);
        if (validation.error) {
            await journaliserRejet(rejets, req, 400, validation.error);
            res.status(400).json({ error: validation.error });
            return;
        }

        // Cohérence : l'état envoyé doit être compatible avec les observations envoyées
        const incoherence = controlerEtat(validation.value);
        if (incoherence) {
            await refuserIncoherence(req, res, incoherence);
            return;
        }

        const clientUuid = req.params.client_uuid.toLowerCase();
        const { version, etat, observations } = validation.value;

        try {
            // 3. Tentative directe : la base est-elle toujours dans la version du client ?
            const updated = await inspections.findOneAndUpdate(
                { client_uuid: clientUuid, version },
                {
                    $set: { etat, observations, modifie_le: new Date() },
                    $inc: { version: 1 }
                },
                { returnDocument: "after" }
            );

            // 4. Succes direct : pas de conflit
            if (updated) {
                res.status(200).json({ fusion: false, inspection: serializeInspection(updated) });
                return;
            }

            // 5. CONFLIT detecte -> resolution par FUSION 
            for (let essai = 1; essai <= 3; essai++) {
                const current = await inspections.findOne({ client_uuid: clientUuid });

                // 5a. L'inspection n'existe pas
                if (!current) {
                    await journaliserRejet(rejets, req, 404, "Inspection introuvable.");
                    res.status(404).json({ error: "Inspection introuvable." });
                    return;
                }

                // 5b. Version annoncee impossible 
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

                // 5c. Calcul de la fusion
                const etatFusionne = plusGrave(current.etat, etat);
                const observationsFusionnees = fusionnerObservations(current.observations ?? [], observations);

                // 5d. Rejeu : la fusion n'apporte rien de nouveau -> pas d'ecriture
                if (etatFusionne === current.etat
                    && JSON.stringify(observationsFusionnees) === JSON.stringify(current.observations)) {
                    res.status(200).json({ fusion: false, replayed: true, inspection: serializeInspection(current) });
                    return;
                }

                // 5e. Ecriture de la fusion, protegee elle aussi par la version lue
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
                    res.status(200).json({ fusion: true, inspection: serializeInspection(merged) });
                    return;
                }
                // sinon : quelqu'un a ecrit pendant la fusion -> on recommence
            }

            // 6. Trop d'ecritures concurrentes : le client devra reessayer
            await journaliserRejet(rejets, req, 409, "Trop d'écritures concurrentes.");
            res.status(409).json({
                error: "Trop d'écritures concurrentes, réessayer plus tard.",
                code: "VERSION_CONFLICT"
            });
        } catch (error) {
            // Dernier rempart : le $jsonSchema de MongoDB refuse la modification
            if (error.code === 121) {
                await journaliserRejet(rejets, req, 400, "Document refusé par le schéma MongoDB.");
                res.status(400).json({ error: "Document refusé par le schéma MongoDB." });
                return;
            }
            next(error);
        }
    });

    // Contrôle de cohérence - réception d'une mesure capteur.
    // 400 : mal formée · 404 : ruche inconnue · 422 : impossible dans son contexte
    // 409 : doublon (même ruche, même date, autres valeurs) · 200 : rejeu identique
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

            // Contexte : référentiel climatique du site, mesures de la ruche à moins d'une heure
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

            // Index unique { ruche_id, date } : une mesure existe déjà à cet instant
            const existante = await measures.findOne({ ruche_id: mesure.ruche_id, date: mesure.date });
            const identique = existante
                && existante.temperature === mesure.temperature
                && existante.humidite === mesure.humidite
                && existante.poids_kg === mesure.poids_kg;
            if (identique) {
                // Le capteur a renvoyé la même mesure (coupure réseau) : rien n'est dupliqué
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

    // J2-07 (Membre 3 - Perfs & Sync) : MODIFIE - pagination par curseur
    //   ?cursor=...  -> page suivante apres le marque-page (date, _id)
    //   ?page=N      -> ancien mode skip, garde pour compatibilite (J2-05)
    // Index utilise : { ruche_id: 1, date: -1, _id: -1 } (cree dans server.js)
    app.get("/ruches/:id/inspections", async (req, res, next) => {
        const page = parsePositiveInteger(req.query.page, 1, 1000000);
        const limit = parsePositiveInteger(req.query.limit, 20, 100);
        if (page === null || limit === null) {
            res.status(400).json({
                error: "page doit être un entier positif et limit doit être compris entre 1 et 100."
            });
            return;
        }

        // J2-07 : un seul mode a la fois, et un curseur valide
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

            // J2-07 : mode curseur -> elements strictement apres le marque-page
            if (curseur) {
                filter.$or = [
                    { date: { $lt: curseur.date } },
                    { date: curseur.date, _id: { $lt: curseur.id } }
                ];
            }

            // J2-07 : on lit limit + 1 elements pour savoir s'il existe une suite
            const lus = await inspections.find(filter)
                .sort({ date: -1, _id: -1 })
                .skip(curseur ? 0 : (page - 1) * limit)
                .limit(limit + 1)
                .toArray();
            const items = lus.slice(0, limit);
            const nextCursor = lus.length > limit ? encoderCurseur(items[items.length - 1]) : null;

            // J2-07 : mode curseur -> pas de countDocuments (couteux), pas de skip
            if (curseur) {
                res.status(200).json({
                    items: items.map(serializeInspection),
                    pagination: { limit, nextCursor }
                });
                return;
            }

            // Mode page (J2-05) : reponse inchangee + nextCursor pour passer au curseur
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

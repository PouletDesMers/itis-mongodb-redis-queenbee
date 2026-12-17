// Identifiant pseudonyme de l'auteur (jamais un nom ou un e-mail : minimisation).
// En J3-04 il sera pris dans la session au lieu du corps de la requête.
const AUTEUR_PATTERN = /^u-[0-9a-z]{1,32}$/;
export const ORIGINES = ["app_terrain", "api"];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasUnsafeKeys(value) {
    const pending = [value];

    while (pending.length > 0) {
        const current = pending.pop();
        if (current === null || typeof current !== "object") {
            continue;
        }

        for (const [key, child] of Object.entries(current)) {
            if (key.startsWith("$") || key.includes(".")) {
                return true;
            }
            pending.push(child);
        }
    }

    return false;
}

function hasOnlyKeys(value, allowedKeys) {
    return Object.keys(value).every((key) => allowedKeys.includes(key));
}

function validateObservation(observation, index) {
    if (!isRecord(observation) || typeof observation.type !== "string") {
        return { error: `observations[${index}] doit avoir un type valide.` };
    }

    if (observation.type === "couvain") {
        if (!hasOnlyKeys(observation, ["type", "etat"])
            || typeof observation.etat !== "string"
            || observation.etat.trim().length === 0
            || observation.etat.length > 100) {
            return { error: `observations[${index}] doit contenir un etat de couvain valide.` };
        }
        return { value: { type: "couvain", etat: observation.etat.trim() } };
    }

    if (observation.type === "varroa") {
        const allowed = ["type", "niveau", "photos"];
        if (!hasOnlyKeys(observation, allowed)
            || !Number.isInteger(observation.niveau)
            || observation.niveau < 0
            || observation.niveau > 10
            || (observation.photos !== undefined
                && (!Array.isArray(observation.photos)
                    || observation.photos.length > 20
                    || observation.photos.some((photo) =>
                        typeof photo !== "string" || photo.trim().length === 0 || photo.length > 255)))) {
            return { error: `observations[${index}] doit contenir un niveau varroa entre 0 et 10.` };
        }

        const value = { type: "varroa", niveau: observation.niveau };
        if (observation.photos !== undefined) {
            value.photos = observation.photos.map((photo) => photo.trim());
        }
        return { value };
    }

    if (observation.type === "note") {
        if (!hasOnlyKeys(observation, ["type", "texte"])
            || typeof observation.texte !== "string"
            || observation.texte.trim().length === 0
            || observation.texte.length > 2000) {
            return { error: `observations[${index}] doit contenir un texte valide.` };
        }
        return { value: { type: "note", texte: observation.texte.trim() } };
    }

    return { error: `observations[${index}].type doit être couvain, varroa ou note.` };
}

export function validateInspection(body) {
    if (!isRecord(body)) {
        return { error: "Le corps de la requête doit être un objet JSON." };
    }

    if (hasUnsafeKeys(body)) {
        return { error: "Les clés commençant par $ ou contenant un point sont interdites." };
    }

    if (!hasOnlyKeys(body, ["client_uuid", "ruche_id", "date", "etat", "observations", "auteur", "origine"])) {
        return { error: "Le corps contient un champ non autorisé." };
    }

    if (typeof body.client_uuid !== "string" || !UUID_PATTERN.test(body.client_uuid)) {
        return { error: "client_uuid doit être un UUID valide." };
    }

    if (typeof body.ruche_id !== "string"
        || body.ruche_id.trim().length === 0
        || body.ruche_id.length > 50) {
        return { error: "ruche_id doit être une chaîne non vide." };
    }

    if (typeof body.date !== "string" || Number.isNaN(Date.parse(body.date))) {
        return { error: "date doit être une date ISO valide." };
    }

    if (!["bon", "surveillance", "critique"].includes(body.etat)) {
        return { error: "etat doit être bon, surveillance ou critique." };
    }

    if (body.auteur !== undefined
        && (typeof body.auteur !== "string" || !AUTEUR_PATTERN.test(body.auteur))) {
        return { error: "auteur doit être un identifiant pseudonyme de la forme u-xxxx." };
    }

    if (body.origine !== undefined && !ORIGINES.includes(body.origine)) {
        return { error: `origine doit valoir ${ORIGINES.join(" ou ")}.` };
    }

    if (!Array.isArray(body.observations) || body.observations.length > 50) {
        return { error: "observations doit être un tableau de 0 à 50 éléments." };
    }

    const observations = [];
    for (let index = 0; index < body.observations.length; index++) {
        const result = validateObservation(body.observations[index], index);
        if (result.error) {
            return result;
        }
        observations.push(result.value);
    }

    return {
        value: {
            client_uuid: body.client_uuid.toLowerCase(),
            ruche_id: body.ruche_id.trim(),
            date: new Date(body.date),
            etat: body.etat,
            observations,
            auteur: body.auteur ?? "u-anonyme",
            origine: body.origine ?? "api"
        }
    };
}

// Exportee pour verifier le :client_uuid de l'URL dans app.js
export function isValidUuid(value) {
    return typeof value === "string" && UUID_PATTERN.test(value);
}

export function validateInspectionUpdate(body) {
    // 1. Le corps doit etre un objet JSON (pas un tableau, pas null)
    if (!isRecord(body)) {
        return { error: "Le corps de la requête doit être un objet JSON." };
    }

    // 2. Protection contre l'injection d'operateurs (J2-04) : { "$ne": ... }
    if (hasUnsafeKeys(body)) {
        return { error: "Les clés commençant par $ ou contenant un point sont interdites." };
    }

    // 3. Liste blanche : seuls ces 3 champs sont modifiables.
    //    ruche_id / date / client_uuid sont refuses -> on ne deplace pas une inspection.
    if (!hasOnlyKeys(body, ["version", "etat", "observations"])) {
        return { error: "Le corps contient un champ non autorisé." };
    }

    // 4. version = la version de depart du client (verrouillage optimiste).
    //    Entier >= 1 car toute inspection est creee en version 1.
    if (!Number.isInteger(body.version) || body.version < 1) {
        return { error: "version doit être un entier supérieur ou égal à 1." };
    }

    // 5. etat : valeurs autorisees uniquement
    if (!["bon", "surveillance", "critique"].includes(body.etat)) {
        return { error: "etat doit être bon, surveillance ou critique." };
    }

    // 6. observations : tableau de 0 a 50 elements,
    //    chacun valide ET nettoye par validateObservation (reutilisee)
    if (!Array.isArray(body.observations) || body.observations.length > 50) {
        return { error: "observations doit être un tableau de 0 à 50 éléments." };
    }

    const observations = [];
    for (let index = 0; index < body.observations.length; index++) {
        const result = validateObservation(body.observations[index], index);
        if (result.error) {
            return result;
        }
        observations.push(result.value);
    }

    // Valeur propre renvoyee a la route PUT
    return {
        value: {
            version: body.version,
            etat: body.etat,
            observations
        }
    };
}
// Mesure capteur (POST /mesures) : contrôle de FORME uniquement.
// La plausibilité (site, mois, mesures voisines) est vérifiée dans coherence.js.
const RUCHE_PATTERN = /^RU-[0-9]{4}$/;

function nombre(value) {
    return typeof value === "number" && Number.isFinite(value);
}

export function validateMesure(body) {
    if (!isRecord(body)) {
        return { error: "Le corps de la requête doit être un objet JSON." };
    }
    if (hasUnsafeKeys(body)) {
        return { error: "Les clés commençant par $ ou contenant un point sont interdites." };
    }
    if (!hasOnlyKeys(body, ["ruche_id", "date", "temperature", "humidite", "poids_kg"])) {
        return { error: "Le corps contient un champ non autorisé." };
    }
    if (typeof body.ruche_id !== "string" || !RUCHE_PATTERN.test(body.ruche_id)) {
        return { error: "ruche_id doit être un code de ruche de la forme RU-0000." };
    }
    if (typeof body.date !== "string" || Number.isNaN(Date.parse(body.date))) {
        return { error: "date doit être une date ISO valide." };
    }
    if (!nombre(body.temperature)) {
        return { error: "temperature doit être un nombre (°C)." };
    }
    if (!nombre(body.humidite) || body.humidite < 0 || body.humidite > 100) {
        return { error: "humidite doit être un nombre entre 0 et 100 (%)." };
    }
    if (!nombre(body.poids_kg) || body.poids_kg <= 0) {
        return { error: "poids_kg doit être un nombre strictement positif." };
    }
    return {
        value: {
            ruche_id: body.ruche_id,
            date: new Date(body.date),
            temperature: body.temperature,
            humidite: body.humidite,
            poids_kg: body.poids_kg
        }
    };
}

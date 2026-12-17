// Contrôles de COHÉRENCE métier.
//
// validation.js vérifie qu'une donnée est bien formée (types, champs, bornes
// absolues) : sinon 400. Ici on vérifie qu'elle est POSSIBLE dans son contexte :
// à cet endroit, à cette période, pour cette ruche, par rapport à la mesure
// précédente. Sinon 422 (requête comprise, mais contenu incohérent), avec le
// nom de la règle enfreinte pour que l'application terrain l'affiche.
//
// Fonctions pures (pas d'accès à la base) : l'appelant leur donne la ruche,
// le référentiel du site et les mesures voisines. Elles sont testables seules.

export const SEUILS = {
    tolerance_futur_min: 5,          // décalage d'horloge toléré entre téléphone/capteur et serveur
    anciennete_max_inspection_j: 365, // une saisie hors connexion n'attend pas plus d'un an
    anciennete_max_mesure_j: 30,     // un capteur ne garde pas plus de 30 jours en mémoire
    fenetre_saut_min: 60,            // deux mesures à moins d'une heure d'écart...
    saut_temperature_max: 10,        // ...ne peuvent pas différer de plus de 10 °C
    saut_poids_max_kg: 20,           // ...ni de plus de 20 kg (une récolte retire moins)
    poids_min_kg: 5,                 // le corps de ruche vide pèse déjà environ 5 kg
    poids_max_kg: 150,
    varroa_alerte: 7                 // à partir de 7/10, l'état ne peut pas être « bon »
};

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet",
    "août", "septembre", "octobre", "novembre", "décembre"];

const MINUTE = 60 * 1000;
const JOUR = 24 * 60 * MINUTE;

function incoherent(regle, message) {
    return { regle, message };
}

function controlerDate(date, ancienneteMaxJours, maintenant) {
    if (date.getTime() > maintenant.getTime() + SEUILS.tolerance_futur_min * MINUTE) {
        return incoherent("DATE_FUTURE", "La date est dans le futur.");
    }
    if (date.getTime() < maintenant.getTime() - ancienneteMaxJours * JOUR) {
        return incoherent("DATE_TROP_ANCIENNE",
            `La date a plus de ${ancienneteMaxJours} jours : saisie trop ancienne pour être synchronisée.`);
    }
    return null;
}

function arrondi(x) {
    return Math.round(x * 10) / 10;
}

/**
 * Inspection bien formée (sortie de validateInspection) : est-elle possible ?
 * @returns {{regle: string, message: string} | null}
 */
// Une ruche « actif: false » n'est PAS refusée : dans le jeu de données, c'est une
// ruche en maintenance (RU-0202, tag « maintenance »), qu'on inspecte justement
// et dont les capteurs continuent d'émettre.
export function controlerInspection(inspection, maintenant = new Date()) {
    const date = controlerDate(inspection.date, SEUILS.anciennete_max_inspection_j, maintenant);
    if (date) {
        return date;
    }
    return controlerEtat(inspection);
}

/**
 * L'état déclaré doit être compatible avec les observations :
 * un varroa à 8/10 dans une ruche déclarée « bon » est contradictoire.
 */
export function controlerEtat({ etat, observations }) {
    const varroaMax = Math.max(-1, ...observations
        .filter((obs) => obs.type === "varroa")
        .map((obs) => obs.niveau));
    if (etat === "bon" && varroaMax >= SEUILS.varroa_alerte) {
        return incoherent("VARROA_INCOHERENT",
            `Un niveau varroa de ${varroaMax}/10 ne peut pas être déclaré « bon » (seuil d'alerte : ${SEUILS.varroa_alerte}).`);
    }
    return null;
}

/**
 * Mesure capteur bien formée (sortie de validateMesure) : est-elle possible ?
 * @param mesure     { ruche_id, date, temperature, humidite, poids_kg }
 * @param ruche      document hives
 * @param site       document sites_ref du site de la ruche (ou null)
 * @param voisines   mesures de la même ruche à moins d'une heure (avant et après)
 */
export function controlerMesure(mesure, { ruche, site, voisines = [], maintenant = new Date() }) {
    if (!site) {
        return incoherent("SITE_SANS_REFERENTIEL",
            `Le site « ${ruche.site} » n'a pas de référentiel climatique : la mesure ne peut pas être contrôlée.`);
    }

    const date = controlerDate(mesure.date, SEUILS.anciennete_max_mesure_j, maintenant);
    if (date) {
        return date;
    }

    // Température : plausible pour CE site et CE mois de l'année
    const mois = mesure.date.getUTCMonth();
    const minimum = site.temperature_min_par_mois[mois];
    if (mesure.temperature < minimum) {
        return incoherent("TEMPERATURE_IMPOSSIBLE",
            `${mesure.temperature} °C est impossible dans une ruche de ${site._id} (${site.pays}) en ${MOIS[mois]} : `
            + `minimum plausible ${minimum} °C.`);
    }
    if (mesure.temperature > site.temperature_max_ruche) {
        return incoherent("TEMPERATURE_IMPOSSIBLE",
            `${mesure.temperature} °C est impossible dans une ruche vivante : maximum plausible ${site.temperature_max_ruche} °C.`);
    }

    if (mesure.poids_kg < SEUILS.poids_min_kg || mesure.poids_kg > SEUILS.poids_max_kg) {
        return incoherent("POIDS_IMPOSSIBLE",
            `Une ruche pèse entre ${SEUILS.poids_min_kg} et ${SEUILS.poids_max_kg} kg (reçu : ${mesure.poids_kg} kg).`);
    }

    // Continuité : pas de saut physique impossible avec les mesures voisines
    for (const voisine of voisines) {
        const ecartMin = Math.abs(voisine.date.getTime() - mesure.date.getTime()) / MINUTE;
        if (ecartMin > SEUILS.fenetre_saut_min) {
            continue;
        }
        const deltaT = Math.abs(voisine.temperature - mesure.temperature);
        if (deltaT > SEUILS.saut_temperature_max) {
            return incoherent("SAUT_TEMPERATURE",
                `Écart de ${arrondi(deltaT)} °C en ${Math.round(ecartMin)} min avec la mesure du ${voisine.date.toISOString()} `
                + `(maximum ${SEUILS.saut_temperature_max} °C en ${SEUILS.fenetre_saut_min} min) : capteur défaillant ?`);
        }
        const deltaP = Math.abs(voisine.poids_kg - mesure.poids_kg);
        if (deltaP > SEUILS.saut_poids_max_kg) {
            return incoherent("SAUT_POIDS",
                `Écart de ${arrondi(deltaP)} kg en ${Math.round(ecartMin)} min avec la mesure du ${voisine.date.toISOString()} `
                + `(maximum ${SEUILS.saut_poids_max_kg} kg en ${SEUILS.fenetre_saut_min} min).`);
        }
    }

    return null;
}

// J2-03 - Schéma JSON de la collection measures (un document = une mesure capteur).
// Bornes plausibles : on rejette les valeurs physiquement impossibles ou les
// erreurs de capteur, pas les valeurs simplement anormales (une ruche à 40 °C
// est anormale mais réelle : c'est justement ce qu'on veut détecter).
const measuresSchema = {
    $jsonSchema: {
        bsonType: "object",
        title: "Mesure capteur QueenBee",
        required: ["ruche_id", "date", "temperature", "humidite", "poids_kg"],
        properties: {
            _id: { bsonType: "objectId" },
            ruche_id: {
                bsonType: "string",
                pattern: "^RU-[0-9]{4}$",
                description: "Code de la ruche (hives.code), ex. RU-0142"
            },
            date: {
                bsonType: "date",
                description: "Horodatage BSON Date (jamais une chaîne)"
            },
            // Bornes absolues pour TOUS les sites QueenBee (Afrique de l'Ouest et
            // centrale, climat tropical) : aucune ruche n'y descend à 0 °C, et la cire
            // fond vers 60 °C. Le contrôle fin (site + mois) est fait par l'API avec
            // le référentiel sites_ref (mongo/referentiel_sites.js).
            temperature: {
                bsonType: ["double", "int", "long", "decimal"],
                minimum: 0,
                maximum: 60,
                description: "Température interne en °C, entre 0 et 60"
            },
            humidite: {
                bsonType: ["double", "int", "long", "decimal"],
                minimum: 0,
                maximum: 100,
                description: "Humidité relative en %, entre 0 et 100"
            },
            poids_kg: {
                bsonType: ["double", "int", "long", "decimal"],
                minimum: 0,
                exclusiveMinimum: true,
                maximum: 200,
                description: "Poids de la ruche en kg, strictement positif (200 kg max)"
            }
        }
    }
};

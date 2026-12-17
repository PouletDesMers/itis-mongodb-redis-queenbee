// Contrôle de cohérence - Schéma JSON de la collection hives (une ruche).
// Dernier rempart quand une ruche est ajoutée par un script ou un import :
// code au bon format (unicité : index code_unique), site renseigné, statut
// booléen, position GeoJSON avec longitude puis latitude dans leurs bornes.
// La cohérence fine (position à moins de 25 km du centre de son site) est
// vérifiée par l'audit mongo/controle_coherence.js.
const hivesSchema = {
    $jsonSchema: {
        bsonType: "object",
        title: "Ruche QueenBee",
        required: ["code", "site", "actif", "position"],
        properties: {
            _id: { bsonType: "objectId" },
            code: { bsonType: "string", pattern: "^RU-[0-9]{4}$" },
            site: { bsonType: "string", minLength: 1, maxLength: 50 },
            espece: { bsonType: "string", maxLength: 100 },
            actif: { bsonType: "bool" },
            tags: { bsonType: "array", maxItems: 20, items: { bsonType: "string", maxLength: 50 } },
            position: {
                bsonType: "object",
                required: ["type", "coordinates"],
                properties: {
                    type: { enum: ["Point"] },
                    coordinates: {
                        bsonType: "array",
                        minItems: 2,
                        maxItems: 2,
                        // GeoJSON : [longitude, latitude], dans cet ordre
                        items: [
                            { bsonType: ["double", "int", "long", "decimal"], minimum: -180, maximum: 180 },
                            { bsonType: ["double", "int", "long", "decimal"], minimum: -90, maximum: 90 }
                        ]
                    }
                }
            },
            derniere_maintenance: { bsonType: ["date", "null"] }   // null = jamais entretenue (J1-04)
        }
    }
};

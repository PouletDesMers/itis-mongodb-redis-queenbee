// J2-03 - Schéma JSON de la collection inspections.
// Les observations sont imbriquées (J1-05) ; chaque type a ses propres champs.
// Les champs ajoutés par l'API (client_uuid, version) et les champs de traçabilité
// (J2-09) sont typés ici mais restent facultatifs : les inspections antérieures
// à J2 ne les ont pas, et additionalProperties n'est pas fermé à la racine pour
// laisser J2-06 faire évoluer le document.
const inspectionsSchema = {
    $jsonSchema: {
        bsonType: "object",
        title: "Inspection de terrain QueenBee",
        required: ["ruche_id", "date", "etat", "observations"],
        properties: {
            _id: { bsonType: "objectId" },
            ruche_id: { bsonType: "string", pattern: "^RU-[0-9]{4}$" },
            date: { bsonType: "date" },
            etat: { enum: ["bon", "surveillance", "critique"] },
            observations: {
                bsonType: "array",
                maxItems: 50,
                items: {
                    bsonType: "object",
                    required: ["type"],
                    properties: {
                        type: { enum: ["couvain", "varroa", "note"] },
                        etat: { bsonType: "string", maxLength: 100 },
                        niveau: { bsonType: ["int", "long", "double"], minimum: 0, maximum: 10 },
                        photos: {
                            bsonType: "array",
                            maxItems: 20,
                            items: { bsonType: "string", maxLength: 255 }
                        },
                        texte: { bsonType: "string", maxLength: 2000 }
                    },
                    additionalProperties: false
                }
            },
            // Saisie hors connexion (API J2-05 / J2-06)
            client_uuid: { bsonType: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
            version: { bsonType: ["int", "long"], minimum: 1 },
            // Traçabilité (J2-09)
            auteur: { bsonType: "string", pattern: "^u-[0-9a-z]{1,32}$" },
            origine: { enum: ["app_terrain", "api", "import", "script"] },
            cree_le: { bsonType: "date" },
            modifie_le: { bsonType: "date" }
        }
    }
};

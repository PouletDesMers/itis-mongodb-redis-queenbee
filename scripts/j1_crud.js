print("\n==========================================");
print(" J1-02 : PRISE EN MAIN CRUD QUEENBEE");
print("==========================================\n");

print("1. Nettoyage ciblé des ruches de test (deleteOne)...");
const testHiveCodes = ["RU-0401", "RU-0402", "RU-0403"];
for (const code of testHiveCodes) {
    const delRes = db.hives.deleteOne({ code: code });
    print("   deleteOne({ code: \"" + code + "\" }) -> deletedCount = " + delRes.deletedCount);
}

// 2. Création de 3 ruches aux caractéristiques différentes
print("\n2. Création de 3 ruches aux caractéristiques différentes (insertMany)...");
const hivesToInsert = [
    {
        code: "RU-0401",
        site: "Yaounde-01",
        espece: "Apis mellifera adansonii",
        actif: true,
        tags: ["foret", "capteur-v2"],
        position: {
            type: "Point",
            coordinates: [11.5021, 3.8480]
        }
    },
    {
        code: "RU-0402",
        site: "Dakar-01",
        espece: "Apis mellifera",
        actif: false,
        tags: ["maintenance", "hivernage"],
        position: {
            type: "Point",
            coordinates: [-17.46, 14.71]
        },
        derniere_maintenance: null
    },
    {
        code: "RU-0403",
        site: "Abidjan-02",
        espece: "Apis mellifera scutellata",
        actif: true,
        tags: ["soleil", "haute-production"],
        position: {
            type: "Point",
            coordinates: [-4.02, 5.36]
        },
        derniere_maintenance: new Date("2026-11-15T10:00:00Z")
    }
];

const hivesInsertRes = db.hives.insertMany(hivesToInsert);
print("Identifiants insérés :");
printjson(hivesInsertRes.insertedIds);

print("\nRuches créées relues depuis MongoDB :");
const createdHives = db.hives.find({ code: { $in: testHiveCodes } }).toArray();
printjson(createdHives);

print("\n3. Cycle CRUD complet sur une inspection (RU-0401)...");

print("\n[CREATE] Insertion d'une inspection pour RU-0401...");
const insertRes = db.inspections.insertOne({
    ruche_id: "RU-0401",
    date: new Date("2026-12-16T14:30:00Z"),
    etat: "surveillance",
    observations: [
        {
            type: "couvain",
            etat: "irregulier"
        },
        {
            type: "varroa",
            niveau: 4,
            photos: ["varroa_0401.jpg"]
        },
        {
            type: "note",
            texte: "Pression varroa moderee constatee lors de la visite."
        }
    ]
});
const inspectionId = insertRes.insertedId;
print("Inspection créée avec _id = " + inspectionId);

// 3b. READ (findOne)
print("\n[READ] Consultation de l'inspection créée :");
const createdInspection = db.inspections.findOne({ _id: inspectionId });
printjson(createdInspection);

// 3c. UPDATE (updateOne)
print("\n[UPDATE] Passage de etat 'surveillance' -> 'bon' et ajout d'une observation de suivi...");
const updateRes = db.inspections.updateOne(
    { _id: inspectionId },
    {
        $set: { etat: "bon" },
        $push: {
            observations: {
                type: "note",
                texte: "Traitement applique, retour a la normale."
            }
        }
    }
);
print("matchedCount = " + updateRes.matchedCount + ", modifiedCount = " + updateRes.modifiedCount);

print("\nInspection après mise à jour :");
const updatedInspection = db.inspections.findOne({ _id: inspectionId });
printjson(updatedInspection);

// 3d. DELETE (deleteOne)
// Règle impérative : toujours cibler un filtre précis/unique avec deleteOne,
// jamais deleteMany({}) sans filtre afin d'éviter la perte accidentelle de toute la collection.
print("\n[DELETE] Suppression ciblée de l'inspection de test avec deleteOne...");
const deleteRes = db.inspections.deleteOne({ _id: inspectionId });
print("deletedCount = " + deleteRes.deletedCount);

const afterDelete = db.inspections.findOne({ _id: inspectionId });
print("Vérification après suppression (attendu: null) -> " + afterDelete);

// 4. Compteurs finaux
print("\n4. Compteurs finaux des collections :");
print("hives       : " + db.hives.countDocuments() + " (attendu : 8)");
print("inspections : " + db.inspections.countDocuments() + " (attendu : 5)");
print("measures    : " + db.measures.countDocuments() + " (attendu : 10)");

print("\n==========================================");
print(" FIN J1-02 CRUD");
print("==========================================\n");

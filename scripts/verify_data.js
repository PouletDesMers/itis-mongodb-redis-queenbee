const expected = {
    hives: 405,
    inspections: 5,
    measures: 115210
};

let errors = 0;

print("\n==================================");
print(" VERIFICATION DES DONNEES QUEENBEE");
print("==================================\n");

// 1. Vérification des volumes
for (const [collection, expectedCount] of Object.entries(expected)) {
    const actualCount = db.getCollection(collection).countDocuments();

    print(
        collection + " : " + actualCount +
        " / " + expectedCount + " documents"
    );

    if (actualCount !== expectedCount) {
        print("ERREUR : volume incorrect.");
        errors++;
    }
}

// 2. Vérification des dates BSON
const invalidInspectionDates = db.inspections.countDocuments({
    date: { $not: { $type: "date" } }
});

const invalidMeasureDates = db.measures.countDocuments({
    date: { $not: { $type: "date" } }
});

print("\nDates BSON :");
print("Inspections avec date incorrecte : " + invalidInspectionDates);
print("Mesures avec date incorrecte     : " + invalidMeasureDates);

if (invalidInspectionDates > 0 || invalidMeasureDates > 0) {
    errors++;
}

// 3. Vérification du format GeoJSON
const invalidPositions = db.hives.countDocuments({
    $or: [
        { "position.type": { $ne: "Point" } },
        { "position.coordinates.0": { $exists: false } },
        { "position.coordinates.1": { $exists: false } }
    ]
});

print("\nPositions GeoJSON incorrectes : " + invalidPositions);

if (invalidPositions > 0) {
    errors++;
}

// 4. Vérification de la présence du mot frelon
const frelonInspection = db.inspections.countDocuments({
    "observations.texte": /frelon/i
});

print("Inspections contenant 'frelon' : " + frelonInspection);

if (frelonInspection === 0) {
    errors++;
}

// 5. Vérification des doublons
const duplicateChecks = [
    { collection: "hives", key: "$code" },
    { collection: "inspections", key: { ruche_id: "$ruche_id", date: "$date" } },
    { collection: "measures", key: { ruche_id: "$ruche_id", date: "$date" } }
];

print("\nDoublons :");
for (const { collection, key } of duplicateChecks) {
    const duplicates = db.getCollection(collection).aggregate([
        { $group: { _id: key, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }
    ]).toArray();

    print(collection + " doublons : " + duplicates.length);

    if (duplicates.length > 0) {
        printjson(duplicates);
        errors++;
    }
}

// Résultat final
print("\n==================================");

if (errors === 0) {
    print("VERIFICATION REUSSIE");
} else {
    print("VERIFICATION ECHOUEE : " + errors + " anomalie(s)");
}

print("==================================\n");

if (errors > 0) {
    quit(1);
}

// J1-07 : Mesure des index MongoDB
// Execution PowerShell :
//   Get-Content -Raw scripts/indexes.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin

const query = { ruche_id: "RU-0142" };
const sortedQuery = db.measures.find(query).sort({ date: -1 });

function findAccessStage(plan) {
    if (!plan || typeof plan !== "object") {
        return "UNKNOWN";
    }

    if (plan.stage === "IXSCAN" || plan.stage === "COLLSCAN") {
        return plan.stage;
    }

    const childKeys = ["inputStage", "inputStages", "thenStage", "elseStage", "children"];
    for (const key of childKeys) {
        const child = plan[key];
        if (Array.isArray(child)) {
            for (const stage of child) {
                const found = findAccessStage(stage);
                if (found !== "UNKNOWN") {
                    return found;
                }
            }
        } else if (child) {
            const found = findAccessStage(child);
            if (found !== "UNKNOWN") {
                return found;
            }
        }
    }

    return plan.stage || "UNKNOWN";
}

function reportMeasure(label, explanation) {
    const stats = explanation.executionStats;
    print([
        label,
        findAccessStage(explanation.queryPlanner.winningPlan),
        stats.totalDocsExamined,
        stats.nReturned,
        stats.executionTimeMillis
    ].join(" | "));
}

print("Mesure des mesures : ruche_id=RU-0142, tri date desc");
print("Etape | Stage | Documents examines | Documents retournes | Temps (ms)");
reportMeasure(
    "Avant index",
    sortedQuery.hint({ $natural: 1 }).explain("executionStats")
);

print("\nCreation de l'index compose { ruche_id: 1, date: -1 }");
// unique : un capteur ne produit pas deux mesures pour la même ruche au même instant
print("Index : " + db.measures.createIndex({ ruche_id: 1, date: -1 }, { unique: true }));

reportMeasure(
    "Apres index",
    db.measures.find(query)
        .sort({ date: -1 })
        .hint({ ruche_id: 1, date: -1 })
        .explain("executionStats")
);

print("\nCreation de l'index geospatial 2dsphere sur hives.position");
print("Index : " + db.hives.createIndex({ position: "2dsphere" }));

const nearPoint = {
    type: "Point",
    coordinates: [-14.95, 12.88]
};
const nearQuery = {
    position: {
        $near: {
            $geometry: nearPoint,
            $maxDistance: 5000
        }
    }
};
const nearExplanation = db.hives.find(nearQuery).explain("executionStats");
print("Recherche $near :");
printjson({
    stage: findAccessStage(nearExplanation.queryPlanner.winningPlan),
    documentsExamines: nearExplanation.executionStats.totalDocsExamined,
    documentsRetournes: nearExplanation.executionStats.nReturned,
    tempsMs: nearExplanation.executionStats.executionTimeMillis,
    ruches: db.hives.find(nearQuery, { _id: 0, code: 1, position: 1 }).toArray()
});

print("\nCreation de l'index texte sur inspections.observations.texte");
print("Index : " + db.inspections.createIndex({ "observations.texte": "text" }));

const textQuery = { $text: { $search: "frelon" } };
const textExplanation = db.inspections.find(textQuery).explain("executionStats");
print("Recherche texte pour 'frelon' :");
printjson({
    stage: findAccessStage(textExplanation.queryPlanner.winningPlan),
    documentsExamines: textExplanation.executionStats.totalDocsExamined,
    documentsRetournes: textExplanation.executionStats.nReturned,
    tempsMs: textExplanation.executionStats.executionTimeMillis,
    inspections: db.inspections.find(
        textQuery,
        { _id: 0, ruche_id: 1, date: 1, etat: 1 }
    ).toArray()
});

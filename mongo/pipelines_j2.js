
const codesTest = ["RU-0901", "RU-0902", "RU-0903"];
db.hives.deleteMany({ code: { $in: codesTest } });
db.inspections.deleteMany({ ruche_id: { $in: codesTest } });

const UN_JOUR_MS = 24 * 60 * 60 * 1000;
const maintenant = new Date();

db.hives.insertMany([
    {
        code: "RU-0901",
        site: "Kolda-03",
        espece: "Apis mellifera",
        actif: true,
        tags: ["test-j2"],
        position: { type: "Point", coordinates: [-14.955, 12.885] }
    },
    {
        code: "RU-0902",
        site: "Dakar-01",
        espece: "Apis mellifera",
        actif: true,
        tags: ["test-j2"],
        position: { type: "Point", coordinates: [-17.455, 14.695] }
    },
    {
        code: "RU-0903",
        site: "Abidjan-02",
        espece: "Apis mellifera",
        actif: true,
        tags: ["test-j2"],
        position: { type: "Point", coordinates: [-4.015, 5.355] }
    }
]);

db.inspections.insertMany([
    {
        ruche_id: "RU-0902",
        date: new Date(maintenant.getTime() - 45 * UN_JOUR_MS),
        etat: "surveillance",
        observations: [
            { type: "varroa", niveau: 6, photos: ["varroa_0902.jpg"] },
            { type: "note", texte: "Inspection ancienne (45 jours)." }
        ]
    },
    {
        ruche_id: "RU-0903",
        date: new Date(maintenant.getTime() - 60 * UN_JOUR_MS),
        etat: "critique",
        observations: [
            { type: "varroa", niveau: 7, photos: ["varroa_0903_old.jpg"] },
            { type: "note", texte: "Ancienne alerte varroa (60 jours)." }
        ]
    },
    {
        ruche_id: "RU-0903",
        date: new Date(maintenant.getTime() - 5 * UN_JOUR_MS),
        etat: "bon",
        observations: [
            { type: "varroa", niveau: 2, photos: ["varroa_0903_new.jpg"] },
            { type: "note", texte: "Controle recent (5 jours)." }
        ]
    }
]);

print("\n=== J2-01(a) : Mesures moyennes par ruche et par jour ===");

const resMoyennes = db.measures.aggregate([
    { $match: { date: { $gte: ISODate("2026-12-01T00:00:00Z") } } },
    {
        $group: {
            _id: {
                ruche: "$ruche_id",
                jour: { $dateToString: { format: "%Y-%m-%d", date: "$date" } }
            },
            temp_moy: { $avg: "$temperature" },
            humidite_moy: { $avg: "$humidite" },
            poids_moy: { $avg: "$poids_kg" },
            nb_mesures: { $sum: 1 }
        }
    },
    { $sort: { "_id.ruche": 1, "_id.jour": 1 } }
]).toArray();

print("Total de lignes : " + resMoyennes.length);
print("10 premiers resultats :");
printjson(resMoyennes.slice(0, 10));

print("\n=== J2-01(b) : Ruches sans inspection depuis 30 jours ===");

const resSansInspection = db.hives.aggregate([
    {
        $lookup: {
            from: "inspections",
            let: { c: "$code" },
            pipeline: [
                {
                    $match: {
                        $expr: {
                            $and: [
                                { $eq: ["$ruche_id", "$$c"] },
                                {
                                    $gte: [
                                        "$date",
                                        { $dateSubtract: { startDate: "$$NOW", unit: "day", amount: 30 } }
                                    ]
                                }
                            ]
                        }
                    }
                }
            ],
            as: "recentes"
        }
    },
    { $match: { recentes: { $size: 0 } } },
    { $project: { code: 1, site: 1, _id: 0 } },
    { $sort: { site: 1, code: 1 } }
]).toArray();

const codesRetenus = resSansInspection.map(r => r.code);
print("Total ruches sans inspection recente : " + resSansInspection.length);
print("RU-0901 (0 inspection)       presente : " + codesRetenus.includes("RU-0901"));
print("RU-0902 (inspection 45 j)    presente : " + codesRetenus.includes("RU-0902"));
print("RU-0903 (inspections 60j+5j) presente : " + codesRetenus.includes("RU-0903"));
print("Ruches retenues hors RU-0500..RU-0899 :");
printjson(resSansInspection.filter(r => r.code < "RU-0500" || r.code > "RU-0899"));
print("\n=== J2-01(c) : Rapport par site ===");

const resSites = db.hives.aggregate([
    {
        $group: {
            _id: "$site",
            nb_ruches: { $sum: 1 },
            actives: { $sum: { $cond: ["$actif", 1, 0] } }
        }
    },
    { $sort: { nb_ruches: -1, _id: 1 } }
]).toArray();

print("Sites : " + resSites.length);
printjson(resSites);
print("\n=== J2-01(d) Option : Niveau moyen de varroa par ruche ($unwind) ===");

const resVarroa = db.inspections.aggregate([
    { $unwind: "$observations" },
    { $match: { "observations.type": "varroa" } },
    {
        $group: {
            _id: "$ruche_id",
            niveau_moy: { $avg: "$observations.niveau" },
            n: { $sum: 1 }
        }
    },
    { $sort: { niveau_moy: -1, _id: 1 } }
]).toArray();

printjson(resVarroa);
print("\n=== J2-02 : Ordre des etapes et cout (explain) ===");

function trouverStage(plan) {
    if (!plan || typeof plan !== "object") return "UNKNOWN";
    if (plan.stage === "IXSCAN" || plan.stage === "COLLSCAN") return plan.stage;
    for (const k of ["inputStage", "inputStages", "thenStage", "elseStage", "children"]) {
        const enfant = plan[k];
        if (Array.isArray(enfant)) {
            for (const s of enfant) {
                const res = trouverStage(s);
                if (res !== "UNKNOWN") return res;
            }
        } else if (enfant) {
            const res = trouverStage(enfant);
            if (res !== "UNKNOWN") return res;
        }
    }
    return plan.stage || "UNKNOWN";
}

function afficherExplain(label, exp) {
    const plan = exp.queryPlanner
        ? exp.queryPlanner.winningPlan
        : exp.stages[0].$cursor.queryPlanner.winningPlan;
    const stats = exp.executionStats
        ? exp.executionStats
        : exp.stages[0].$cursor.executionStats;

    print([
        label,
        trouverStage(plan),
        stats.totalDocsExamined,
        stats.nReturned,
        stats.executionTimeMillis
    ].join(" | "));
}

const triPuisFiltre = [
    { $sort: { date: -1 } },
    { $match: { ruche_id: "RU-0500" } }
];
const filtrePuisTri = [
    { $match: { ruche_id: "RU-0500" } },
    { $sort: { date: -1 } }
];

const groupePuisFiltre = [
    {
        $group: {
            _id: {
                ruche: "$ruche_id",
                jour: { $dateToString: { format: "%Y-%m-%d", date: "$date" } }
            },
            temp_moy: { $avg: "$temperature" },
            nb_mesures: { $sum: 1 }
        }
    },
    { $match: { "_id.ruche": "RU-0500" } }
];
const filtrePuisGroupe = [
    { $match: { ruche_id: "RU-0500" } },
    {
        $group: {
            _id: {
                ruche: "$ruche_id",
                jour: { $dateToString: { format: "%Y-%m-%d", date: "$date" } }
            },
            temp_moy: { $avg: "$temperature" },
            nb_mesures: { $sum: 1 }
        }
    }
];

print("Equivalence des resultats (RU-0500) :");
print("  Tri/Filtre    : " + db.measures.aggregate(triPuisFiltre).toArray().length
    + " vs Filtre/Tri    : " + db.measures.aggregate(filtrePuisTri).toArray().length);
print("  Groupe/Filtre : " + db.measures.aggregate(groupePuisFiltre).toArray().length
    + " vs Filtre/Groupe : " + db.measures.aggregate(filtrePuisGroupe).toArray().length);

print("\nEtape | Stage | Documents examines | Documents retournes | Temps (ms)");
afficherExplain("Tri puis filtre", db.measures.explain("executionStats").aggregate(triPuisFiltre));
afficherExplain("Filtre puis tri", db.measures.explain("executionStats").aggregate(filtrePuisTri));
afficherExplain("Groupe puis filtre", db.measures.explain("executionStats").aggregate(groupePuisFiltre));
afficherExplain("Filtre puis groupe", db.measures.explain("executionStats").aggregate(filtrePuisGroupe));

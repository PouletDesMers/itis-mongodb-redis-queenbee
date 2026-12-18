// J2-01 + J2-02 - Pipelines d'agregation QueenBee
// Execution : docker exec -i queenbee-mongodb mongosh queenbee --quiet < mongo/pipelines_j2.js
// Prerequis : jeu volumineux J1-06 (115 200 mesures) et index { ruche_id: 1, date: -1 } (J1-07).
// Resultats commentes : docs/preuve/j2-01_j2-02_pipelines.md

// Jeu de test pour le pipeline (b) : dans le jeu de depart toutes les ruches ont
// une inspection recente, le resultat serait vide (piege connu, chapitre 11).
//   RU-0901 : aucune inspection          -> doit sortir
//   RU-0902 : une inspection a 45 jours  -> doit sortir
//   RU-0903 : inspections a 60 j et 5 j  -> ne doit PAS sortir
// Le nettoyage est cible (filtre sur les codes de test), jamais un deleteMany sans filtre.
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

// (a) Moyennes par ruche et par jour.
// $match en premier : il reduit le volume avant le $group et peut utiliser un index.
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

// (b) Ruches sans inspection depuis 30 jours.
// $lookup avec sous-pipeline : on ne ramene que les inspections RECENTES de la ruche ;
// la date limite est dynamique ($$NOW - 30 jours), calculee par le serveur a chaque execution.
// Une ruche dont le tableau "recentes" est vide n'a pas ete inspectee depuis 30 jours.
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
// (c) Rapport par site : le tableau de bord du coordinateur (UC-G01).
// Pour chaque site : ruches mesurées, moyennes des mesures, dernière mesure,
// et inspections par état. C'est ce pipeline que Redis mettra en cache au
// jour 3 (clé synthese:<site>) : il lit les 115 200 mesures, il coûte.
//
// Avec un site en paramètre, le filtre est placé EN TÊTE (règle J2-02) :
// on récupère d'abord les codes des ruches du site, puis $match sur ruche_id
// utilise l'index { ruche_id: 1, date: -1 } au lieu de lire toute la collection.
function rapportParSite(site) {
    const etapes = [];
    if (site) {
        const codes = db.hives.distinct("code", { site });
        etapes.push({ $match: { ruche_id: { $in: codes } } });
    }
    etapes.push(
        // 1. Une ligne par ruche : sommes et nombre de mesures (on garde des sommes
        //    pour calculer ensuite une moyenne par site exacte, pondérée par le volume).
        {
            $group: {
                _id: "$ruche_id",
                n: { $sum: 1 },
                somme_t: { $sum: "$temperature" },
                somme_h: { $sum: "$humidite" },
                somme_p: { $sum: "$poids_kg" },
                derniere_mesure: { $max: "$date" }
            }
        },
        // 2. Le site de chaque ruche (référence hives.code, index unique)
        { $lookup: { from: "hives", localField: "_id", foreignField: "code", as: "ruche" } },
        { $unwind: "$ruche" },
        // 3. Une ligne par site
        {
            $group: {
                _id: "$ruche.site",
                ruches_mesurees: { $sum: 1 },
                ruches_actives: { $sum: { $cond: ["$ruche.actif", 1, 0] } },
                codes: { $push: "$_id" },
                nb_mesures: { $sum: "$n" },
                somme_t: { $sum: "$somme_t" },
                somme_h: { $sum: "$somme_h" },
                somme_p: { $sum: "$somme_p" },
                derniere_mesure: { $max: "$derniere_mesure" }
            }
        },
        // 4. Inspections des ruches du site, comptées par état
        {
            $lookup: {
                from: "inspections",
                let: { codes: "$codes" },
                pipeline: [
                    { $match: { $expr: { $in: ["$ruche_id", "$$codes"] } } },
                    { $group: { _id: "$etat", n: { $sum: 1 } } }
                ],
                as: "inspections"
            }
        },
        {
            $project: {
                _id: 0,
                site: "$_id",
                ruches_mesurees: 1,
                ruches_actives: 1,
                nb_mesures: 1,
                temperature_moy: { $round: [{ $divide: ["$somme_t", "$nb_mesures"] }, 2] },
                humidite_moy: { $round: [{ $divide: ["$somme_h", "$nb_mesures"] }, 1] },
                poids_moy_kg: { $round: [{ $divide: ["$somme_p", "$nb_mesures"] }, 2] },
                derniere_mesure: 1,
                inspections: {
                    $arrayToObject: {
                        $map: { input: "$inspections", in: { k: "$$this._id", v: "$$this.n" } }
                    }
                }
            }
        },
        { $sort: { site: 1 } }
    );
    return etapes;
}

print("\n=== J2-01(c) : Rapport par site ===");
let t0 = Date.now();
const resSites = db.measures.aggregate(rapportParSite()).toArray();
print(`Tous les sites : ${resSites.length} sites, ${Date.now() - t0} ms`);
print("Site | Ruches mesurées | Actives | Mesures | T moy (°C) | Humidité moy (%) | Poids moy (kg) | Dernière mesure | Inspections");
for (const r of resSites) {
    print([r.site, r.ruches_mesurees, r.ruches_actives, r.nb_mesures, r.temperature_moy, r.humidite_moy,
        r.poids_moy_kg, r.derniere_mesure.toISOString().slice(0, 16), JSON.stringify(r.inspections)].join(" | "));
}

t0 = Date.now();
const resKolda = db.measures.aggregate(rapportParSite("Kolda-03")).toArray();
print(`\nUn seul site (Kolda-03), filtre en tête : ${Date.now() - t0} ms`);
printjson(resKolda);

// (d) Option : $unwind deplie le tableau observations (un document par observation),
// puis on ne garde que les observations varroa avant de moyenner le niveau.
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
// =====================================================================
// J2-02 - Ordre des etapes : ou placer le $match, et le verifier par explain
// =====================================================================
// Regle : le $match se place le plus tot possible, idealement en premiere etape.
//  - en tete, il est transmis au moteur de requete et peut utiliser un index
//    (ici { ruche_id: 1, date: -1 }) ;
//  - les etapes suivantes ($sort, $group, $lookup...) traitent moins de documents.
// MongoDB a un optimiseur qui remonte de lui-meme un $match quand c'est sans risque
// (cas 1), mais il ne peut pas le faire quand le filtre porte sur un champ CALCULE
// par une etape precedente (cas 2). L'ordre ecrit reste donc important.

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

// Lit l'explain d'une agregation (deux formes possibles selon que tout le pipeline
// est pousse dans le moteur de requete ou non) et renvoie les indicateurs utiles.
function lireExplain(exp) {
    const curseur = exp.stages ? exp.stages[0].$cursor : exp;
    const stats = curseur.executionStats;
    return {
        stage: trouverStage(curseur.queryPlanner.winningPlan),
        filtre: JSON.stringify(curseur.queryPlanner.parsedQuery),
        etapes: exp.stages ? exp.stages.map(s => Object.keys(s)[0]).join(" > ") : "(pipeline entier dans le moteur)",
        cles: stats.totalKeysExamined,
        docs: stats.totalDocsExamined,
        retournes: stats.nReturned,
        ms: stats.executionTimeMillis
    };
}

function comparer(titre, ordres) {
    print("\n--- " + titre + " ---");
    print("Ordre ecrit | Etapes apres optimisation | Filtre envoye au moteur | Stage | Cles examinees | Documents examines | Documents retournes | Resultats finaux | Temps (ms)");
    for (const [label, pipeline] of ordres) {
        const e = lireExplain(db.measures.explain("executionStats").aggregate(pipeline));
        const resultats = db.measures.aggregate(pipeline).toArray().length;
        print([label, e.etapes, e.filtre, e.stage, e.cles, e.docs, e.retournes, resultats, e.ms].join(" | "));
    }
}

const groupeParRucheEtJour = {
    $group: {
        _id: {
            ruche: "$ruche_id",
            jour: { $dateToString: { format: "%Y-%m-%d", date: "$date" } }
        },
        temp_moy: { $avg: "$temperature" },
        nb_mesures: { $sum: 1 }
    }
};

// Cas 1 : filtre sur un champ d'origine (ruche_id).
// L'optimiseur remonte le $match devant le $sort : les deux ordres donnent le meme plan.
comparer("Cas 1 : $sort / $match sur ruche_id (l'optimiseur reordonne)", [
    ["Tri puis filtre", [{ $sort: { date: -1 } }, { $match: { ruche_id: "RU-0500" } }]],
    ["Filtre puis tri", [{ $match: { ruche_id: "RU-0500" } }, { $sort: { date: -1 } }]]
]);

// Cas 2 : filtre sur un champ calcule par le $group (_id.jour vient de $dateToString).
// L'optimiseur ne peut remonter que la partie "_id.ruche" (cle de groupe = ruche_id) ;
// la condition sur le jour reste APRES le $group : on lit les 3 jours de la ruche
// (288 mesures) pour n'en garder qu'un. Ecrit en premier sur le champ d'origine
// "date", le filtre devient une plage sur l'index { ruche_id: 1, date: -1 }.
comparer("Cas 2 : $group / $match sur un jour (champ calcule)", [
    ["Groupe puis filtre", [
        groupeParRucheEtJour,
        { $match: { "_id.ruche": "RU-0500", "_id.jour": "2026-12-15" } }
    ]],
    ["Filtre puis groupe", [
        { $match: { ruche_id: "RU-0500", date: { $gte: ISODate("2026-12-15T00:00:00Z"), $lt: ISODate("2026-12-16T00:00:00Z") } } },
        groupeParRucheEtJour
    ]]
]);

// Cas 3 : meme filtre sur le jour, sans ruche. Aucune partie du filtre ne peut
// remonter : le $group lit toute la collection et forme 1 200 groupes pour en garder 400.
// Filtre en tete : seules les mesures du jour entrent dans le $group.
comparer("Cas 3 : $group / $match sur un jour, toutes ruches", [
    ["Groupe puis filtre", [groupeParRucheEtJour, { $match: { "_id.jour": "2026-12-15" } }]],
    ["Filtre puis groupe", [
        { $match: { date: { $gte: ISODate("2026-12-15T00:00:00Z"), $lt: ISODate("2026-12-16T00:00:00Z") } } },
        groupeParRucheEtJour
    ]]
]);

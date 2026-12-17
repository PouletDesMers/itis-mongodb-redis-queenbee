// Démarrage automatique (docker compose) : index nécessaires à l'application.
// createIndex est idempotent : sans effet si l'index existe déjà.
// La MESURE avant/après des index (J1-07) reste dans scripts/indexes.js.
// J1-07 : mesures d'une ruche par date. UNIQUE (contrôle de cohérence) : un capteur
// ne produit pas deux mesures pour la même ruche au même instant ; un doublon est
// refusé par MongoDB lui-même (E11000), même s'il arrive par un script ou un import.
// L'ancien index non unique (même clé) est remplacé, seulement s'il n'y a aucun doublon.
const idxMesures = db.measures.getIndexes().find(i => i.name === "ruche_id_1_date_-1");
if (idxMesures && !idxMesures.unique) {
    const doublons = db.measures.aggregate([
        { $group: { _id: { r: "$ruche_id", d: "$date" }, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $count: "n" }
    ], { allowDiskUse: true }).toArray();
    if (doublons.length > 0) {
        print(`ATTENTION : ${doublons[0].n} doublon(s) (ruche_id, date) dans measures : index unique NON posé.`
            + " Lancer mongo/controle_coherence.js pour les lister.");
    } else {
        db.measures.dropIndex("ruche_id_1_date_-1");
    }
}
if (!db.measures.getIndexes().some(i => i.name === "ruche_id_1_date_-1")) {
    db.measures.createIndex({ ruche_id: 1, date: -1 }, { unique: true });
}
db.hives.createIndex({ position: "2dsphere" });                         // J1-07 : recherche de proximité
db.hives.createIndex({ code: 1 }, { unique: true, name: "code_unique" }); // J2-01 : pas deux ruches avec le même code ; sert au $lookup
db.inspections.createIndex({ "observations.texte": "text" });           // J1-07 : recherche texte
db.inspections.createIndex(                                             // J2-05/06 : idempotence
    { client_uuid: 1 },
    { unique: true, sparse: true, name: "client_uuid_unique" }
);
db.inspections.createIndex({ ruche_id: 1, date: -1, _id: -1 },         // J2-07 : liste d'une ruche par curseur
    { name: "ruche_date_id" });
db.inspections.createIndex({ date: -1, _id: -1 }, { name: "date_id" }); // J2-07 : fil global par curseur
db.rejets.createIndex(                                                  // J2-09 : rétention 90 jours
    { date: 1 },
    { expireAfterSeconds: 90 * 24 * 60 * 60, name: "rejets_ttl_90j" }
);
print("Index : " + ["measures", "hives", "inspections", "rejets"]
    .map(c => c + " (" + db[c].getIndexes().length + ")").join(", "));

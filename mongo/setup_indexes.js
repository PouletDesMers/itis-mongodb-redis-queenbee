// Démarrage automatique (docker compose) : index nécessaires à l'application.
// createIndex est idempotent : sans effet si l'index existe déjà.
// La MESURE avant/après des index (J1-07) reste dans scripts/indexes.js.
db.measures.createIndex({ ruche_id: 1, date: -1 });                    // J1-07 : mesures d'une ruche par date
db.hives.createIndex({ position: "2dsphere" });                         // J1-07 : recherche de proximité
db.hives.createIndex({ code: 1 }, { unique: true, name: "code_unique" }); // J2-01 : identifiant métier unique, sert au $lookup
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

// J2-03 - Application des schémas JSON par collMod et démonstration du rejet.
// Ce fichier s'exécute APRÈS measures.schema.js et inspections.schema.js
// (concaténés par scripts/appliquer_schemas.sh puis exécutés avec mongosh --file).
//
// validationLevel "strict"  : toute insertion ET toute mise à jour est contrôlée.
// validationAction "error"  : un document invalide est refusé (pas un simple avertissement).
// collMod ne revalide pas les documents existants : on les compte donc d'abord
// avec le même schéma en filtre, pour savoir si la base est saine.

for (const [nom, schema] of [["measures", measuresSchema], ["inspections", inspectionsSchema], ["hives", hivesSchema]]) {
    const nonConformes = db[nom].countDocuments({ $nor: [schema] });
    print(`[${nom}] documents existants non conformes : ${nonConformes}`);
    const res = db.runCommand({
        collMod: nom,
        validator: schema,
        validationLevel: "strict",
        validationAction: "error"
    });
    print(`[${nom}] collMod : ok=${res.ok}`);
}

const opts = db.getCollectionInfos({ name: { $in: ["measures", "inspections", "hives"] } }).map(c => `${c.name} -> ${c.options.validationLevel}/${c.options.validationAction}, champs requis : ${c.options.validator.$jsonSchema.required.join(", ")}`);
print("\nValidateurs actifs :");
opts.forEach(l => print("  " + l));

// --- Démonstration : documents invalides refusés ---------------------------
function essayer(collection, label, doc) {
    try {
        const r = db[collection].insertOne(doc);
        print(`\nACCEPTE  | ${collection} | ${label}`);
        db[collection].deleteOne({ _id: r.insertedId }); // nettoyage ciblé
    } catch (e) {
        print(`\nREFUSE   | ${collection} | ${label}`);
        print(`  ${e.codeName || "DocumentValidationFailure"} (code ${e.code}) : ${e.errmsg || e.message}`);
        const details = e.errInfo && e.errInfo.details && e.errInfo.details.schemaRulesNotSatisfied;
        if (details) {
            print("  Raison : " + JSON.stringify(details));
        }
    }
}

const maintenant = new Date();
print("\n=== Rejets attendus ===");
essayer("measures", "humidite = 150 (> 100)",
    { ruche_id: "RU-0500", date: maintenant, temperature: 35, humidite: 150, poids_kg: 30 });
essayer("measures", "poids_kg = -2 (négatif)",
    { ruche_id: "RU-0500", date: maintenant, temperature: 35, humidite: 60, poids_kg: -2 });
essayer("measures", "poids_kg = 0 (doit être strictement positif)",
    { ruche_id: "RU-0500", date: maintenant, temperature: 35, humidite: 60, poids_kg: 0 });
essayer("measures", "temperature en chaîne \"35\"",
    { ruche_id: "RU-0500", date: maintenant, temperature: "35", humidite: 60, poids_kg: 30 });
essayer("measures", "date en chaîne au lieu d'une BSON Date",
    { ruche_id: "RU-0500", date: "2026-12-17T10:00:00Z", temperature: 35, humidite: 60, poids_kg: 30 });
essayer("measures", "poids_kg absent",
    { ruche_id: "RU-0500", date: maintenant, temperature: 35, humidite: 60 });
essayer("inspections", "etat = \"inconnu\" (hors énumération)",
    { ruche_id: "RU-0500", date: maintenant, etat: "inconnu", observations: [] });
essayer("inspections", "observation de type inconnu et champ en trop",
    { ruche_id: "RU-0500", date: maintenant, etat: "bon", observations: [{ type: "frelon", nombre: 3 }] });
essayer("inspections", "niveau varroa = 15 (> 10)",
    { ruche_id: "RU-0500", date: maintenant, etat: "bon", observations: [{ type: "varroa", niveau: 15 }] });

print("\n=== Contrôles : documents valides acceptés (puis supprimés) ===");
essayer("measures", "mesure valide",
    { ruche_id: "RU-0500", date: maintenant, temperature: 35.2, humidite: 61, poids_kg: 31.4 });
essayer("inspections", "inspection valide",
    { ruche_id: "RU-0500", date: maintenant, etat: "bon", observations: [{ type: "varroa", niveau: 2, photos: ["v.jpg"] }] });

// La validation s'applique aussi aux mises à jour (validationLevel strict).
print("\n=== Mise à jour invalide ===");
try {
    db.measures.updateOne({ ruche_id: "RU-0500" }, { $set: { humidite: 120 } });
    print("ACCEPTE (inattendu)");
} catch (e) {
    print(`REFUSE   | measures | updateOne humidite = 120 -> ${e.codeName || "DocumentValidationFailure"} (code ${e.code})`);
}

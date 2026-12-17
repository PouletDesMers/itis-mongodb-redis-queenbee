// Démarrage automatique (docker compose) : active les schémas J2-03 sans la démonstration.
// S'exécute après measures.schema.js et inspections.schema.js.
// La démonstration des rejets (preuve J2-03) reste dans appliquer_schemas.js.
for (const [nom, schema] of [["measures", measuresSchema], ["inspections", inspectionsSchema], ["hives", hivesSchema]]) {
    const nonConformes = db[nom].countDocuments({ $nor: [schema] });
    if (nonConformes > 0) {
        print(`Schéma ${nom} NON activé : ${nonConformes} document(s) existant(s) non conforme(s).`);
        continue;
    }
    db.runCommand({ collMod: nom, validator: schema, validationLevel: "strict", validationAction: "error" });
    print(`Schéma ${nom} activé (strict / error).`);
}

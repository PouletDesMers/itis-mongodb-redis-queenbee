// ============================================================================
// J1-03 : Requêtes MongoDB commentées sur la base QueenBee
// Base : queenbee (après import initial + exécution de scripts/j1_crud.js)
// Exécution :
//   docker exec -i queenbee-mongodb mongosh queenbee --quiet < mongo/requetes_j1.js
// ============================================================================

print("\n==========================================");
print(" J1-03 : REQUETES MONGODB QUEENBEE");
print("==========================================\n");

// ----------------------------------------------------------------------------
// Requête 1 : Opérateurs de comparaison ($gte, $lt, plage de dates BSON)
// Objectif : Identifier les mesures critiques (température élevée ou poids faible)
//            et filtrer les mesures sur une fenêtre temporelle précise.
// ----------------------------------------------------------------------------
print("--- Requête 1a : Mesures avec température >= 36 °C ($gte) ---");
printjson(
    db.measures.find(
        { temperature: { $gte: 36 } },
        { _id: 0, ruche_id: 1, date: 1, temperature: 1, humidite: 1 }
    ).toArray()
);

print("\n--- Requête 1b : Mesures avec poids < 26 kg ($lt) ---");
printjson(
    db.measures.find(
        { poids_kg: { $lt: 26 } },
        { _id: 0, ruche_id: 1, date: 1, poids_kg: 1 }
    ).toArray()
);

print("\n--- Requête 1c : Mesures de la journée du 16/12/2026 (plage BSON Date) ---");
// On utilise une borne inférieure inclusive ($gte) et supérieure exclusive ($lt)
// pour couvrir toute la journée UTC sans rater ou chevaucher minuit.
printjson(
    db.measures.find(
        {
            date: {
                $gte: ISODate("2026-12-16T00:00:00Z"),
                $lt: ISODate("2026-12-17T00:00:00Z")
            }
        },
        { _id: 0, ruche_id: 1, date: 1, temperature: 1, poids_kg: 1 }
    ).toArray()
);

// ----------------------------------------------------------------------------
// Requête 2 : Sélection multi-valeurs ($in) et disjonction ($or)
// Objectif : Filtrer sur une liste de valeurs pour un même champ ($in) ou
//            combiner des conditions alternatives ($or).
// ----------------------------------------------------------------------------
print("\n--- Requête 2a ($in) : Ruches situées sur les sites Kolda-03 ou Dakar-01 ---");
// $in est plus concis et lisible que $or lorsqu'on teste plusieurs valeurs sur un même champ.
printjson(
    db.hives.find(
        { site: { $in: ["Kolda-03", "Dakar-01"] } },
        { _id: 0, code: 1, site: 1, actif: 1 }
    ).toArray()
);

print("\n--- Requête 2b ($or) : Inspections à surveiller (etat critique ou surveillance) ---");
printjson(
    db.inspections.find(
        {
            $or: [
                { etat: "critique" },
                { etat: "surveillance" }
            ]
        },
        { _id: 0, ruche_id: 1, date: 1, etat: 1 }
    ).toArray()
);

// ----------------------------------------------------------------------------
// Requête 3 : Tableau imbriqué avec $elemMatch
// Objectif : Trouver les inspections ayant au moins une observation de type
//            "varroa" avec un niveau >= 5.
// Pourquoi $elemMatch est indispensable :
//   Sans $elemMatch, { "observations.type": "varroa", "observations.niveau": { $gte: 5 } }
//   validerait un document où UN élément du tableau a type="varroa" (ex. niveau 1)
//   et un AUTRE élément différent du même tableau a niveau >= 5.
//   $elemMatch garantit que les deux critères portent sur le MEME sous-document.
// ----------------------------------------------------------------------------
print("\n--- Requête 3 ($elemMatch) : Inspections avec observation varroa de niveau >= 5 ---");
printjson(
    db.inspections.find(
        {
            observations: {
                $elemMatch: {
                    type: "varroa",
                    niveau: { $gte: 5 }
                }
            }
        },
        { _id: 0, ruche_id: 1, date: 1, etat: 1, observations: 1 }
    ).toArray()
);

// ----------------------------------------------------------------------------
// Requête 4 : Projection, tri et limite
// Objectif : Obtenir le Top 3 des mesures les plus chaudes en n'affichant que
//            les champs utiles (sans _id).
// ----------------------------------------------------------------------------
print("\n--- Requête 4 (projection + sort + limit) : Top 3 des mesures les plus chaudes ---");
printjson(
    db.measures
        .find(
            {},
            { _id: 0, ruche_id: 1, date: 1, temperature: 1, poids_kg: 1 }
        )
        .sort({ temperature: -1 })
        .limit(3)
        .toArray()
);

// ----------------------------------------------------------------------------
// Requête 5 : Différence entre { x: null } et $exists
// Contexte sur hives (8 documents après J1-02) :
//   - 6 ruches n'ont PAS le champ derniere_maintenance (5 initiales + RU-0401)
//   - 1 ruche a derniere_maintenance: null (RU-0402)
//   - 1 ruche a derniere_maintenance: ISODate(...) (RU-0403)
// ----------------------------------------------------------------------------
print("\n--- Requête 5a : { derniere_maintenance: null } (null OU champ absent -> attendu : 7) ---");
const q5a = db.hives.find(
    { derniere_maintenance: null },
    { _id: 0, code: 1, derniere_maintenance: 1 }
).toArray();
print("Nombre retourné : " + q5a.length);
printjson(q5a);

print("\n--- Requête 5b : { derniere_maintenance: { $exists: false } } (champ absent uniquement -> attendu : 6) ---");
const q5b = db.hives.find(
    { derniere_maintenance: { $exists: false } },
    { _id: 0, code: 1 }
).toArray();
print("Nombre retourné : " + q5b.length);
printjson(q5b);

print("\n--- Requête 5c : { derniere_maintenance: { $type: \"null\" } } (champ présent ET valeur null -> attendu : 1) ---");
// Équivalent à { derniere_maintenance: { $exists: true, $eq: null } }, mais $type: "null"
// évite les subtilités de $eq: null et cible strictement le type BSON Null (type 10).
const q5c = db.hives.find(
    { derniere_maintenance: { $type: "null" } },
    { _id: 0, code: 1, derniere_maintenance: 1 }
).toArray();
print("Nombre retourné : " + q5c.length);
printjson(q5c);

print("\n--- Requête 5d : { derniere_maintenance: { $exists: true } } (champ présent, null ou non -> attendu : 2) ---");
const q5d = db.hives.find(
    { derniere_maintenance: { $exists: true } },
    { _id: 0, code: 1, derniere_maintenance: 1 }
).toArray();
print("Nombre retourné : " + q5d.length);
printjson(q5d);

// ----------------------------------------------------------------------------
// Requête 6 (bonus) : Expression régulière sur les observations
// Objectif : Rechercher le mot "frelon" (insensible à la casse) dans les notes
//            d'observations des inspections.
// ----------------------------------------------------------------------------
print("\n--- Requête 6 (bonus regex) : Inspections mentionnant 'frelon' dans observations.texte ---");
printjson(
    db.inspections.find(
        { "observations.texte": /frelon/i },
        { _id: 0, ruche_id: 1, date: 1, etat: 1 }
    ).toArray()
);

print("\n==========================================");
print(" FIN J1-03 REQUETES");
print("==========================================\n");

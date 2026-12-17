// J2-07 : volume de test pour la pagination
// 1 ruche dediee (RU-0999) + 10 000 inspections. Aucun index cree ici.

// ETAPE 1 : parametres
const RUCHE = "RU-0999";
const NB = 10000;
const ETATS = ["bon", "surveillance", "critique"];
const UNE_HEURE = 60 * 60 * 1000;
const DEBUT = Date.UTC(2026, 11, 17);  

// ETAPE 2 : nettoyage cible -> script rejouable
const supRuche = db.hives.deleteMany({ code: RUCHE }).deletedCount;
const supInsp = db.inspections.deleteMany({ ruche_id: RUCHE }).deletedCount;
print("Nettoyage : " + supRuche + " ruche, " + supInsp + " inspections");

// ETAPE 3 : la ruche de test (sinon l'API repond 404)
db.hives.insertOne({
    code: RUCHE,
    site: "Dakar-01",
    espece: "Apis mellifera",
    actif: true,
    tags: ["test", "pagination"],
    position: { type: "Point", coordinates: [-17.45, 14.69] }
});

// ETAPE 4 : les inspections
// 2 inspections par date (i / 2) -> egalites de date, departagees par _id
const docs = [];
for (let i = 0; i < NB; i++) {
    docs.push({
        ruche_id: RUCHE,
        date: new Date(DEBUT - Math.floor(i / 2) * UNE_HEURE),
        etat: ETATS[i % 3],
        observations: [{ type: "varroa", niveau: i % 11 }],
        origine: "script"
    });
}
db.inspections.insertMany(docs);

// ETAPE 5 : preuve
const filtre = { ruche_id: RUCHE };
print("Inspections " + RUCHE + " : " + db.inspections.countDocuments(filtre));
print("Dates distinctes      : " + db.inspections.distinct("date", filtre).length);
print("Plus recente          : " + db.inspections.find(filtre).sort({ date: -1 }).limit(1).next().date.toISOString());
print("Plus ancienne         : " + db.inspections.find(filtre).sort({ date: 1 }).limit(1).next().date.toISOString());
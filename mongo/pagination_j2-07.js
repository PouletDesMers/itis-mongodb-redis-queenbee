// J2-07 - Pagination robuste : curseur sur (date, _id) contre skip, preuve par explain.
//
// Exécution (Git Bash ou PowerShell, depuis la racine du dépôt) :
//   docker cp mongo/pagination_j2-07.js queenbee-mongodb:/tmp/p.js
//   docker exec queenbee-mongodb mongosh --quiet --file /tmp/p.js
//
// La base "queenbee" ne contient qu'une dizaine d'inspections : rien de mesurable.
// Le script travaille donc dans une base JETABLE, queenbee_j207 (50 000 inspections,
// supprimée à la fin), pour ne pas fausser les autres preuves (pipeline des 30 jours...).

const test = db.getSiblingDB("queenbee_j207");
test.dropDatabase();

// --- Jeu de test : 5 ruches x 10 000 inspections, une par heure ----------------------
// Toutes les 50 inspections, deux inspections partagent la même date : c'est le cas
// où la date seule ne suffit pas à ordonner, et où _id départage.
const RUCHES = ["RU-0500", "RU-0501", "RU-0502", "RU-0503", "RU-0504"];
const PAR_RUCHE = 10000;
const DEBUT = Date.UTC(2025, 0, 1);
const HEURE = 3600 * 1000;
const docs = [];
for (const ruche of RUCHES) {
    for (let i = 0; i < PAR_RUCHE; i++) {
        const t = DEBUT + (i % 50 === 1 ? i - 1 : i) * HEURE;   // doublon de date toutes les 50
        docs.push({
            ruche_id: ruche,
            date: new Date(t),
            etat: ["bon", "surveillance", "critique"][i % 3],
            observations: [{ type: "varroa", niveau: i % 11 }]
        });
    }
}
for (let i = 0; i < docs.length; i += 10000) {
    test.inspections.insertMany(docs.slice(i, i + 10000), { ordered: false });
}
test.inspections.createIndex({ ruche_id: 1, date: -1, _id: -1 }, { name: "ruche_date_id" });
test.inspections.createIndex({ date: -1, _id: -1 }, { name: "date_id" });
print(`Jeu de test : ${test.inspections.countDocuments()} inspections, index ruche_date_id et date_id\n`);

// --- Outils ----------------------------------------------------------------------------
function etapes(plan) {
    const noms = [];
    let p = plan;
    while (p) {
        noms.push(p.stage + (p.indexName ? `(${p.indexName})` : ""));
        p = p.inputStage || (p.inputStages && p.inputStages[0]);
    }
    return noms.join(" < ");
}

function mesurer(label, curseur) {
    const e = curseur.explain("executionStats");
    const s = e.executionStats;
    return {
        label,
        plan: etapes(e.queryPlanner.winningPlan),
        cles: s.totalKeysExamined,
        docs: s.totalDocsExamined,
        retournes: s.nReturned,
        ms: s.executionTimeMillis
    };
}

function afficher(titre, lignes) {
    print(`--- ${titre} ---`);
    print("Méthode | Plan | Clés examinées | Documents examinés | Documents retournés | Temps (ms)");
    for (const l of lignes) {
        print([l.label, l.plan, l.cles, l.docs, l.retournes, l.ms].join(" | "));
    }
    print("");
}

const TAILLE = 20;
const TRI = { date: -1, _id: -1 };

// Curseur de la page n : (date, _id) du dernier élément de la page n-1.
// Ici on le lit directement pour placer le curseur au même endroit que skip.
function curseurApres(filtre, n) {
    const dernier = test.inspections.find(filtre).sort(TRI).skip(n - 1).limit(1).next();
    return { date: dernier.date, _id: dernier._id };
}

function filtreApres(base, c) {
    return { ...base, $or: [{ date: { $lt: c.date } }, { date: c.date, _id: { $lt: c._id } }] };
}

// --- Cas 1 : inspections d'une ruche (route GET /ruches/:id/inspections) --------------
const ruche = { ruche_id: "RU-0502" };
const lignes1 = [];
for (const page of [1, 100, 450]) {
    const sauter = (page - 1) * TAILLE;
    lignes1.push(mesurer(`skip, page ${page}`,
        test.inspections.find(ruche).sort(TRI).skip(sauter).limit(TAILLE)));
}
for (const page of [100, 450]) {
    const c = curseurApres(ruche, (page - 1) * TAILLE);
    lignes1.push(mesurer(`curseur, page ${page}`,
        test.inspections.find(filtreApres(ruche, c)).sort(TRI).limit(TAILLE)));
}
afficher("Cas 1 : une ruche (10 000 inspections), pages de 20", lignes1);

// --- Cas 2 : fil global de toutes les inspections (index { date: -1, _id: -1 }) --------
const tout = {};
const lignes2 = [];
for (const page of [1, 2000]) {
    lignes2.push(mesurer(`skip, page ${page}`,
        test.inspections.find(tout).sort(TRI).skip((page - 1) * TAILLE).limit(TAILLE)));
}
const c2 = curseurApres(tout, 1999 * TAILLE);
lignes2.push(mesurer("curseur, page 2000",
    test.inspections.find(filtreApres(tout, c2)).sort(TRI).limit(TAILLE)));
afficher("Cas 2 : fil global (50 000 inspections), pages de 20", lignes2);

// --- Contrôle : mêmes résultats par les deux méthodes ---------------------------------
const parSkip = test.inspections.find(ruche).sort(TRI).skip(449 * TAILLE).limit(TAILLE).toArray();
const parCurseur = test.inspections.find(filtreApres(ruche, curseurApres(ruche, 449 * TAILLE)))
    .sort(TRI).limit(TAILLE).toArray();
const identiques = JSON.stringify(parSkip.map(d => d._id)) === JSON.stringify(parCurseur.map(d => d._id));
print(`Contrôle page 450 : skip et curseur renvoient les mêmes 20 inspections -> ${identiques}`);

// --- Stabilité : une insertion entre deux pages ----------------------------------------
const p1 = test.inspections.find(ruche).sort(TRI).limit(TAILLE).toArray();
const curseurP1 = { date: p1.at(-1).date, _id: p1.at(-1)._id };
test.inspections.insertOne({ ruche_id: "RU-0502", date: new Date(), etat: "bon", observations: [] });
const p2Skip = test.inspections.find(ruche).sort(TRI).skip(TAILLE).limit(TAILLE).toArray();
const p2Curseur = test.inspections.find(filtreApres(ruche, curseurP1)).sort(TRI).limit(TAILLE).toArray();
const doublonSkip = p2Skip.some(d => p1.some(x => x._id.equals(d._id)));
const doublonCurseur = p2Curseur.some(d => p1.some(x => x._id.equals(d._id)));
print(`Insertion entre la page 1 et la page 2 : doublon avec skip -> ${doublonSkip}, avec le curseur -> ${doublonCurseur}`);

test.dropDatabase();
print("\nBase queenbee_j207 supprimée.");

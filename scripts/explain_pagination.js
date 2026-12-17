// J2-07 pagination skip vs curseur + explain

// ETAPE 1 : parametres
const PAGE = 400;                 
const LIMIT = 20;                
const SAUT = (PAGE - 1) * LIMIT;  
const FILTRE = { ruche_id: "RU-0999" };
const TRI = { date: -1, _id: -1 };
const IDX_SUJET = { cle: { date: -1, _id: -1 }, nom: "date_id" };
const IDX_ESR = { cle: { ruche_id: 1, date: -1, _id: -1 }, nom: "ruche_date_id" };

// ETAPE 2 : outils
// Etapes du plan, de la derniere a la premiere : LIMIT <- FETCH <- IXSCAN
function etapes(plan) {
    const enfants = plan.inputStages ?? (plan.inputStage ? [plan.inputStage] : []);
    const suite = enfants.map(etapes).join(" | ");
    return suite ? plan.stage + " <- " + suite : plan.stage;
}

// Lance explain("executionStats") et affiche les indicateurs
function mesurer(nom, requete) {
    const e = requete.explain("executionStats");
    const s = e.executionStats;
    const plan = e.queryPlanner.winningPlan;
    print("  " + nom.padEnd(8)
        + " cles lues=" + String(s.totalKeysExamined).padEnd(6)
        + " docs lus=" + String(s.totalDocsExamined).padEnd(6)
        + " ms=" + String(s.executionTimeMillis).padEnd(4)
        + " " + etapes(plan.queryPlan ?? plan));
}

// Supprime un index seulement s'il existe (script rejouable)
function supprimerIndex(nom) {
    if (db.inspections.getIndexes().some((i) => i.name === nom)) {
        db.inspections.dropIndex(nom);
    }
}

// ETAPE 3 : le marque-page = dernier element de la page precedente
const marque = db.inspections.find(FILTRE).sort(TRI).skip(SAUT - 1).limit(1).next();
const filtreCurseur = {
    ...FILTRE,
    $or: [
        { date: { $lt: marque.date } },                 
        { date: marque.date, _id: { $lt: marque._id } }  
    ]
};

// ETAPE 4 : les deux facons d'obtenir la page 400
const viaSkip = () => db.inspections.find(FILTRE).sort(TRI).skip(SAUT).limit(LIMIT);
const viaCurseur = () => db.inspections.find(filtreCurseur).sort(TRI).limit(LIMIT);

function scenario(titre) {
    print("\n" + titre);
    mesurer("skip", viaSkip());
    mesurer("curseur", viaCurseur());
}

// ETAPE 5 : trois scenarios d'index
print("Page " + PAGE + " (" + LIMIT + " elements) de " + FILTRE.ruche_id
    + " sur " + db.inspections.countDocuments(FILTRE) + " inspections");

// date_id peut exister (cree par mongo/setup_indexes.js) : on le remettra a la fin
const sujetExistait = db.inspections.getIndexes().some((i) => i.name === IDX_SUJET.nom);

supprimerIndex(IDX_SUJET.nom);
supprimerIndex(IDX_ESR.nom);
scenario("A. Sans index");

db.inspections.createIndex(IDX_SUJET.cle, { name: IDX_SUJET.nom });
scenario("B. Index du sujet { date: -1, _id: -1 }");

supprimerIndex(IDX_SUJET.nom);
db.inspections.createIndex(IDX_ESR.cle, { name: IDX_ESR.nom });
scenario("C. Index ESR { ruche_id: 1, date: -1, _id: -1 }");

// ETAPE 6 : exactitude -> les deux methodes renvoient les memes elements
const ids = (curseur) => curseur.toArray().map((d) => d._id.toString()).join();
print("\nMemes " + LIMIT + " elements (skip = curseur) : " + (ids(viaSkip()) === ids(viaCurseur())));
print("Index conserve : " + IDX_ESR.nom + " (aussi cree par l'API au demarrage)");

// Etat initial restaure : on remet date_id s'il existait avant le script
if (sujetExistait) {
    db.inspections.createIndex(IDX_SUJET.cle, { name: IDX_SUJET.nom });
    print("Index " + IDX_SUJET.nom + " remis (il existait avant le script)");
}
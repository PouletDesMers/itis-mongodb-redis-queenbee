// Contrôle de cohérence - AUDIT de toute la base queenbee.
//
// L'API refuse les données incohérentes à l'entrée (api/src/coherence.js), mais
// une donnée peut aussi arriver par un import ou un script. Cet audit relit
// TOUTE la base avec les mêmes règles et liste ce qui n'est pas logique :
// doublons, références cassées, dates impossibles, valeurs impossibles pour le
// site et la saison, sauts de capteur, contradictions dans les inspections.
// Il ne modifie rien (lecture seule), sauf la partie 6 qui tente des écritures
// invalides pour montrer que MongoDB les refuse lui-même (rien n'est conservé).
//
// Lancement :
//   docker cp mongo/controle_coherence.js queenbee-mongodb:/tmp/c.js
//   docker exec queenbee-mongodb mongosh queenbee --quiet --file /tmp/c.js
// Prérequis : référentiel des sites chargé (mongo/referentiel_sites.js).

// Mêmes seuils que SEUILS dans api/src/coherence.js
const SEUILS = {
    tolerance_futur_min: 5,
    fenetre_saut_min: 60,
    saut_temperature_max: 10,
    saut_poids_max_kg: 20,
    poids_min_kg: 5,
    poids_max_kg: 150,
    varroa_alerte: 7
};
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet",
    "août", "septembre", "octobre", "novembre", "décembre"];

const debut = Date.now();
const maintenant = new Date();
const limiteFutur = new Date(maintenant.getTime() + SEUILS.tolerance_futur_min * 60 * 1000);
const resultats = [];

function controle(partie, regle, anomalies, exemples = []) {
    resultats.push({ partie, regle, anomalies });
    const statut = anomalies === 0 ? "OK      " : "ANOMALIE";
    print(`${statut} | ${regle} : ${anomalies}`);
    for (const e of exemples.slice(0, 3)) {
        print(`           ex. ${typeof e === "string" ? e : JSON.stringify(e)}`);
    }
}

function compter(collection, pipeline) {
    const r = db[collection].aggregate([...pipeline, { $count: "n" }], { allowDiskUse: true }).toArray();
    return r.length ? r[0].n : 0;
}

function exemples(collection, pipeline, n = 3) {
    return db[collection].aggregate([...pipeline, { $limit: n }], { allowDiskUse: true }).toArray();
}

print("\n=== CONTRÔLE DE COHÉRENCE DE LA BASE queenbee ===");
print(`${db.hives.countDocuments()} ruches, ${db.measures.countDocuments()} mesures, `
    + `${db.inspections.countDocuments()} inspections, ${db.sites_ref.countDocuments()} sites au référentiel`);

const sites = db.sites_ref.find().toArray();
if (sites.length === 0) {
    print("Référentiel sites_ref vide : lancer d'abord mongo/referentiel_sites.js");
    quit(1);
}
const siteParNom = Object.fromEntries(sites.map(s => [s._id, s]));

// ---------------------------------------------------------------------------
print("\n--- 1. Doublons ---");

const doublonsMesures = [
    { $group: { _id: { ruche_id: "$ruche_id", date: "$date" }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } }
];
controle(1, "Mesures en double (même ruche, même instant)",
    compter("measures", doublonsMesures), exemples("measures", doublonsMesures).map(d => d._id));

const doublonsInspections = [
    { $group: { _id: { ruche_id: "$ruche_id", date: "$date", etat: "$etat", observations: "$observations" },
        n: { $sum: 1 }, ids: { $push: "$_id" } } },
    { $match: { n: { $gt: 1 } } }
];
controle(1, "Inspections en double (même ruche, date, état et observations)",
    compter("inspections", doublonsInspections),
    exemples("inspections", doublonsInspections).map(d => `${d._id.ruche_id} ${d._id.date.toISOString()} x${d.n}`));

const doublonsRuches = [{ $group: { _id: "$code", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }];
controle(1, "Ruches avec le même code", compter("hives", doublonsRuches), exemples("hives", doublonsRuches));

// ---------------------------------------------------------------------------
print("\n--- 2. Références ---");

const codesRuches = new Set(db.hives.distinct("code"));
const orphelinesM = db.measures.distinct("ruche_id").filter(c => !codesRuches.has(c));
controle(2, "Mesures d'une ruche inconnue (codes)", orphelinesM.length, orphelinesM);
const orphelinesI = db.inspections.distinct("ruche_id").filter(c => !codesRuches.has(c));
controle(2, "Inspections d'une ruche inconnue (codes)", orphelinesI.length, orphelinesI);
const sitesInconnus = db.hives.distinct("site").filter(s => !siteParNom[s]);
controle(2, "Sites de ruche absents du référentiel", sitesInconnus.length, sitesInconnus);

// ---------------------------------------------------------------------------
print("\n--- 3. Dates ---");

controle(3, "Mesures datées dans le futur",
    db.measures.countDocuments({ date: { $gt: limiteFutur } }),
    db.measures.find({ date: { $gt: limiteFutur } }, { _id: 0, ruche_id: 1, date: 1 }).limit(3).toArray()
        .map(m => `${m.ruche_id} ${m.date.toISOString()}`));
controle(3, "Inspections datées dans le futur",
    db.inspections.countDocuments({ date: { $gt: limiteFutur } }),
    db.inspections.find({ date: { $gt: limiteFutur } }, { _id: 0, ruche_id: 1, date: 1 }).limit(3).toArray()
        .map(i => `${i.ruche_id} ${i.date.toISOString()}`));

// ---------------------------------------------------------------------------
print("\n--- 4. Plausibilité physique (site, saison, continuité) ---");

// 4a. Une ruche doit être à moins de rayon_km du centre de son site
function distanceKm([lon1, lat1], [lon2, lat2]) {
    const rad = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
        + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(a));
}
const horsZone = [];
db.hives.find({}, { code: 1, site: 1, position: 1 }).forEach(h => {
    const site = siteParNom[h.site];
    if (!site || !h.position) return;
    const d = distanceKm(h.position.coordinates, site.centre.coordinates);
    if (d > site.rayon_km) horsZone.push(`${h.code} à ${Math.round(d)} km de ${h.site}`);
});
controle(4, "Ruches trop loin du centre de leur site", horsZone.length, horsZone);

// 4b. Température possible pour CE site et CE mois (référentiel climatique)
let tempHorsPlage = 0;
const exemplesTemp = [];
for (const site of sites) {
    const codes = db.hives.distinct("code", { site: site._id });
    const pipeline = [
        { $match: { ruche_id: { $in: codes } } },          // filtre en tête : index (J2-02)
        { $project: {
            ruche_id: 1, date: 1, temperature: 1,
            minimum: { $arrayElemAt: [site.temperature_min_par_mois, { $subtract: [{ $month: "$date" }, 1] }] }
        } },
        { $match: { $expr: { $or: [
            { $lt: ["$temperature", "$minimum"] },
            { $gt: ["$temperature", site.temperature_max_ruche] }
        ] } } }
    ];
    tempHorsPlage += compter("measures", pipeline);
    exemples("measures", pipeline).forEach(m => exemplesTemp.push(
        `${m.ruche_id} (${site._id}) ${m.temperature} °C le ${m.date.toISOString().slice(0, 10)}, `
        + `minimum plausible en ${MOIS[m.date.getUTCMonth()]} : ${m.minimum} °C`));
}
controle(4, "Températures impossibles pour le site et le mois", tempHorsPlage, exemplesTemp);

const poidsFilter = { $or: [{ poids_kg: { $lt: SEUILS.poids_min_kg } }, { poids_kg: { $gt: SEUILS.poids_max_kg } }] };
controle(4, `Poids hors de ${SEUILS.poids_min_kg}-${SEUILS.poids_max_kg} kg`,
    db.measures.countDocuments(poidsFilter),
    db.measures.find(poidsFilter, { _id: 0, ruche_id: 1, poids_kg: 1 }).limit(3).toArray());

// 4c. Continuité : pas de saut impossible entre deux mesures consécutives d'une ruche
const sauts = [
    { $setWindowFields: {
        partitionBy: "$ruche_id",
        sortBy: { date: 1 },
        output: {
            t_prec: { $shift: { output: "$temperature", by: -1 } },
            p_prec: { $shift: { output: "$poids_kg", by: -1 } },
            d_prec: { $shift: { output: "$date", by: -1 } }
        }
    } },
    { $match: { d_prec: { $ne: null } } },
    { $match: { $expr: { $and: [
        { $lte: [{ $subtract: ["$date", "$d_prec"] }, SEUILS.fenetre_saut_min * 60 * 1000] },
        { $or: [
            { $gt: [{ $abs: { $subtract: ["$temperature", "$t_prec"] } }, SEUILS.saut_temperature_max] },
            { $gt: [{ $abs: { $subtract: ["$poids_kg", "$p_prec"] } }, SEUILS.saut_poids_max_kg] }
        ] }
    ] } } }
];
controle(4, `Sauts impossibles en moins de ${SEUILS.fenetre_saut_min} min `
    + `(> ${SEUILS.saut_temperature_max} °C ou > ${SEUILS.saut_poids_max_kg} kg)`,
    compter("measures", sauts),
    exemples("measures", sauts).map(m => `${m.ruche_id} ${m.date.toISOString()} : `
        + `${m.t_prec} -> ${m.temperature} °C, ${m.p_prec} -> ${m.poids_kg} kg`));

// ---------------------------------------------------------------------------
print("\n--- 5. Logique des inspections ---");

const varroaIncoherent = { etat: "bon", observations: { $elemMatch: { type: "varroa", niveau: { $gte: SEUILS.varroa_alerte } } } };
controle(5, `État « bon » avec un varroa >= ${SEUILS.varroa_alerte}/10`,
    db.inspections.countDocuments(varroaIncoherent),
    db.inspections.find(varroaIncoherent, { _id: 0, ruche_id: 1, date: 1 }).limit(3).toArray());

// Pas de règle sur les ruches « actif: false » : dans le jeu de données ce sont des
// ruches en maintenance (RU-0202), qu'on inspecte et qui gardent leurs capteurs.

// ---------------------------------------------------------------------------
print("\n--- 6. Dernier rempart : MongoDB refuse lui-même (rien n'est conservé) ---");

function tenter(libelle, collection, doc) {
    try {
        const r = db[collection].insertOne(doc);
        db[collection].deleteOne({ _id: r.insertedId });
        print(`ACCEPTÉ (inattendu, supprimé) | ${libelle}`);
    } catch (e) {
        const raison = e.code === 11000 ? "DuplicateKey : index unique" : "DocumentValidationFailure : schéma JSON";
        print(`REFUSÉ  | ${libelle} -> ${raison} (code ${e.code})`);
    }
}

const uneMesure = db.measures.findOne({}, { _id: 0 });
if (uneMesure) {
    tenter(`copie d'une mesure existante (${uneMesure.ruche_id}, ${uneMesure.date.toISOString()})`,
        "measures", { ...uneMesure });
}
tenter("mesure à -2 °C (aucun site QueenBee n'atteint 0 °C)", "measures",
    { ruche_id: "RU-0142", date: new Date(), temperature: -2, humidite: 60, poids_kg: 30 });
tenter("ruche avec un code déjà utilisé (RU-0142)", "hives",
    { code: "RU-0142", site: "Kolda-03", actif: true, position: { type: "Point", coordinates: [-14.95, 12.88] } });
tenter("ruche en latitude 95 (longitude et latitude inversées ?)", "hives",
    { code: "RU-0999", site: "Kolda-03", actif: true, position: { type: "Point", coordinates: [12.88, 95] } });

// ---------------------------------------------------------------------------
const total = resultats.reduce((s, r) => s + r.anomalies, 0);
const enEchec = resultats.filter(r => r.anomalies > 0);
print(`\n=== BILAN : ${resultats.length} contrôles, ${resultats.length - enEchec.length} OK, `
    + `${total} anomalie(s) (${((Date.now() - debut) / 1000).toFixed(1)} s) ===`);
if (total === 0) {
    print("BASE COHÉRENTE : aucun doublon, aucune valeur impossible.");
} else {
    enEchec.forEach(r => print(`  - ${r.regle} : ${r.anomalies}`));
}

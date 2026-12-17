// Contrôle de cohérence : référentiel des 8 sites QueenBee (collection sites_ref).
// Rejouable : chaque site est remplacé par son _id (replaceOne + upsert).
//
// Sert à décider si une mesure est POSSIBLE à cet endroit et à cette période :
// -2 °C dans une ruche de Kolda (Sénégal) en décembre est impossible, même si
// la valeur est bien formée. L'API (POST /mesures) et l'audit
// (mongo/controle_coherence.js) lisent ce référentiel.
//
// temperature_min_par_mois[0..11] (janvier..décembre) : plancher plausible, en °C,
// pour l'intérieur d'une ruche. Calcul : minimale moyenne mensuelle de la ville
// (ordre de grandeur des normales climatiques) moins 6 °C de marge. Une colonie
// vivante maintient son couvain vers 34-35 °C ; une ruche morte ou vide suit
// l'air extérieur. Sous ce plancher, c'est une erreur de capteur ou de saisie.
// temperature_max_ruche : au-delà de 50 °C, la cire s'affaisse et la colonie
// ne survit pas ; un capteur qui l'indique est défaillant.
// Ces valeurs sont des ordres de grandeur, à faire valider par un apiculteur ou
// le service météo national avant une mise en production.
//
// Copie en MongoDB du référentiel des sites (la source reste PostgreSQL dans le
// cahier des charges commun), comme la copie des ruches.

const SITES_REF = [
    // _id,              pays,             [lon, lat],      planchers janvier -> décembre
    ["Dakar-01",        "Sénégal",        [-17.45, 14.69], [12, 11, 12, 12, 14, 17, 19, 19, 19, 19, 17, 14]],
    ["Thies-02",        "Sénégal",        [-16.93, 14.79], [10, 11, 12, 13, 15, 17, 18, 18, 18, 17, 14, 11]],
    ["Kolda-03",        "Sénégal",        [-14.95, 12.88], [ 9, 11, 13, 15, 17, 17, 16, 16, 16, 16, 12,  9]],
    ["Abidjan-02",      "Côte d'Ivoire",  [ -4.01,  5.35], [17, 18, 18, 18, 17, 17, 16, 15, 16, 17, 17, 17]],
    ["Bouake-01",       "Côte d'Ivoire",  [ -5.03,  7.69], [13, 15, 16, 16, 15, 15, 14, 14, 14, 14, 14, 13]],
    ["Yamoussoukro-01", "Côte d'Ivoire",  [ -5.28,  6.82], [14, 15, 16, 16, 16, 15, 15, 15, 15, 15, 15, 14]],
    ["Yaounde-01",      "Cameroun",       [ 11.50,  3.85], [13, 13, 13, 13, 13, 13, 12, 12, 12, 12, 13, 13]],
    ["Douala-01",       "Cameroun",       [  9.70,  4.05], [17, 17, 17, 17, 17, 16, 16, 16, 16, 16, 17, 17]]
];

for (const [site, pays, centre, minima] of SITES_REF) {
    db.sites_ref.replaceOne(
        { _id: site },
        {
            _id: site,
            pays,
            centre: { type: "Point", coordinates: centre },
            rayon_km: 25,                       // une ruche du site est à moins de 25 km du centre
            temperature_min_par_mois: minima,
            temperature_max_ruche: 50
        },
        { upsert: true }
    );
}
print(`Référentiel des sites : ${db.sites_ref.countDocuments()} sites (sites_ref)`);

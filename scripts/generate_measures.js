// J1-06 : Generation d'un jeu de test volumineux (ruches + mesures)
//
//   400 ruches x 96 mesures/jour (une toutes les 15 min) x 3 jours = 115 200 mesures


const debutChrono = Date.now();   // pour mesurer la duree totale du script

print("\n==========================================");
print(" J1-06 : GENERATION DU JEU VOLUMINEUX");
print("==========================================\n");

// ETAPE 1 : Parametres

const SEED = 20261216;           
const NB_RUCHES = 400;         
const PREMIER_NUMERO = 500;      
                                 // les ruches existantes (RU-0142 ... RU-0403)
const MESURES_PAR_JOUR = 96;     
const NB_JOURS = 3;
const TAILLE_LOT = 5000;         

const PAS_MS = 15 * 60 * 1000;            
const UN_JOUR_MS = 24 * 60 * 60 * 1000;  

// 8 sites dans les 3 pays pilotes : [nom, longitude, latitude]
// (GeoJSON : la longitude vient TOUJOURS en premier)
const SITES = [
    ["Dakar-01",        -17.45, 14.69],  // Senegal
    ["Kolda-03",        -14.95, 12.88],  // Senegal
    ["Thies-02",        -16.93, 14.79],  // Senegal
    ["Abidjan-02",       -4.01,  5.35],  // Cote d'Ivoire
    ["Bouake-01",        -5.03,  7.69],  // Cote d'Ivoire
    ["Yamoussoukro-01",  -5.28,  6.82],  // Cote d'Ivoire
    ["Yaounde-01",       11.50,  3.85],  // Cameroun
    ["Douala-01",         9.70,  4.05]   // Cameroun
];
const ESPECES = ["Apis mellifera", "Apis mellifera adansonii"];
const TAGS = ["colline", "plaine", "foret", "ombre", "soleil", "proche-eau", "capteur-v2"];


// ETAPE 2 : Outils

let etat = SEED;

// Renvoie un nombre dans [0, 1[ (toujours la meme suite pour une graine donnee)
function aleatoire() {
    etat = (etat + 0x6D2B79F5) >>> 0;
    let t = etat;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Nombre au hasard entre min et max :
// aleatoire() est dans [0,1[ ; x (max-min) => [0, max-min[ ; + min => [min, max[
function entre(min, max) {
    return min + aleatoire() * (max - min);
}

// Choisir un element au hasard dans une liste
function choisir(liste) {
    return liste[Math.floor(aleatoire() * liste.length)];
}

// Arrondir a n decimales : arrondi(34.567, 1) => 34.6
function arrondi(x, decimales) {
    const f = Math.pow(10, decimales);
    return Math.round(x * f) / f;
}

// Garder une valeur dans des bornes : borner(105, 0, 100) => 100
function borner(x, min, max) {
    return Math.min(max, Math.max(min, x));
}

// ETAPE 3 : Codes des 400 ruches (RU-0500 a RU-0899)

const codes = [];
for (let i = 0; i < NB_RUCHES; i++) {
    const numero = PREMIER_NUMERO + i;
    codes.push("RU-0" + numero);
}
print("1. Codes des ruches : " + codes.length + " (" + codes[0] + " a " + codes[NB_RUCHES - 1] + ")");


// ETAPE 4 : Documents des 400 ruches (collection hives)

const ruches = [];
for (let i = 0; i < NB_RUCHES; i++) {
    // % = reste de la division : 0,1,...,7,0,1,... => 50 ruches par site
    const site = SITES[i % SITES.length];

    // deux tags differents
    const tag1 = choisir(TAGS);
    let tag2 = choisir(TAGS);
    while (tag2 === tag1) {
        tag2 = choisir(TAGS);
    }

    ruches.push({
        code: codes[i],              // meme valeur que ruche_id dans measures
        site: site[0],
        espece: choisir(ESPECES),
        actif: true,
        tags: [tag1, tag2],
        position: {
            type: "Point",
            // centre du site +/- 0,03 degre (environ 3 km) => utile pour $near (J1-07)
            coordinates: [
                arrondi(site[1] + entre(-0.03, 0.03), 5),   // longitude
                arrondi(site[2] + entre(-0.03, 0.03), 5)    // latitude
            ]
        }
    });
}
print("2. Ruches preparees : " + ruches.length + " (" + (NB_RUCHES / SITES.length) + " par site)");


// ETAPE 5 : Fenetre de temps

const maintenant = new Date();
const minuit = Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate());
const debut = minuit - NB_JOURS * UN_JOUR_MS;      // il y a 3 jours, a minuit
const nbCreneaux = MESURES_PAR_JOUR * NB_JOURS;    // 288 creneaux par ruche (0 a 287)

print("3. Periode : " + new Date(debut).toISOString()
    + " -> " + new Date(debut + (nbCreneaux - 1) * PAS_MS).toISOString()
    + " (" + nbCreneaux + " creneaux par ruche)");

// ETAPE 6 : Mesures realistes (collection measures)

const mesures = [];
for (let r = 0; r < NB_RUCHES; r++) {

    // Profil de la ruche r : tire UNE fois, AVANT la boucle des creneaux
    const tempBase  = entre(34.0, 36.0);   
    const humBase   = entre(55, 70);       
    const poidsBase = entre(20, 40);      
    const gainJour  = entre(-0.2, 0.4);    
    for (let k = 0; k < nbCreneaux; k++) {
        const date = new Date(debut + k * PAS_MS);                      
        const heure = date.getUTCHours() + date.getUTCMinutes() / 60;   
        const jour = k / MESURES_PAR_JOUR;                              

        // Cycle jour/nuit : +1 vers 14 h (plus chaud), -1 vers 2 h (plus frais)
        const cycle = Math.sin(((heure - 8) / 24) * 2 * Math.PI);
        // Entre 8 h et 18 h, les butineuses sont dehors : la ruche est plus legere
        const enJournee = heure >= 8 && heure < 18;

        mesures.push({
            ruche_id: codes[r],
            date: date,
            // base + petit cycle (la colonie regule) + petit bruit de capteur
            temperature: arrondi(tempBase + 0.6 * cycle + entre(-0.3, 0.3), 1),
            // l'humidite baisse quand il fait chaud ; bornee a [0, 100]
            humidite: Math.round(borner(humBase - 5 * cycle + entre(-2, 2), 0, 100)),
            // tendance sur 3 jours - butineuses sorties le jour + bruit ; toujours > 0
            poids_kg: arrondi(Math.max(1, poidsBase + gainJour * jour - (enJournee ? 0.4 : 0) + entre(-0.05, 0.05)), 2)
        });
    }
}
print("4. Mesures preparees : " + mesures.length);


// ETAPE 7 : Controle des valeurs en memoire (avant insertion)
// Verifie que les valeurs sont plausibles et dans les bornes.

let tMin = Infinity, tMax = -Infinity;
let hMin = Infinity, hMax = -Infinity;
let pMin = Infinity, pMax = -Infinity;
for (const m of mesures) {
    tMin = Math.min(tMin, m.temperature); tMax = Math.max(tMax, m.temperature);
    hMin = Math.min(hMin, m.humidite);    hMax = Math.max(hMax, m.humidite);
    pMin = Math.min(pMin, m.poids_kg);    pMax = Math.max(pMax, m.poids_kg);
}
print("5. Bornes des valeurs generees :");
print("   temperature : " + tMin + " a " + tMax + " C");
print("   humidite    : " + hMin + " a " + hMax + " %");
print("   poids_kg    : " + pMin + " a " + pMax + " kg");
print("   premiere mesure :");
printjson(mesures[0]);
print("   derniere mesure :");
printjson(mesures[mesures.length - 1]);


// ETAPE 8 : Ecriture dans MongoDB

const supprRuches  = db.hives.deleteMany({ code: { $in: codes } });
const supprMesures = db.measures.deleteMany({ ruche_id: { $in: codes } });
print("\n6. Nettoyage cible : " + supprRuches.deletedCount + " ruche(s) et "
    + supprMesures.deletedCount + " mesure(s) d'une execution precedente supprimees");

db.hives.insertMany(ruches);
print("7. Ruches inserees : " + ruches.length);

let nbLots = 0;
for (let i = 0; i < mesures.length; i += TAILLE_LOT) {
    const lot = mesures.slice(i, i + TAILLE_LOT);   // indices i a i + 4999
    db.measures.insertMany(lot, { ordered: false });
    nbLots++;
}
print("8. Mesures inserees : " + mesures.length + " en " + nbLots + " lots de " + TAILLE_LOT);



// ETAPE 9 : Preuve finale 

const nbMesuresGenerees = db.measures.countDocuments({ ruche_id: { $in: codes } });
const nbRuchesGenerees = db.hives.countDocuments({ code: { $in: codes } });

print("\n9. Comptage en base :");
print("   hives generees      : " + nbRuchesGenerees + " (attendu : " + NB_RUCHES + ")");
print("   hives    (total)    : " + db.hives.countDocuments());
print("   measures (total)    : " + db.measures.countDocuments());
print("   measures generees   : " + nbMesuresGenerees + " (attendu : " + NB_RUCHES * nbCreneaux + ")");

print("\n10. Ruches generees par site :");
db.hives.aggregate([
    { $match: { code: { $in: codes } } },
    { $group: { _id: "$site", ruches: { $sum: 1 } } },
    { $sort: { _id: 1 } }
]).forEach(s => print("   " + s._id + " : " + s.ruches));

const datesInvalides = db.measures.countDocuments({ ruche_id: { $in: codes }, date: { $not: { $type: "date" } } });
print("\n11. Type du champ date : " + (datesInvalides === 0 ? "BSON Date OK" : datesInvalides + " date(s) invalide(s)"));

const stats = db.runCommand({ collStats: "measures" });
print("12. Taille de measures : "
    + arrondi(stats.size / 1048576, 2) + " Mo de donnees, "
    + arrondi(stats.storageSize / 1048576, 2) + " Mo sur disque, "
    + Math.round(stats.avgObjSize) + " octets/document en moyenne");
print("13. Duree totale : " + ((Date.now() - debutChrono) / 1000).toFixed(1) + " s");

print("\n==========================================");
if (nbRuchesGenerees !== NB_RUCHES
    || nbMesuresGenerees !== NB_RUCHES * nbCreneaux
    || datesInvalides !== 0) {
    print(" GENERATION ECHOUEE");
    print("==========================================\n");
    quit(1);
}

print(" GENERATION REUSSIE (" + nbMesuresGenerees + " mesures)");
print("==========================================\n");

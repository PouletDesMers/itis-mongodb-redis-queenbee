// J2-06 (Membre 3 - Perfs & Sync) : simulation de saisies hors connexion

// ETAPE 0 : Parametres
const API = process.env.API_URL ?? "http://127.0.0.1:3000";
const RUCHE = "RU-0201"; 

let nbOk = 0;
let nbEchecs = 0;

// Outils

// Envoie une requete HTTP a l'API et renvoie { status, body }
async function appel(methode, chemin, corps) {
    const reponse = await fetch(API + chemin, {
        method: methode,
        headers: { "Content-Type": "application/json" },
        body: corps === undefined ? undefined : JSON.stringify(corps)
    });
    return { status: reponse.status, body: await reponse.json() };
}

// Affiche [OK] ou [ECHEC] et compte les resultats
function verifier(condition, message) {
    if (condition) {
        nbOk++;
        console.log("   [OK]    " + message);
    } else {
        nbEchecs++;
        console.log("   [ECHEC] " + message);
    }
}

async function main() {
    console.log("==========================================");
    console.log(" J2-06 : simulation de synchronisation hors connexion");
    console.log(" API : " + API);
    console.log("==========================================");

    // ETAPE 1 : creation sur le terrain (UUID genere par le CLIENT)
    const uuid = crypto.randomUUID();
    const inspectionTerrain = {
        client_uuid: uuid,
        ruche_id: RUCHE,
        date: new Date().toISOString(),
        etat: "bon",
        observations: [
            { type: "couvain", etat: "compact" },
            { type: "varroa", niveau: 2 }
        ]
    };

    console.log("\n1. Creation de l'inspection, uuid client : " + uuid);
    const creation = await appel("POST", "/inspections", inspectionTerrain);
    verifier(creation.status === 201, "POST -> 201 (recu " + creation.status + ")");
    verifier(creation.body.inspection?.version === 1, "version = 1");
    const id = creation.body.inspection?._id;

    // ETAPE 2 : reseau coupe -> le telephone renvoie la meme creation
    console.log("\n2. Reseau coupe : le telephone renvoie la meme creation");
    const rejeu = await appel("POST", "/inspections", inspectionTerrain);
    verifier(rejeu.status === 200 && rejeu.body.replayed === true,
        "POST rejoue -> 200 + replayed (recu " + rejeu.status + ")");
    verifier(rejeu.body.inspection?._id === id, "meme _id -> pas de doublon");

    // ETAPE 3 : hors ligne, A et B modifient chacun la v1
    console.log("\n3. Hors ligne : A et B modifient la v1 chacun de leur cote");
    const modifA = {
        version: 1,
        etat: "critique",
        observations: [
            { type: "couvain", etat: "compact" },
            { type: "varroa", niveau: 6 }
        ]
    };
    const modifB = {
        version: 1,
        etat: "surveillance",
        observations: [
            { type: "couvain", etat: "compact" },
            { type: "varroa", niveau: 2 },
            { type: "note", texte: "Frelons observes pres de l'entree." }
        ]
    };
    console.log("   A : etat critique + varroa niveau 6");
    console.log("   B : etat surveillance + note frelons");

    // ETAPE 4 : retour du reseau -> synchronisation SIMULTANEE
    // Promise.all envoie les deux requetes en meme temps (vraie concurrence)
    console.log("\n4. Retour du reseau : A et B synchronisent EN MEME TEMPS");
    const [repA, repB] = await Promise.all([
        appel("PUT", "/inspections/" + uuid, modifA),
        appel("PUT", "/inspections/" + uuid, modifB)
    ]);
    console.log("   A -> " + repA.status + ", fusion = " + repA.body.fusion);
    console.log("   B -> " + repB.status + ", fusion = " + repB.body.fusion);
    verifier(repA.status === 200 && repB.status === 200, "les deux synchronisations sont acceptees (200)");
    verifier([repA, repB].filter((r) => r.body.fusion === true).length === 1,
        "exactement une des deux a ete fusionnee (conflit detecte puis resolu)");

    // ETAPE 5 : etat final en base
    console.log("\n5. Etat final de l'inspection");
    const final = (await appel("GET", "/inspections/" + id)).body.inspection;
    const contenu = JSON.stringify(final.observations);
    console.log("   version = " + final.version + ", etat = " + final.etat
        + ", observations = " + final.observations.length);
    verifier(final.version === 3, "version = 3 (v1 -> v2 -> v3 par fusion)");
    verifier(final.etat === "critique", "etat = critique (le plus grave gagne)");
    verifier(contenu.includes('"niveau":6'), "observation de A conservee (varroa 6)");
    verifier(contenu.includes("Frelons"), "observation de B conservee (frelons)");
    verifier(final.derniere_resolution?.regle === "fusion", "fusion tracee dans derniere_resolution");

    // ETAPE 6 : B renvoie sa synchronisation (rejeu)
    console.log("\n6. Reseau coupe : B renvoie sa synchronisation");
    const rejeuB = await appel("PUT", "/inspections/" + uuid, modifB);
    verifier(rejeuB.status === 200 && rejeuB.body.replayed === true,
        "PUT rejoue -> 200 + replayed (recu " + rejeuB.status + ")");
    verifier(rejeuB.body.inspection?.version === 3, "version toujours 3 (aucune ecriture)");

    // ETAPE 7 : version impossible
    console.log("\n7. Un client annonce une version qui n'existe pas (v99)");
    const futur = await appel("PUT", "/inspections/" + uuid, { ...modifB, version: 99 });
    verifier(futur.status === 409 && futur.body.code === "VERSION_INCONNUE",
        "PUT v99 -> 409 VERSION_INCONNUE (recu " + futur.status + ")");

    // BILAN
    console.log("\n==========================================");
    console.log(" Bilan : " + nbOk + " OK, " + nbEchecs + " ECHEC(S)");
    console.log(nbEchecs === 0 ? " SIMULATION REUSSIE" : " SIMULATION ECHOUEE");
    console.log("==========================================");
    if (nbEchecs > 0) {
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error("Erreur : l'API est-elle demarree ? " + error.message);
    process.exitCode = 1;
});
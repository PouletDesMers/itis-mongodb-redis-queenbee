// J3-04 (Securite API) : AJOUT - comptes de demonstration
// Le mot de passe vient de DEMO_PASSWORD 

import { MongoClient } from "mongodb";
import { hacherMotDePasse } from "../src/auth.js";

const motDePasse = process.env.DEMO_PASSWORD;
if (!motDePasse || motDePasse.length < 8) {
    console.error("Definir DEMO_PASSWORD (8 caracteres minimum).");
    process.exit(1);
}

const COMPTES = [
    { login: "apiculteur_demo", role: "apiculteur" },
    { login: "coordinateur_demo", role: "coordinateur" }
];

const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017");
try {
    await client.connect();
    const users = client.db(process.env.MONGODB_DB ?? "queenbee").collection("users");
    await users.createIndex({ login: 1 }, { unique: true, name: "login_unique" });

    for (const compte of COMPTES) {
        const mot_de_passe = await hacherMotDePasse(motDePasse);
        await users.updateOne(
            { login: compte.login },
            { $set: { ...compte, mot_de_passe } },
            { upsert: true }
        );
        console.log(`Compte pret : ${compte.login} (${compte.role})`);
    }
} finally {
    await client.close();
}
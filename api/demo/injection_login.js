// J2-04 - Démonstration de l'injection par objet d'opérateur, avant et après correction.
//
// Serveur LOCAL et JETABLE (127.0.0.1 uniquement, base queenbee_demo_injection
// supprimée à l'arrêt). Il reproduit le schéma de l'API d'exercice vue en séance :
//   POST /avant/login  -> code vulnérable : le corps JSON va tel quel dans le filtre
//   POST /apres/login  -> code corrigé    : contrôle des types + rejet des clés "$"
//
// Le mot de passe est stocké en clair UNIQUEMENT dans cette base de démonstration,
// pour isoler le sujet (l'injection). Une vraie API stocke un hachage (scrypt/argon2)
// et compare le hachage ; c'est traité avec les sessions en J3-04.
//
// Lancer : node demo/injection_login.js   (puis voir docs/preuve/j2-04_j2-05_injection_api.md)
import express from "express";
import { MongoClient } from "mongodb";
import { hasUnsafeKeys } from "../src/validation.js";

const port = Number(process.env.DEMO_PORT ?? 3001);
const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017");
const DB_NAME = "queenbee_demo_injection";

await client.connect();
const db = client.db(DB_NAME);
const users = db.collection("users");
await users.deleteMany({});
await users.insertMany([
    { login: "coordinateur_demo", password: "Mot2Passe-Demo!", role: "coordinateur" },
    { login: "apiculteur_demo", password: "Autre-Secret-42", role: "apiculteur" }
]);

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));

// AVANT : vulnérable. Si password vaut { "$ne": null }, le filtre devient
// "login = X ET password différent de null" -> vrai pour tout compte existant.
app.post("/avant/login", async (req, res) => {
    const { login, password } = req.body ?? {};
    const user = await users.findOne({ login, password });
    if (!user) {
        res.status(401).json({ error: "Identifiants invalides." });
        return;
    }
    res.status(200).json({ message: `Connecté en tant que ${user.login}`, role: user.role });
});

// APRÈS : corrigé.
//  1. rejet de toute clé commençant par "$" ou contenant un "." (même imbriquée) ;
//  2. contrôle des types : login et password DOIVENT être des chaînes ;
//  3. le filtre est construit avec ces chaînes uniquement, jamais avec l'objet reçu.
app.post("/apres/login", async (req, res) => {
    const body = req.body;
    if (body === null || typeof body !== "object" || Array.isArray(body) || hasUnsafeKeys(body)) {
        res.status(400).json({ error: "Requête refusée : opérateur MongoDB interdit." });
        return;
    }
    const { login, password } = body;
    if (typeof login !== "string" || typeof password !== "string"
        || login.length === 0 || login.length > 64 || password.length > 128) {
        res.status(400).json({ error: "login et password doivent être des chaînes." });
        return;
    }
    const user = await users.findOne({ login: String(login), password: String(password) });
    if (!user) {
        res.status(401).json({ error: "Identifiants invalides." });
        return;
    }
    res.status(200).json({ message: `Connecté en tant que ${user.login}`, role: user.role });
});

app.use((error, req, res, next) => {
    res.status(400).json({ error: "Corps JSON invalide." });
});

const server = app.listen(port, "127.0.0.1", () => {
    console.log(`Démo injection sur http://127.0.0.1:${port} (base ${DB_NAME})`);
});

const arreter = async () => {
    server.close();
    await db.dropDatabase();
    await client.close();
    console.log(`Base ${DB_NAME} supprimée.`);
};
process.once("SIGINT", arreter);
process.once("SIGTERM", arreter);

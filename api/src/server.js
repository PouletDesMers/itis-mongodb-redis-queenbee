import { MongoClient } from "mongodb";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT doit être un port TCP valide.");
}

// 127.0.0.1 par défaut (lancement local) ; 0.0.0.0 dans le conteneur Docker,
// où l'accès est limité par le port publié sur 127.0.0.1 (docker-compose.yml).
const host = process.env.HOST ?? "127.0.0.1";
const mongoUri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const databaseName = process.env.MONGODB_DB ?? "queenbee";
const client = new MongoClient(mongoUri, { maxPoolSize: 10 });

async function start() {
    await client.connect();
    const db = client.db(databaseName);

    await db.collection("inspections").createIndex(
        { client_uuid: 1 },
        { unique: true, sparse: true, name: "client_uuid_unique" }
    );

    // J2-07 - Pagination par curseur : index composé (ruche, date, _id) pour la
    // liste d'une ruche, et { date: -1, _id: -1 } pour le fil global des inspections.
    await db.collection("inspections").createIndex(
        { ruche_id: 1, date: -1, _id: -1 },
        { name: "ruche_date_id" }
    );
    await db.collection("inspections").createIndex(
        { date: -1, _id: -1 },
        { name: "date_id" }
    );

    // J2-09 - Rétention du journal des rejets : 90 jours, purge automatique (TTL).
    await db.collection("rejets").createIndex(
        { date: 1 },
        { expireAfterSeconds: 90 * 24 * 60 * 60, name: "rejets_ttl_90j" }
    );

    const app = createApp({ db });
    const server = app.listen(port, host, () => {
        console.log(`QueenBee API en écoute sur http://127.0.0.1:${port} (Swagger : http://127.0.0.1:${port}/docs)`);
        console.log(`MongoDB : ${databaseName}`);
    });

    const shutdown = async () => {
        server.close();
        await client.close();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}

start().catch(async (error) => {
    console.error("Impossible de démarrer l'API QueenBee.", error);
    await client.close();
    process.exitCode = 1;
});

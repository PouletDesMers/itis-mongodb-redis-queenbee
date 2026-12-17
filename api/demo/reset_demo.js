// Remet la démonstration Swagger à zéro avant la présentation :
// supprime UNIQUEMENT l'inspection de démonstration (client_uuid de l'exemple
// "valide" de openapi.yaml), pour que le premier POST réponde 201 et non 200.
// Usage (depuis api/) : npm run demo:reset
import { MongoClient } from "mongodb";

const DEMO_UUID = "5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb";
const client = new MongoClient(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017");

try {
    await client.connect();
    const db = client.db(process.env.MONGODB_DB ?? "queenbee");
    const { deletedCount } = await db.collection("inspections").deleteOne({ client_uuid: DEMO_UUID });
    console.log(deletedCount === 1
        ? "Inspection de démonstration supprimée : le prochain POST 'valide' répondra 201."
        : "Rien à supprimer : le prochain POST 'valide' répondra déjà 201.");
} finally {
    await client.close();
}

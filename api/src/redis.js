import { createClient } from "redis";

const DEFAULT_REDIS_URL = "redis://127.0.0.1:6379";

export function createRedisClient(url = process.env.REDIS_URL ?? DEFAULT_REDIS_URL) {
    const client = createClient({
        url,
        socket: {
            reconnectStrategy(retries) {
                if (retries > 10) {
                    return new Error("Redis injoignable après plusieurs tentatives.");
                }
                return Math.min(retries * 200, 2000);
            }
        }
    });

    client.on("error", (error) => {
        console.error("Erreur client Redis :", error.message);
    });

    return client;
}

export async function closeRedisClient(client) {
    if (!client || !client.isOpen) {
        return;
    }

    try {
        await client.quit();
    } catch {
        client.disconnect();
    }
}

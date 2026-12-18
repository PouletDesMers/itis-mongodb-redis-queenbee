// J3-06 (Securite API) : AJOUT - limitation de debit
// Fenetre fixe : cle debit:<ip>:<numero de minute>, 60 requetes / min / IP
import { compterAvecExpiration } from "./auth.js";
const MAX_PAR_DEFAUT = Number(process.env.RATE_LIMIT_MAX ?? 60);

export function limiterDebit({ redis, max = MAX_PAR_DEFAUT, fenetre = 60, prefixe = "debit" }) {
    return async (req, res, next) => {
        if (!redis) return next();
        const maintenant = Math.floor(Date.now() / 1000);
        const cle = `${prefixe}:${req.ip}:${Math.floor(maintenant / fenetre)}`;
        let compte;
        try {
            // J3-06 MODIFIE - script Lua (ACL J3-07 : pas de MULTI)
            compte = await compterAvecExpiration(redis, cle, fenetre);
        } catch (error) {
            // Redis en panne : on laisse passer (fail-open)
            console.warn("Limitation de debit indisponible :", error.message);
            return next();
        }
        res.set("X-RateLimit-Limit", String(max));
        res.set("X-RateLimit-Remaining", String(Math.max(0, max - compte)));
        if (compte > max) {
            res.set("Retry-After", String(fenetre - (maintenant % fenetre)));
            res.status(429).json({ error: "Trop de requetes, reessayer plus tard." });
            return;
        }
        next();
    };
}
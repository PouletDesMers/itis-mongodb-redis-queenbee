#!/bin/sh
# J3-01 - Structures de données Redis QueenBee (rejouable).
# Lancement (Redis sécurisé, le dossier redis/ est monté dans le conteneur) :
#   docker exec queenbee-redis sh /redis/j3-01_structures.sh
#
# Noms des clés : ceux de l'exercice Redis fourni (README_REDIS.md) :
#   ruche:<code> (hash), risque (ensemble trié), file:envois (liste).
# Valeurs : dernières mesures et inspections RÉELLES de MongoDB (source de vérité).
# Redis n'en garde qu'une copie : le script EFFACE puis RECONSTRUIT ces structures
# (il remplace les valeurs fictives du jeu d'exercice, ex. le site Tambacounda-01
# qui n'existe pas dans MongoDB). Rien n'est perdu : MongoDB fait foi.
set -eu
export REDISCLI_AUTH="$(cat /secrets/redis_password)"   # administrateur, secret généré dans le volume

r() {   # affiche la commande puis la réponse de Redis
    echo "> $*"
    redis-cli "$@" | sed 's/^/  /'
}

echo "=== 1. HASH : dernier état d'une ruche (ruche:<code>) ==="
# Un champ par information : on peut mettre à jour la température seule (HSET)
# ou tout relire en un aller-retour (HGETALL). Durée de vie 24 h, renouvelée à
# chaque mesure : une ruche dont le capteur se tait disparaît de Redis.
redis-cli DEL ruche:RU-0142 ruche:RU-0143 ruche:RU-0201 ruche:RU-0202 >/dev/null
r HSET ruche:RU-0142 site Kolda-03 temperature 36.2 humidite 61 poids 28.8 derniere_mesure 2026-12-16T10:00:00Z etat bon
r HSET ruche:RU-0143 site Kolda-03 temperature 34.2 humidite 67 poids 25.3 derniere_mesure 2026-12-16T09:00:00Z etat surveillance
r HSET ruche:RU-0201 site Dakar-01 temperature 35.4 humidite 62 poids 31.7 derniere_mesure 2026-12-17T09:00:00Z etat critique
r HSET ruche:RU-0202 site Dakar-01 temperature 40.1 humidite 45 poids 18.0 derniere_mesure 2026-12-17T11:00:00Z etat critique
for code in RU-0142 RU-0143 RU-0201 RU-0202; do redis-cli EXPIRE "ruche:$code" 86400 >/dev/null; done
r HGETALL ruche:RU-0202
r HGET ruche:RU-0142 temperature
r HSET ruche:RU-0142 temperature 36.5
r TTL ruche:RU-0142

echo
echo "=== 2. ENSEMBLE TRIÉ : classement des ruches par risque (risque) ==="
# Score = gravité de la dernière inspection (bon 0, surveillance 5, critique 8)
#         + 2 si la dernière température dépasse 38 °C.
# Redis garde les membres triés : « les N ruches à visiter d'abord » = ZREVRANGE.
redis-cli DEL risque >/dev/null
r ZADD risque 10 RU-0202 8 RU-0201 5 RU-0143 0 RU-0142
r ZREVRANGE risque 0 2 WITHSCORES
r ZSCORE risque RU-0143
r ZINCRBY risque 2 RU-0143
r ZREVRANK risque RU-0143

echo
echo "=== 3. LISTE : file d'attente des alertes à envoyer (file:envois) ==="
# Producteur : RPUSH en fin de file. Consommateur : prend en tête (premier
# entré, premier sorti). LMOVE déplace l'élément dans une liste "en cours" :
# si le consommateur plante, l'alerte n'est pas perdue, elle y est encore.
redis-cli DEL file:envois file:envois:en_cours >/dev/null
r RPUSH file:envois alerte:RU-0202 alerte:RU-0201
r LRANGE file:envois 0 -1
echo "  # le consommateur prend la première alerte et la garde « en cours »"
r LMOVE file:envois file:envois:en_cours LEFT RIGHT
r LRANGE file:envois:en_cours 0 -1
echo "  # alerte envoyée : on la retire de « en cours »"
r LREM file:envois:en_cours 1 alerte:RU-0202
r LRANGE file:envois 0 -1
r LLEN file:envois

echo
echo "=== 4. Tableau des clés : type et durée de vie (TTL -1 = pas d'expiration) ==="
for cle in ruche:RU-0142 risque file:envois synthese:Kolda-03; do
    printf '  %-22s type=%-6s ttl=%s\n' "$cle" "$(redis-cli TYPE "$cle")" "$(redis-cli TTL "$cle")"
done

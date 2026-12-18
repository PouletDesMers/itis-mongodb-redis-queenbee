#!/bin/sh
# J3-07 - Secrets générés automatiquement au PREMIER démarrage (service secrets-init).
#
# Objectif : "docker compose up -d --build" suffit, sans fichier à créer à la main,
# tout en gardant les secrets HORS du dépôt Git : ils sont tirés au hasard ici et
# rangés dans un volume Docker (/secrets), lu par Redis, l'import et l'API.
#
# Règle, pour chaque secret :
#   - le fichier existe déjà      -> on le garde (les conteneurs restent d'accord entre eux) ;
#   - sinon, valeur fournie par .env (facultatif, voir .env.example) -> on l'utilise ;
#   - sinon                       -> on en génère une (24 octets aléatoires, en hexadécimal).
# Pour changer les secrets : docker compose down, supprimer le volume
# itis-mongodb-redis-queenbee_secrets, puis docker compose up -d.
set -eu
umask 022
cd /secrets

creer() {   # creer <fichier> <valeur éventuelle venant de .env>
    if [ -s "$1" ]; then
        echo "secret $1 : déjà présent, conservé"
        return
    fi
    if [ -n "$2" ]; then
        printf '%s' "$2" > "$1"
        echo "secret $1 : pris dans .env"
    else
        od -An -N24 -tx1 /dev/urandom | tr -d ' \n' > "$1"
        echo "secret $1 : généré"
    fi
    chmod 0444 "$1"   # lisible par Redis et par l'API (utilisateur node), modifiable par personne
}

creer redis_password         "${REDIS_PASSWORD:-}"
creer redis_api_password     "${REDIS_API_PASSWORD:-}"
creer redis_alertes_password "${REDIS_ALERTES_PASSWORD:-}"
creer jwt_secret             "${JWT_SECRET:-}"
creer demo_password          "${DEMO_PASSWORD:-}"   # comptes de démonstration (J3-04)

#!/usr/bin/env bash
set -euo pipefail

# Import du dataset Queen Bee dans Redis
# Aucune suppression globale des données Redis.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_FILE="$ROOT_DIR/data/redis_queenbee.json"
CONTAINER="queenbee-redis"
REDIS_HOST="${REDIS_HOST:-}"
REDIS_PORT="${REDIS_PORT:-6379}"

if ! command -v python3 >/dev/null 2>&1; then
    echo "[ERREUR] Python 3 est nécessaire."
    exit 1
fi

if [[ -z "$REDIS_HOST" ]]; then
    if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
        echo "[ERREUR] Conteneur $CONTAINER introuvable."
        exit 1
    fi

    if [[ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER")" != "true" ]]; then
        echo "[ERREUR] Le conteneur Redis n'est pas démarré."
        exit 1
    fi
fi

if [[ ! -f "$DATA_FILE" ]]; then
    echo "[ERREUR] Dataset introuvable : $DATA_FILE"
    exit 1
fi

echo "=================================================="
echo " IMPORT DU DATASET QUEEN BEE DANS REDIS"
echo "=================================================="

export DATA_FILE CONTAINER REDIS_HOST REDIS_PORT

python3 <<'PY'
import json
import os
import subprocess
import sys

data_file = os.environ["DATA_FILE"]
container = os.environ["CONTAINER"]
redis_host = os.environ.get("REDIS_HOST", "")
redis_port = os.environ.get("REDIS_PORT", "6379")

with open(data_file, encoding="utf-8") as f:
    data = json.load(f)


def redis(*args):
    """Exécute une commande redis-cli (directe si REDIS_HOST, sinon via docker exec)."""
    if redis_host:
        cmd = ["redis-cli", "-h", redis_host, "-p", redis_port, "--raw", *map(str, args)]
    else:
        cmd = ["docker", "exec", container, "redis-cli", "--raw", *map(str, args)]

    result = subprocess.run(
        cmd,
        capture_output=True,
        text=True
    )

    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "Erreur Redis")

    return result.stdout.strip()


try:
    redis("PING")
except Exception as e:
    print(f"[ERREUR] Connexion Redis impossible : {e}")
    sys.exit(1)


# --------------------------------------------------
# 1. HASH : dernier état des ruches
# --------------------------------------------------

print("\n1. HASH : ÉTAT DES RUCHES")

for hive in data["hives"]:
    key = f"ruche:{hive['id']}"

    redis(
        "HSET", key,
        "poids", hive["poids"],
        "temperature", hive["temperature"],
        "humidite", hive["humidite"],
        "etat", hive["etat"],
        "site", hive["site"]
    )

    print(f"[OK] {key}")


# --------------------------------------------------
# 2. SET : ruches par site
# --------------------------------------------------

print("\n2. SET : RUCHES PAR SITE")

for hive in data["hives"]:
    key = f"site:{hive['site']}:ruches"
    redis("SADD", key, hive["id"])
    print(f"[OK] {key} <- {hive['id']}")


# --------------------------------------------------
# 3. SORTED SET : classement des risques
# --------------------------------------------------

print("\n3. SORTED SET : CLASSEMENT DES RISQUES")

for hive in data["hives"]:
    redis(
        "ZADD",
        "risque",
        hive["niveau_risque"],
        hive["id"]
    )

    print(f"[OK] {hive['id']} : risque {hive['niveau_risque']}")


# --------------------------------------------------
# 4. LIST : file d'alertes sans doublons
# --------------------------------------------------

print("\n4. LIST : FILE D'ALERTES")

for alert in data["alerts"]:
    alert_id = alert["id"]

    # LPOS vérifie si l'identifiant existe déjà dans la liste.
    existe = redis("LPOS", "file:envois", alert_id)

    if existe == "":
        redis("RPUSH", "file:envois", alert_id)
        print(f"[AJOUTÉ] {alert_id}")
    else:
        print(f"[DÉJÀ PRÉSENT] {alert_id}")

    # Le contenu de l'alerte est conservé dans une clé dédiée.
    redis("SET", alert_id, alert["message"])


# --------------------------------------------------
# 5. STRING : sessions avec expiration
# --------------------------------------------------

print("\n5. STRING : SESSIONS")

for session in data["sessions"]:
    redis(
        "SET",
        session["id"],
        session["user"],
        "EX",
        session["ttl"]
    )

    print(f"[OK] {session['id']} (TTL {session['ttl']} s)")


# --------------------------------------------------
# 6. STRING : compteurs d'échecs de connexion
# --------------------------------------------------

print("\n6. STRING : ÉCHECS DE CONNEXION")

for item in data["login_failures"]:
    key = f"echecs:{item['login']}"

    redis(
        "SET",
        key,
        item["count"],
        "EX",
        item["ttl"]
    )

    print(f"[OK] {key} = {item['count']}")


# --------------------------------------------------
# 7. STRING : limitation de débit par IP
# --------------------------------------------------

print("\n7. STRING : LIMITATION DE DÉBIT")

for item in data["rate_limits"]:
    key = f"debit:{item['ip']}:{item['window']}"

    redis(
        "SET",
        key,
        item["count"],
        "EX",
        item["ttl"]
    )

    print(f"[OK] {key} = {item['count']}")


# --------------------------------------------------
# 8. STRING JSON : cache du tableau de bord
# --------------------------------------------------

print("\n8. CACHE JSON : TABLEAU DE BORD (exemple)")

# Préfixe "exemple:" : ces chiffres sont fictifs. Écrits dans "synthese:<site>",
# la clé du vrai cache de l'API (J3-02), ils seraient servis comme un HIT
# pendant 5 minutes à la place du calcul MongoDB.
for dashboard in data["dashboard"]:
    key = f"exemple:synthese:{dashboard['site']}"

    valeur = json.dumps(
        dashboard,
        ensure_ascii=False
    )

    redis("SET", key, valeur, "EX", dashboard["ttl"])

    print(f"[OK] {key} (TTL {dashboard['ttl']} s)")


print("\n==================================================")
print(" IMPORT TERMINÉ AVEC SUCCÈS")
print("==================================================")
PY

echo ""
echo "[INFO] Vérification de la connexion Redis :"
if [[ -n "$REDIS_HOST" ]]; then
    redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" PING
else
    docker exec "$CONTAINER" redis-cli PING
fi

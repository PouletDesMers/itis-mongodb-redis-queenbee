#!/usr/bin/env bash
# J2-03 - Applique les schémas JSON (collMod) et rejoue la démonstration des rejets.
# Usage : ./scripts/appliquer_schemas.sh   (rejouable : collMod remplace le validateur)
# Les trois fichiers sont concaténés et copiés dans le conteneur, puis exécutés avec
# mongosh --file (le mode stdin de mongosh est un REPL qui interprète mal certaines lignes).
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash (Windows) : ne pas convertir /tmp en chemin Windows
cd "$(dirname "$0")/.."
cat mongo/schemas/measures.schema.js \
    mongo/schemas/inspections.schema.js \
    mongo/schemas/hives.schema.js \
    mongo/schemas/appliquer_schemas.js \
  | docker exec -i queenbee-mongodb sh -c 'cat > /tmp/appliquer_schemas.js'
docker exec queenbee-mongodb mongosh queenbee --quiet --file /tmp/appliquer_schemas.js

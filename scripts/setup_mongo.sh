#!/usr/bin/env bash
# Préparation automatique de MongoDB, lancée par le service "mongo-init" de docker compose.
# Rejouable sans risque : chaque étape vérifie d'abord ce qui existe déjà.
#   1. attendre MongoDB
#   2. importer le jeu de départ si la base est vide
#   3. générer le jeu volumineux J1-06 si les mesures manquent
#   4. créer les index (J1-07, J2-05, J2-09)
#   5. activer les schémas JSON (J2-03)
#   6. remettre la démonstration Swagger à zéro
set -euo pipefail

URI="${MONGODB_URI:-mongodb://mongodb:27017}"
DB="${MONGODB_DB:-queenbee}"
CIBLE="${URI%/}/${DB}"
SEUIL_MESURES=100000
DEMO_UUID="5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb"

m() { mongosh "$CIBLE" --quiet "$@"; }

echo "[1/6] Attente de MongoDB ($URI)..."
for i in $(seq 1 60); do
  if mongosh "$URI" --quiet --eval 'db.adminCommand({ ping: 1 }).ok' >/dev/null 2>&1; then
    break
  fi
  [ "$i" -eq 60 ] && { echo "MongoDB injoignable"; exit 1; }
  sleep 2
done

NB_RUCHES=$(m --eval 'db.hives.countDocuments()')
if [ "$NB_RUCHES" -eq 0 ]; then
  echo "[2/6] Base vide : import du jeu de départ"
  for col in hives inspections measures; do
    mongoimport --uri "$CIBLE" --collection "$col" --jsonArray --file "/seed/$col.json" --quiet
  done
  m --eval 'for (const c of ["inspections", "measures"]) {
    db[c].updateMany({ date: { $type: "string" } }, [{ $set: { date: { $dateFromString: { dateString: "$date" } } } }]);
  }' >/dev/null
else
  echo "[2/6] Jeu de départ déjà présent ($NB_RUCHES ruches)"
fi

NB_MESURES=$(m --eval 'db.measures.countDocuments()')
if [ "$NB_MESURES" -lt "$SEUIL_MESURES" ]; then
  echo "[3/6] $NB_MESURES mesures : génération du jeu volumineux (environ 115 200 mesures, quelques secondes)"
  m --file /scripts/generate_measures.js | tail -n 3
else
  echo "[3/6] Jeu volumineux déjà présent ($NB_MESURES mesures)"
fi

echo "[4/6] Index"
m --file /mongo/setup_indexes.js

echo "[5/6] Schémas JSON"
cat /mongo/schemas/measures.schema.js /mongo/schemas/inspections.schema.js \
    /mongo/schemas/activer_schemas.js > /tmp/schemas.js
m --file /tmp/schemas.js

echo "[6/6] Démonstration Swagger remise à zéro"
m --eval "db.inspections.deleteOne({ client_uuid: '$DEMO_UUID' }).deletedCount + ' inspection de démonstration supprimée'"

m --eval 'print("PRÊT : " + db.hives.countDocuments() + " ruches, " + db.inspections.countDocuments() + " inspections, " + db.measures.countDocuments() + " mesures")'

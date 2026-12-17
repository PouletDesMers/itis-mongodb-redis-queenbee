#!/usr/bin/env bash
# Préparation automatique de MongoDB, lancée par le service "mongo-init" de docker compose.
# Rejouable sans risque : chaque étape vérifie d'abord ce qui existe déjà.
#   1. attendre MongoDB
#   2. importer le jeu de départ si la base est vide
#   3. générer le jeu volumineux J1-06 si les mesures manquent
#   4. charger le référentiel climatique des sites, créer les index (J1-07, J2-05, J2-09,
#      doublons impossibles)
#   5. activer les schémas JSON (J2-03 + ruches)
#   6. remettre la démonstration Swagger à zéro
#   7. contrôle de cohérence de toute la base (lecture seule, ne bloque pas le démarrage)
set -euo pipefail

URI="${MONGODB_URI:-mongodb://mongodb:27017}"
DB="${MONGODB_DB:-queenbee}"
CIBLE="${URI%/}/${DB}"
SEUIL_MESURES=100000
DEMO_UUID="5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb"

m() { mongosh "$CIBLE" --quiet "$@"; }

echo "[1/7] Attente de MongoDB ($URI)..."
for i in $(seq 1 60); do
  if mongosh "$URI" --quiet --eval 'db.adminCommand({ ping: 1 }).ok' >/dev/null 2>&1; then
    break
  fi
  [ "$i" -eq 60 ] && { echo "MongoDB injoignable"; exit 1; }
  sleep 2
done

NB_RUCHES=$(m --eval 'db.hives.countDocuments()')
if [ "$NB_RUCHES" -eq 0 ]; then
  echo "[2/7] Base vide : import du jeu de départ"
  for col in hives inspections measures; do
    mongoimport --uri "$CIBLE" --collection "$col" --jsonArray --file "/seed/$col.json" --quiet
  done
  m --eval 'for (const c of ["inspections", "measures"]) {
    db[c].updateMany({ date: { $type: "string" } }, [{ $set: { date: { $dateFromString: { dateString: "$date" } } } }]);
  }' >/dev/null
else
  echo "[2/7] Jeu de départ déjà présent ($NB_RUCHES ruches)"
fi

NB_MESURES=$(m --eval 'db.measures.countDocuments()')
if [ "$NB_MESURES" -lt "$SEUIL_MESURES" ]; then
  echo "[3/7] $NB_MESURES mesures : génération du jeu volumineux (environ 115 200 mesures, quelques secondes)"
  m --file /scripts/generate_measures.js | tail -n 3
else
  echo "[3/7] Jeu volumineux déjà présent ($NB_MESURES mesures)"
fi

echo "[4/7] Référentiel des sites et index"
m --file /mongo/referentiel_sites.js
m --file /mongo/setup_indexes.js

echo "[5/7] Schémas JSON"
cat /mongo/schemas/measures.schema.js /mongo/schemas/inspections.schema.js \
    /mongo/schemas/hives.schema.js /mongo/schemas/activer_schemas.js > /tmp/schemas.js
m --file /tmp/schemas.js

echo "[6/7] Démonstration Swagger remise à zéro"
m --eval "db.inspections.deleteOne({ client_uuid: '$DEMO_UUID' }).deletedCount + ' inspection de démonstration supprimée'"
# Mesures des exemples Swagger de POST /mesures (RU-0142, 17/12/2026 à 12:00 et 12:15)
m --eval "db.measures.deleteMany({ ruche_id: 'RU-0142', date: { \$in: [ISODate('2026-12-17T12:00:00Z'), ISODate('2026-12-17T12:15:00Z')] } }).deletedCount + ' mesure(s) de démonstration supprimée(s)'"

echo "[7/7] Contrôle de cohérence"
m --file /mongo/controle_coherence.js | sed -n '/=== BILAN/,$p' || true

m --eval 'print("PRÊT : " + db.hives.countDocuments() + " ruches, " + db.inspections.countDocuments() + " inspections, " + db.measures.countDocuments() + " mesures")'

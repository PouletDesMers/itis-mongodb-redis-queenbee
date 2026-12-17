#!/usr/bin/env bash
# J2-08 - Sauvegarde (mongodump) puis restauration (mongorestore) dans une base de test,
# avec comptage avant/après. La base de production "queenbee" n'est jamais modifiée :
# la restauration va dans "queenbee_restore" (supprimée puis recréée à chaque exécution).
#
# Usage : ./scripts/backup.sh
# Résultat : archive gzip dans backups/queenbee_<horodatage>.archive.gz (ignoré par Git)
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash (Windows) : ne pas convertir /tmp en chemin Windows
cd "$(dirname "$0")/.."

CONTENEUR=queenbee-mongodb
SOURCE=queenbee
CIBLE=queenbee_restore
HORODATAGE=$(date -u +%Y%m%dT%H%M%SZ)
ARCHIVE_CONTENEUR=/tmp/queenbee_${HORODATAGE}.archive.gz
mkdir -p backups

compter() {
  docker exec "$CONTENEUR" mongosh "$1" --quiet --eval '
    const noms = db.getCollectionNames().filter(n => !n.startsWith("system.")).sort();
    let total = 0;
    for (const n of noms) { const c = db[n].countDocuments(); total += c; print(n.padEnd(12) + " " + c); }
    print("TOTAL".padEnd(12) + " " + total);'
}

echo "=== 1. Comptage AVANT sauvegarde ($SOURCE) ==="
compter "$SOURCE" | tee /tmp/qb_avant.txt

echo
echo "=== 2. mongodump --db $SOURCE --archive --gzip ==="
docker exec "$CONTENEUR" mongodump --db "$SOURCE" --archive="$ARCHIVE_CONTENEUR" --gzip --quiet
docker cp "$CONTENEUR:$ARCHIVE_CONTENEUR" "backups/queenbee_${HORODATAGE}.archive.gz" >/dev/null
ls -l "backups/queenbee_${HORODATAGE}.archive.gz"

echo
echo "=== 3. mongorestore dans la base de test $CIBLE ==="
docker exec "$CONTENEUR" mongosh "$CIBLE" --quiet --eval 'db.dropDatabase()' >/dev/null
docker exec "$CONTENEUR" mongorestore --archive="$ARCHIVE_CONTENEUR" --gzip --quiet \
  --nsFrom "${SOURCE}.*" --nsTo "${CIBLE}.*"
docker exec "$CONTENEUR" rm -f "$ARCHIVE_CONTENEUR"

echo
echo "=== 4. Comptage APRÈS restauration ($CIBLE) ==="
compter "$CIBLE" | tee /tmp/qb_apres.txt

echo
echo "=== 5. Index et validateurs restaurés ($CIBLE) ==="
docker exec "$CONTENEUR" mongosh "$CIBLE" --quiet --eval '
  for (const c of db.getCollectionInfos()) {
    const idx = db[c.name].getIndexes().map(i => i.name).join(", ");
    const val = c.options.validator ? c.options.validationLevel + "/" + c.options.validationAction : "aucun";
    print(c.name.padEnd(12) + " validateur : " + val.padEnd(14) + " index : " + idx);
  }'

echo
if diff -q /tmp/qb_avant.txt /tmp/qb_apres.txt >/dev/null; then
  echo "RESTAURATION VERIFIEE : comptages identiques"
else
  echo "ECART entre sauvegarde et restauration :"; diff /tmp/qb_avant.txt /tmp/qb_apres.txt; exit 1
fi

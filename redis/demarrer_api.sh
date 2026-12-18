#!/bin/sh
# J3-07 - Démarrage de l'API avec les secrets générés (volume /secrets) :
# l'API se connecte à Redis avec l'utilisateur ACL limité "queenbee-api".
set -eu
REDIS_URL="redis://queenbee-api:$(cat /secrets/redis_api_password)@redis:6379"
JWT_SECRET="$(cat /secrets/jwt_secret)"   # sessions (J3-04) et empreintes des clés echecs:/debit: (J3-05/06)
export REDIS_URL JWT_SECRET

# J3-04 : comptes de démonstration (apiculteur_demo, coordinateur_demo), créés ou
# mis à jour à chaque démarrage avec le mot de passe généré dans /secrets/demo_password.
# Pour le lire : docker exec queenbee-api cat /secrets/demo_password
# Un échec ici n'empêche pas l'API de démarrer.
DEMO_PASSWORD="$(cat /secrets/demo_password)" node demo/creer_utilisateurs.js \
    || echo "[AVERTISSEMENT] comptes de démonstration non créés"

exec node src/server.js

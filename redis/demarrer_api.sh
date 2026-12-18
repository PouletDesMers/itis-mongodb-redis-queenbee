#!/bin/sh
# J3-07 - Démarrage de l'API avec les secrets générés (volume /secrets) :
# l'API se connecte à Redis avec l'utilisateur ACL limité "queenbee-api".
set -eu
REDIS_URL="redis://queenbee-api:$(cat /secrets/redis_api_password)@redis:6379"
JWT_SECRET="$(cat /secrets/jwt_secret)"   # pour les sessions (J3-04)
export REDIS_URL JWT_SECRET
exec node src/server.js

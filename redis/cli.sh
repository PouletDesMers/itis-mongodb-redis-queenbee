#!/bin/sh
# Ouvre redis-cli avec le bon compte, sans jamais taper ni afficher de mot de passe
# (il est lu dans /secrets et passé par REDISCLI_AUTH, invisible dans "ps").
#
#   docker exec -it queenbee-redis sh /redis/cli.sh admin                          administrateur
#   docker exec queenbee-redis sh /redis/cli.sh api PING                           utilisateur de l'API
#   docker exec -it queenbee-redis sh /redis/cli.sh alertes PSUBSCRIBE "alertes:*" lecteur d'alertes
#   docker exec queenbee-redis redis-cli PING                                      sans compte -> NOAUTH
set -eu
compte="${1:-admin}"
[ "$#" -gt 0 ] && shift
case "$compte" in
    admin)   secret=redis_password;         utilisateur="" ;;
    api)     secret=redis_api_password;     utilisateur="queenbee-api" ;;
    alertes) secret=redis_alertes_password; utilisateur="alertes-lecteur" ;;
    *)       echo "compte inconnu : $compte (admin, api ou alertes)" >&2; exit 2 ;;
esac
REDISCLI_AUTH="$(cat "/secrets/$secret")"
export REDISCLI_AUTH
if [ -n "$utilisateur" ]; then
    exec redis-cli --user "$utilisateur" "$@"
fi
exec redis-cli "$@"

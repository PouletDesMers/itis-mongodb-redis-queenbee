#!/bin/sh
# J3-07 - Démarrage de Redis sécurisé (lancé par docker-compose.override.yml).
#
# Les utilisateurs ACL sont écrits au démarrage à partir des secrets générés
# dans le volume Docker "secrets" (redis/generer_secrets.sh) : aucun mot de passe dans le dépôt.
#
# PIÈGE vérifié en test : avec un fichier ACL (--aclfile), l'option --requirepass
# est IGNORÉE sans message et l'utilisateur "default" repasse en "nopass".
# Le mot de passe de "default" (c'est exactement ce que fait requirepass) doit
# donc être écrit DANS le fichier ACL.
set -eu
# Secrets générés au premier démarrage par redis/generer_secrets.sh (volume /secrets)
REDIS_PASSWORD="$(cat /secrets/redis_password)"
REDIS_API_PASSWORD="$(cat /secrets/redis_api_password)"
REDIS_ALERTES_PASSWORD="$(cat /secrets/redis_alertes_password)"
: "${REDIS_PASSWORD:?secret vide}" "${REDIS_API_PASSWORD:?secret vide}" "${REDIS_ALERTES_PASSWORD:?secret vide}"

# Le fichier ACL reste dans le conteneur (/tmp), lisible par Redis seulement.
umask 077
cat > /tmp/users.acl <<ACL
user default on >${REDIS_PASSWORD} ~* &* +@all
user queenbee-api on >${REDIS_API_PASSWORD} resetkeys ~ruche:* ~risque ~file:* ~synthese:* ~verrou:* ~session:* ~echecs:* ~debit:* resetchannels &alertes:* -@all +ping +hello +auth +client|setinfo +select +get +set +del +exists +expire +ttl +incr +mget +eval +evalsha +hset +hget +hgetall +zadd +zincrby +zrevrange +zscore +lpush +rpush +lpop +brpop +lmove +lrange +llen +publish
user alertes-lecteur on >${REDIS_ALERTES_PASSWORD} resetkeys resetchannels &alertes:* -@all +ping +hello +auth +subscribe +psubscribe +unsubscribe +punsubscribe
ACL

# appendonly : chaque écriture est journalisée sur disque, un redémarrage ne vide plus Redis.
exec redis-server --aclfile /tmp/users.acl --appendonly yes

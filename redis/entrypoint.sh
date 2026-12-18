#!/bin/sh
# J3-07 - Démarrage de Redis sécurisé (lancé par docker-compose.override.yml).
#
# Les utilisateurs ACL sont écrits au démarrage à partir des variables
# d'environnement (lues dans .env, ignoré par Git) : aucun mot de passe dans le dépôt.
#
# PIÈGE vérifié en test : avec un fichier ACL (--aclfile), l'option --requirepass
# est IGNORÉE sans message et l'utilisateur "default" repasse en "nopass".
# Le mot de passe de "default" (c'est exactement ce que fait requirepass) doit
# donc être écrit DANS le fichier ACL.
set -eu
: "${REDIS_PASSWORD:?REDIS_PASSWORD manquant}"
: "${REDIS_API_PASSWORD:?REDIS_API_PASSWORD manquant}"
: "${REDIS_ALERTES_PASSWORD:?REDIS_ALERTES_PASSWORD manquant}"

# Le fichier ACL reste dans le conteneur (/tmp), lisible par Redis seulement.
umask 077
cat > /tmp/users.acl <<ACL
user default on >${REDIS_PASSWORD} ~* &* +@all
user queenbee-api on >${REDIS_API_PASSWORD} resetkeys ~ruche:* ~risque ~file:* ~synthese:* ~verrou:* ~session:* ~echecs:* ~debit:* resetchannels &alertes:* -@all +ping +hello +auth +client|setinfo +select +get +set +del +exists +expire +ttl +incr +mget +eval +evalsha +hset +hget +hgetall +zadd +zincrby +zrevrange +zscore +lpush +rpush +lpop +brpop +lmove +lrange +llen +publish
user alertes-lecteur on >${REDIS_ALERTES_PASSWORD} resetkeys resetchannels &alertes:* -@all +ping +hello +auth +subscribe +psubscribe +unsubscribe +punsubscribe
ACL

# appendonly : chaque écriture est journalisée sur disque, un redémarrage ne vide plus Redis.
exec redis-server --aclfile /tmp/users.acl --appendonly yes

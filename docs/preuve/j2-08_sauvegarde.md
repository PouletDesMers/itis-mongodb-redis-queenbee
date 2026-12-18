# SAUVEGARDE ET RESTAURATION (J2-08)

Script : [`scripts/backup.sh`](../../scripts/backup.sh)

```bash
./scripts/backup.sh
```

## Ce que fait le script

1. **Compte** les documents de chaque collection de `queenbee`.
2. **`mongodump --db queenbee --archive --gzip`** : une seule archive compressée, copiée sur le poste dans `backups/` (dossier ignoré par Git, car une sauvegarde contient des données sensibles comme les positions GPS).
3. **`mongorestore --nsFrom "queenbee.*" --nsTo "queenbee_restore.*"`** : restauration dans une **base de test**. La base de production n'est jamais écrasée ; `queenbee_restore` est supprimée puis recréée à chaque exécution.
4. **Recompte** dans `queenbee_restore`, puis contrôle que les index et les validateurs ont aussi été restaurés.
5. **Compare** les deux comptages et s'arrête en erreur en cas d'écart.

## Résultat (17/12/2026)

```
=== 1. Comptage AVANT sauvegarde (queenbee) ===
hives        411
inspections  9
measures     115210
rejets       3
TOTAL        115633

=== 2. mongodump --db queenbee --archive --gzip ===
-rw-r--r-- 1 … 1373386 Dec 17 15:27 backups/queenbee_20261217T142754Z.archive.gz

=== 3. mongorestore dans la base de test queenbee_restore ===

=== 4. Comptage APRÈS restauration (queenbee_restore) ===
hives        411
inspections  9
measures     115210
rejets       3
TOTAL        115633

=== 5. Index et validateurs restaurés (queenbee_restore) ===
measures     validateur : strict/error   index : _id_, ruche_id_1_date_-1
rejets       validateur : aucun          index : _id_, rejets_ttl_90j
hives        validateur : aucun          index : _id_, position_2dsphere
inspections  validateur : strict/error   index : _id_, client_uuid_unique, observations.texte_text

RESTAURATION VERIFIEE : comptages identiques
```

| Collection | Avant (`queenbee`) | Après (`queenbee_restore`) |
|---|---:|---:|
| hives | 411 | 411 |
| inspections | 9 | 9 |
| measures | 115 210 | 115 210 |
| rejets | 3 | 3 |
| **Total** | **115 633** | **115 633** |

L'archive compressée pèse **1,3 Mo** pour 115 633 documents. `mongodump` sauvegarde aussi les **options des collections** : le schéma JSON (J2-03), l'index unique d'idempotence, l'index TTL des rejets, l'index géospatial et l'index texte reviennent avec les données. Une restauration ne fait donc pas perdre les règles de qualité.

## Réplication et `w: "majority"` (explication, sans démonstration)

Notre Docker lance **un seul** `mongod` : si ce conteneur ou son volume est perdu, tout ce qui a été écrit depuis la dernière sauvegarde est perdu. La sauvegarde est notre seule protection.

**Réplication (replica set).** En production, on fait tourner 3 nœuds : un **primaire** reçoit les écritures, et deux **secondaires** recopient en continu son journal d'opérations (l'*oplog*). Si le primaire tombe, les nœuds restants élisent un nouveau primaire en quelques secondes. La réplication protège contre la **panne d'un serveur**, pas contre une **erreur humaine** : un `deleteMany` malheureux est recopié partout. La sauvegarde reste donc nécessaire.

**`w: "majority"` (write concern).** Il fixe le moment où MongoDB confirme une écriture au client :

| Write concern | Confirmé quand… | Risque |
|---|---|---|
| `w: 1` | le primaire seul a écrit | si le primaire tombe avant d'avoir répliqué, le nouveau primaire ne connaît pas l'écriture : elle est **annulée** (*rollback*) alors que le client a reçu « OK » |
| `w: "majority"` | une majorité de nœuds (2 sur 3) a écrit | l'écriture **survit** à l'élection d'un nouveau primaire ; un peu plus de latence |

`w: "majority"` est la valeur par défaut depuis MongoDB 5.0. Pour QueenBee, il convient aux **inspections** : une saisie terrain faite hors connexion puis synchronisée ne doit pas disparaître après que l'application a reçu « 201 » et a vidé sa file locale. Pour les **mesures capteurs** (96 par ruche et par jour), `w: 1` serait acceptable : perdre une mesure sur 96 est sans gravité, et le débit compte davantage.

## Objectif de perte acceptable (pour la fiche de gouvernance, axe 8)

- **Source de vérité :** MongoDB pour les inspections et les mesures. Redis ne l'est jamais (J3).
- **Sur notre Docker simple :** la perte maximale correspond à tout ce qui a été écrit depuis le dernier `backup.sh`. Il n'y a pas de sauvegarde planifiée : c'est une limite assumée.
- **À prévoir en production :** un replica set de 3 nœuds avec `w: "majority"`, une sauvegarde quotidienne stockée **hors du serveur** (dans le pays hôte, souveraineté : à vérifier), et un test de restauration régulier comme celui-ci.

## Limites

- `mongodump` lit la base pendant qu'elle évolue. Sans `--oplog` (option réservée aux replica sets), une écriture faite pendant la sauvegarde peut être partiellement prise. C'est acceptable ici, puisque personne n'écrit pendant le test.
- L'archive n'est pas chiffrée : en production, il faudrait la chiffrer avant de la stocker hors site.

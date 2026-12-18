# QueenBee – Environnement MongoDB & Redis

Environnement Docker utilisé dans le cadre de la formation **MongoDB et Redis – Projet QueenBee**, Mastère 1 Développement – ITIS Évry.

Ce dépôt fournit un environnement prêt à l'emploi pour manipuler MongoDB et Redis à partir d'un jeu de données synthétique inspiré du projet QueenBee.

---

## Démarrage en une commande

```bash
docker compose up -d --build
```

C'est tout : **aucun fichier `.env` à créer.** Au premier démarrage, le service
`secrets-init` génère des mots de passe aléatoires (Redis et JWT) dans un volume
Docker, `secrets`, qui n'est jamais dans le dépôt. Redis démarre protégé par mot
de passe, avec des utilisateurs ACL limités, et n'est pas exposé sur la machine
(`docker-compose.override.yml`, J3-07). Les secrets sont conservés aux démarrages
suivants. Le fichier `.env` est facultatif : voir `.env.example` pour imposer ses
propres valeurs.

Puis ouvrir **http://127.0.0.1:3000/docs** (Swagger) et tester l'API.
Aucune autre étape : au démarrage, le service `mongo-init` prépare la base
automatiquement (environ 10 secondes la première fois), puis l'API démarre.

```
Client (navigateur, Swagger, curl)
        │  http://127.0.0.1:3000
        ▼
   API QueenBee (conteneur queenbee-api)  ── valide, choisit la base visée
        ├──► MongoDB  : ruches, inspections, mesures (source de vérité)
        ├──► Redis    : cache, sessions, alertes (jour 3)
        └┄┄► PostgreSQL + PostGIS : cœur du cahier des charges commun, hors TP
```

| Service | Rôle | Accès |
|---|---|---|
| `api` | API d'inspections + Swagger | `http://127.0.0.1:3000/docs` |
| `mongo-init` | préparation de la base, puis s'arrête (`Exited (0)` est normal) | `docker logs queenbee-mongo-init` |
| `mongodb` | MongoDB 7 | `127.0.0.1:27017` |
| `redis` | Redis 7 | `127.0.0.1:6379` |

Ce que fait `mongo-init` à chaque `docker compose up` (rejouable sans risque) :
import du jeu de départ si la base est vide, génération des 115 200 mesures
(J1-06) si elles manquent, référentiel climatique des sites et index (J1-07,
doublons impossibles), schémas JSON (J2-03), remise à zéro de la démonstration
Swagger, puis **contrôle de cohérence de toute la base** (bilan dans
`docker logs queenbee-mongo-init`).

| Besoin | Commande |
|---|---|
| Vérifier que tout est prêt | `docker compose ps -a` (api `healthy`, mongo-init `Exited (0)`) |
| Voir la préparation de la base | `docker logs queenbee-mongo-init` |
| Remettre la démonstration à zéro | `docker compose up -d` |
| Reconstruire l'API après une modification du code | `docker compose up -d --build` |
| Tout arrêter (données conservées) | `docker compose down` |

## Équipe et répartition

| Rôle | Tâches J2 | Livrables |
|---|---|---|
| Membre 1 · Architecte données | J2-01, J2-02 | `mongo/pipelines_j2.js`, explain commentés |
| Membre 2 · Responsable API | J2-04, J2-05 | `api/` (routes, tests, Swagger), preuve d'injection |
| Membre 3 · Responsable Perfs & Sync | J2-06, J2-07 | idempotence et conflits, `scripts/simulate_sync.js`, pagination par curseur |
| Membre 4 · Responsable Gouvernance | J2-03, J2-08, J2-09 | `mongo/schemas/`, `scripts/backup.sh`, `docs/dictionnaire.md` |

## Jour 3 : ce que chacun doit savoir

| Rôle | Tâches J3 | Livrables |
|---|---|---|
| Membre 1 · Cache & Perfs | client Redis, J3-02, J3-03 | `api/src/redis.js`, `api/src/cache.js`, `docs/rapport_mesure.pdf` |
| Membre 2 · Sécurité applicative | J3-04, J3-05, J3-06 | `api/src/auth.js`, `api/src/rateLimit.js`, `docs/preuve_j3-04_05_06.md` |
| Membre 3 · Infra Redis & Alertes | J3-01, J3-07, J3-08 | `redis/`, `docker-compose.override.yml`, `.env.example`, [`docs/preuve/j3-01_j3-07_j3-08_redis.md`](docs/preuve/j3-01_j3-07_j3-08_redis.md) |
| Membre 4 · Gouvernance & oral | J3-09, J3-10 | gouvernance, support de l'oral |

### Pour tout le monde (et pour le correcteur)

1. Récupérer le dépôt (`git pull`), puis lancer **une seule commande** :
   `docker compose up -d --build`.
2. **Ne pas créer de `.env`** : les mots de passe sont générés automatiquement au
   premier démarrage (service `secrets-init`, volume Docker `secrets`). Si vous
   aviez un ancien `.env`, il peut rester : il est ignoré par Git et ne sert
   qu'à imposer des valeurs lors de la toute première génération.
3. Vérifier : `docker compose ps -a`. Attendu : `secrets-init`, `mongo-init`,
   `redis-init` en `Exited (0)`, `redis` et `api` en `healthy`.
4. Redis n'est **plus joignable depuis la machine** (port 6379 fermé, mot de
   passe obligatoire). Pour l'ouvrir :
   `docker exec -it queenbee-redis sh /redis/cli.sh admin`
   (comptes : `admin`, `api`, `alertes`).
5. Lancer les tests de l'API (ils se connectent à `127.0.0.1:6379` sans mot de
   passe) : passer d'abord en mode développement, puis revenir au mode sécurisé.

   ```bash
   docker compose -f docker-compose.yml up -d    # Redis sans durcissement, port ouvert
   cd api && npm test && cd ..
   docker compose up -d                          # retour au mode sécurisé
   ```

6. Ne jamais commiter `.env` ni de mot de passe. Les scripts `.sh` doivent rester
   en fins de ligne LF (imposé par `.gitattributes`).

### Contraintes Redis à respecter dans le code

L'API se connecte avec l'utilisateur limité **`queenbee-api`** (variable
`REDIS_URL`, construite au démarrage par `redis/demarrer_api.sh`). Il n'a accès
qu'à ce qui est listé dans [`redis/entrypoint.sh`](redis/entrypoint.sh) :

- **Clés** : `ruche:*`, `risque`, `file:*`, `synthese:*`, `verrou:*`,
  `session:*`, `echecs:*`, `debit:*`. Canal : `alertes:*`.
- **Commandes** : `GET SET DEL EXISTS EXPIRE TTL INCR MGET EVAL EVALSHA HSET HGET
  HGETALL ZADD ZINCRBY ZREVRANGE ZSCORE LPUSH RPUSH LPOP BRPOP LMOVE LRANGE LLEN
  PUBLISH PING`.
- Une clé avec un autre préfixe ou une autre commande renvoie
  `NOPERM` : il faut alors l'ajouter à la ligne `user queenbee-api` de
  `redis/entrypoint.sh` (prévenir le Membre 3), puis `docker compose up -d --force-recreate redis`.

### Ce qui reste à faire, par membre

- **Membre 1** :
  - `docs/rapport_mesure.pdf` (J3-03) n'est pas encore dans le dépôt.
  - Bogue à corriger : `scripts/import_redis.sh` écrit une fausse
    `synthese:<site>` (5 minutes). Juste après un `docker compose up`,
    `GET /sites/Kolda-03/synthese` répond donc `X-Cache: HIT` avec des chiffres
    qui ne viennent pas de MongoDB.
  - Information : `scripts/benchmark_cache.js` a été adapté (lecture du mot de
    passe dans `/secrets`) pour fonctionner avec Redis sécurisé.
- **Membre 2** :
  - Le secret JWT est déjà fourni à l'API : `process.env.JWT_SECRET`
    (généré automatiquement, rien à configurer).
  - Préfixes prévus pour vous : `session:*`, `echecs:*`, `debit:*`. Si
    `rateLimit.js` utilise une commande hors liste (par exemple `INCRBY`,
    `PEXPIRE`, `MULTI`), la demander au Membre 3.
- **Membre 3** : J3-01, J3-07 et J3-08 sont faits, preuve dans
  [`docs/preuve/j3-01_j3-07_j3-08_redis.md`](docs/preuve/j3-01_j3-07_j3-08_redis.md).
- **Membre 4** : pour la gouvernance (J3-09), les éléments Redis réutilisables
  sont dans cette preuve : secrets hors dépôt, moindre privilège (ACL), alertes
  sans donnée personnelle, Redis jamais source de vérité.

### Démonstrations J3 en une ligne

| Démonstration | Commande |
|---|---|
| Structures Redis (J3-01) | `docker exec queenbee-redis sh /redis/j3-01_structures.sh` |
| Refus sans mot de passe (J3-07) | `docker exec queenbee-redis redis-cli PING` → `NOAUTH` |
| Refus d'un compte limité (J3-07) | `docker exec queenbee-redis sh /redis/cli.sh api CONFIG GET dir` → `NOPERM` |
| Alertes, terminal 1 (J3-08) | `docker exec -it queenbee-redis sh /redis/cli.sh alertes PSUBSCRIBE "alertes:*"` |
| Alertes, terminal 2 (J3-08) | Swagger : `POST /inspections` avec `etat: critique` |

Sous Git Bash (Windows), préfixer les commandes `docker exec` qui contiennent
`/redis/...` par `MSYS_NO_PATHCONV=1`.

## Résultats principaux (jours 1 et 2)

| Sujet | Résultat mesuré |
|---|---|
| Index (J1-07) | mesures d'une ruche : 115 210 documents lus sans index → **3** avec l'index composé |
| Ordre des étapes (J2-02) | filtrer avant de regrouper : 115 210 → **38 400** mesures traitées (89 → 55 ms) |
| Rapport par site (J2-01 c) | 8 sites en 107 ms ; un seul site en **34 ms** (filtre en tête) |
| Schéma (J2-03) | 115 210 mesures conformes ; **9 documents invalides refusés** |
| Injection (J2-04) | route vulnérable : connexion sans mot de passe ; route corrigée : **400** |
| API (J2-05) | 201 / 200 rejeu / 400 / 404 / 409 / 422 |
| Hors connexion (J2-06) | deux téléphones concurrents fusionnés sans perte ; simulation **14 OK** |
| Pagination (J2-07) | page 450 : `skip` lit 9 000 entrées, le curseur **20** ; aucun doublon |
| Sauvegarde (J2-08) | **115 633 documents avant et après** restauration |
| Traçabilité (J2-09) | auteur pseudonyme, origine, dates ; journal des refus sans contenu, purgé à 90 jours |
| Cohérence des données | -2 °C à Kolda en décembre → **422** ; doublons impossibles (index uniques) ; audit de la base : 0 doublon, 0 valeur impossible ; **16 tests sur 16** |

Synthèse pour l'oral : [`presentation/synthese_j1_j2.md`](presentation/synthese_j1_j2.md).

Les sections suivantes décrivent l'environnement fourni à l'origine et les
scripts de preuve, utiles pour rejouer chaque mesure à la main.

## 1. Prérequis

- Docker
- Docker Compose

Vérifier les installations :

```bash
docker --version
docker compose version
```

## 2. Démarrer les services

Depuis le répertoire du projet, exécuter :

```bash
docker compose up -d
```

Cette commande démarre les deux services :

- **MongoDB** : base de données documentaire.
- **Redis** : système de stockage en mémoire.

## 3. Vérifier les conteneurs

```bash
docker compose ps
```

Les deux conteneurs doivent être à l'état `Up`.

| Service | Conteneur | Port |
|---|---|---|
| MongoDB | `queenbee-mongodb` | `27017` |
| Redis | `queenbee-redis` | `6379` |

## 4. Importer les données QueenBee

Le dépôt contient trois fichiers JSON :

- `data/hives.json` : données des ruches.
- `data/inspections.json` : inspections et observations.
- `data/measures.json` : mesures des capteurs.

Pour importer les données dans MongoDB, exécuter :

```bash
./scripts/import_data.sh
```

Le script réalise automatiquement les opérations suivantes :

1. Vérification de la présence des fichiers JSON.
2. Vérification du démarrage du conteneur MongoDB.
3. Vérification que les collections sont vides.
4. Importation des ruches.
5. Importation des inspections.
6. Importation des mesures.
7. Conversion des champs `date` en véritables dates BSON.
8. Affichage du nombre de documents importés.

### Volumétrie attendue

| Collection | Nombre de documents |
|---|---:|
| `hives` | 5 |
| `inspections` | 5 |
| `measures` | 10 |
| **Total** | **20** |

**Important :** le script refuse de réimporter les données si une des collections contient déjà des documents. Cette protection évite les doublons.

## 5. Vérifier les données importées

Après l'importation, exécuter le script de vérification :

```bash
docker exec -i queenbee-mongodb mongosh queenbee --quiet < scripts/verify_data.js
```

Ce script vérifie automatiquement :

- Le nombre de documents dans chaque collection.
- Le type BSON des champs `date`.
- La structure GeoJSON des positions des ruches.
- La présence d'une observation contenant le mot `frelon`.

Résultat attendu :

```text
VERIFICATION REUSSIE
```

### Preuve de vérification (J1-01)

Sortie observée lors de la vérification de l'environnement (`docker compose ps`, `scripts/verify_data.js` et `redis-cli PING`) :

```text
$ docker compose ps
NAME                  IMAGE                COMMAND                  SERVICE    CREATED       STATUS       PORTS
queenbee-mongodb      mongo:7              "docker-entrypoint.s…"   mongodb    3 hours ago   Up 3 hours   127.0.0.1:27017->27017/tcp
queenbee-postgresdb   postgres:17-alpine   "docker-entrypoint.s…"   postgres   3 hours ago   Up 3 hours   127.0.0.1:5432->5432/tcp
queenbee-redis        redis:7-alpine       "docker-entrypoint.s…"   redis      5 hours ago   Up 4 hours   127.0.0.1:6379->6379/tcp

$ docker exec queenbee-redis redis-cli PING
PONG

$ docker exec -i queenbee-mongodb mongosh queenbee --quiet < scripts/verify_data.js
==================================
 VERIFICATION DES DONNEES QUEENBEE
==================================

hives : 5 / 5 documents
inspections : 5 / 5 documents
measures : 10 / 10 documents

Dates BSON :
Inspections avec date incorrecte : 0
Mesures avec date incorrecte     : 0

Positions GeoJSON incorrectes : 0
Inspections contenant 'frelon' : 1

==================================
VERIFICATION REUSSIE
==================================
```

## 6. Accéder à MongoDB

Ouvrir le shell MongoDB :

```bash
docker exec -it queenbee-mongodb mongosh queenbee
```

Quelques commandes utiles :

```javascript
// Afficher les collections
show collections

// Compter les documents
db.hives.countDocuments()
db.inspections.countDocuments()
db.measures.countDocuments()

// Afficher les ruches
db.hives.find().pretty()

// Afficher une ruche précise
db.hives.findOne({ code: "RU-0142" })

// Afficher les inspections
db.inspections.find().pretty()

// Afficher les mesures
db.measures.find().pretty()

// Quitter le shell
exit
```

**Base de données :** `queenbee`

## 7. Accéder à Redis

Redis est sécurisé (J3-07) : mot de passe, utilisateurs ACL, port non exposé.
Ouvrir le terminal Redis en administrateur (le mot de passe généré est lu dans
le conteneur, il n'est ni tapé ni affiché) :

```bash
docker exec -it queenbee-redis sh /redis/cli.sh admin
```

Avec un compte limité : `sh /redis/cli.sh api` (utilisateur de l'API) ou
`sh /redis/cli.sh alertes` (abonnement aux alertes seulement). Une commande
peut suivre : `docker exec queenbee-redis sh /redis/cli.sh api PING`.

Sans authentification, Redis répond `NOAUTH Authentication required.`
Pour développer sans durcissement (port 6379 ouvert, sans mot de passe, par
exemple pour lancer `npm test` depuis la machine) :
`docker compose -f docker-compose.yml up -d`.

Tester la connexion :

```redis
PING
```

Résultat attendu :

```text
PONG
```

Tester l'écriture et la lecture :

```redis
SET formation "MongoDB et Redis"
GET formation
```

Supprimer la clé de test :

```redis
DEL formation
```

Quitter Redis :

```redis
EXIT
```

**Accès Redis :**

- Conteneur : `queenbee-redis`
- Port : `6379`, joignable seulement depuis le réseau Docker (pas depuis la machine)
- Utilisateurs : `default` (administrateur), `queenbee-api` (l'API, clés et
  commandes limitées), `alertes-lecteur` (abonnement aux alertes uniquement) ;
  voir [`redis/entrypoint.sh`](redis/entrypoint.sh)

## 8. Consulter les logs

Logs MongoDB :

```bash
docker compose logs -f mongodb
```

Logs Redis :

```bash
docker compose logs -f redis
```

Afficher les logs sans suivre leur évolution :

```bash
docker compose logs mongodb
docker compose logs redis
```

## 9. Arrêter et redémarrer les services

Arrêter les conteneurs sans supprimer les données :

```bash
docker compose stop
```

Redémarrer les conteneurs :

```bash
docker compose start
```

Arrêter et supprimer les conteneurs et le réseau :

```bash
docker compose down
```

### Remise à zéro complète

Pour supprimer également les volumes et toutes les données persistantes :

```bash
docker compose down -v
docker compose up -d
```

Puis réimporter les données :

```bash
./scripts/import_data.sh
```

**Attention :** la commande `docker compose down -v` supprime les volumes Docker et donc les données persistantes de MongoDB et Redis. À utiliser uniquement pour une remise à zéro volontaire.

## 10. Comprendre le modèle de données pédagogique

Le jeu de données fourni dans ce dépôt est un **sous-ensemble pédagogique adapté aux exercices de la formation MongoDB**.

Il reprend les noms de champs utilisés dans les supports de cours :

| Collection | Champs principaux |
|---|---|
| `hives` | `code`, `site`, `espece`, `actif`, `tags`, `position` |
| `inspections` | `ruche_id`, `date`, `etat`, `observations` |
| `measures` | `ruche_id`, `date`, `temperature`, `humidite`, `poids_kg` |

Les inspections contiennent notamment des observations embarquées relatives au couvain, au varroa et aux notes.

Les positions géographiques des ruches utilisent le format GeoJSON :

```javascript
position: {
    type: "Point",
    coordinates: [longitude, latitude]
}
```

Les dates des inspections et des mesures sont converties en BSON Date pendant l'importation.

Les décisions de stockage J1 et le dictionnaire des collections sont
documentés dans [`docs/choix_architecture.md`](docs/choix_architecture.md) et
[`docs/dictionnaire.md`](docs/dictionnaire.md).

### Différence avec le cahier des charges commun QueenBee

Le cahier des charges fonctionnel commun QueenBee présente un modèle métier plus large, comprenant notamment :

- Les utilisateurs et leurs rôles.
- Les ruches et les capteurs associés.
- Les sites et les coopératives.
- Les mesures IoT.
- Les inspections.
- Les récoltes.
- Les alertes.
- La gestion des données hors ligne et leur synchronisation.

Le format de message capteur présenté dans le cahier des charges utilise notamment les champs suivants :

| Cahier des charges commun | Modèle pédagogique MongoDB |
|---|---|
| `hive_id` | `ruche_id` |
| `timestamp` | `date` |
| `weight_kg` | `poids_kg` |
| `temp_internal_c` | `temperature` |
| `humidity_pct` | `humidite` |

Le cahier des charges comporte également d'autres informations, comme `site_id`, `temp_external_c`, `acoustic_activity_score` et `battery_pct`, qui ne sont pas présentes dans notre jeu de données initial.

**Le dépôt ne constitue donc pas l'implémentation complète du modèle métier QueenBee.** Il sert de support pratique à l'apprentissage de MongoDB et Redis, en cohérence avec les exemples présentés pendant le cours.

## 11. Volume des données et démonstration des performances

Le jeu de données initial contient seulement 20 documents.

Ce volume réduit est volontaire. Il permet aux étudiants de comprendre la structure des documents, d'effectuer des requêtes, de réaliser des agrégations et de manipuler les différents types d'index.

En revanche, ces 20 documents ne sont pas suffisants pour tirer des conclusions pertinentes sur les performances de l'indexation.

Le script `scripts/indexes.js` permet de comparer un parcours complet et un parcours indexé sur le jeu actuel, et de tester les index géospatial et texte. Les 20 documents du jeu initial ne suffisent toutefois pas à tirer des conclusions de performance représentatives.

Pour des démonstrations de performances plus fiables, utiliser un jeu de données plus volumineux :

- Comparaison `COLLSCAN` et `IXSCAN`.
- Analyse des documents examinés et retournés.
- Utilisation de `explain("executionStats")`.
- Comparaison avant et après création d'index.

Le dépôt de départ reste ainsi léger et facile à installer pour tous les étudiants.

Le protocole d'indexation avant/après, les index composé, géospatial et texte,
ainsi que le tableau de résultats sont disponibles dans
[`docs/rapport_index.md`](docs/rapport_index.md). Pour exécuter les mesures
depuis PowerShell, utiliser la commande indiquée dans ce rapport.

Pour générer le jeu reproductible requis par J1-06 avant la mesure des index :

```powershell
Get-Content -Raw scripts/generate_measures.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

Le script génère 115 200 mesures pour 400 ruches avec une graine fixe et des
dates sur les trois jours précédant son exécution. Il supprime uniquement les
documents des ruches synthétiques `RU-0500` à `RU-0899` avant de les recréer.

### Ordre d'exécution des preuves J1

1. Après l'import initial, lancer `scripts/verify_data.js` : ses compteurs
   vérifient volontairement le jeu initial (5 ruches, 5 inspections,
   10 mesures).
2. Lancer `scripts/j1_crud.js`, puis `mongo/requetes_j1.js` : les requêtes J1-03
   s'appuient sur les trois ruches de test ajoutées par le CRUD.
3. Lancer `scripts/generate_measures.js`, puis `scripts/indexes.js` pour les
   mesures J1-06/J1-07. Après la génération, les compteurs initiaux de
   `verify_data.js` ne sont plus les compteurs attendus.

### Preuves J2

| Réf. | Commande | Preuve |
|---|---|---|
| J2-01, J2-02 | `docker cp mongo/pipelines_j2.js queenbee-mongodb:/tmp/p.js` puis `docker exec queenbee-mongodb mongosh queenbee --quiet --file /tmp/p.js` | [`docs/preuve/j2-01_j2-02_pipelines.md`](docs/preuve/j2-01_j2-02_pipelines.md) |
| J2-03 | `./scripts/appliquer_schemas.sh` | [`docs/preuve/j2-03_validation_schemas.md`](docs/preuve/j2-03_validation_schemas.md) |
| J2-04, J2-05 | `cd api ; npm test` et `node demo/injection_login.js` | [`docs/preuve/j2-04_j2-05_injection_api.md`](docs/preuve/j2-04_j2-05_injection_api.md) |
| J2-06 | `node scripts/simulate_sync.js` (API démarrée) | [`docs/regle_conflits.md`](docs/regle_conflits.md), [`docs/preuve/j2-06_hors_connexion.md`](docs/preuve/j2-06_hors_connexion.md) |
| J2-07 | `docker cp mongo/pagination_j2-07.js queenbee-mongodb:/tmp/p.js` puis `docker exec queenbee-mongodb mongosh --quiet --file /tmp/p.js` ; complément : `scripts/generate_inspections.js` puis `scripts/explain_pagination.js` | [`docs/preuve/j2-07_pagination_curseur.md`](docs/preuve/j2-07_pagination_curseur.md) |
| J2-08 | `./scripts/backup.sh` | [`docs/preuve/j2-08_sauvegarde.md`](docs/preuve/j2-08_sauvegarde.md) |
| Cohérence | `docker cp mongo/controle_coherence.js queenbee-mongodb:/tmp/c.js` puis `docker exec queenbee-mongodb mongosh queenbee --quiet --file /tmp/c.js` | [`docs/controle_coherence.md`](docs/controle_coherence.md) |
| J2-09 | `mongo/indicateur_rejets.js` | [`docs/preuve/j2-09_qualite_tracabilite.md`](docs/preuve/j2-09_qualite_tracabilite.md), [`docs/dictionnaire.md`](docs/dictionnaire.md) |

Appliquer les schémas (J2-03) **après** la génération des mesures (J1-06) :
le script vérifie d'abord que les documents existants sont conformes.

## 12. Informations techniques

| Élément | Configuration |
|---|---|
| MongoDB | `mongo:7` |
| Redis | `redis:7-alpine` |
| API d'inspections | Node.js / Express, voir [`api/README.md`](api/README.md) |
| Base MongoDB | `queenbee` |
| Conteneur MongoDB | `queenbee-mongodb` |
| Conteneur Redis | `queenbee-redis` |
| Port MongoDB | `27017` |
| Port Redis | `6379` |
| Persistance | Volumes Docker |

Cet environnement est destiné à un usage pédagogique local. Il n'est pas configuré pour une utilisation en production.

---

*Formation MongoDB & Redis – Cas pratique QueenBee*  
*ITIS Évry – Mastère 1 Développement*

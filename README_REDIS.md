# TP Redis – Queen Bee

**ITIS Évry – Mastère 1 Développement**  
**MongoDB et Redis – Jour 3 : Accélérer et sécuriser**

---

## 1. Environnement

- Redis 7
- Docker et Docker Compose
- Conteneur : `queenbee-redis`
- Port : `6379`

## 2. Structure du projet

```text
ITIS/
├── data/
│   └── redis_queenbee.json
├── scripts/
│   └── import_redis.sh
├── docker-compose.yml
└── README_REDIS.md
```

## 3. Démarrer Redis

Depuis le répertoire du projet :

```bash
docker compose start redis
```

Vérifier les conteneurs :

```bash
docker compose ps
```

Vérifier que Redis fonctionne :

```bash
docker exec queenbee-redis redis-cli PING
```

Résultat attendu :

```text
PONG
```

## 4. Préparer et importer le dataset

Rendre le script d'importation exécutable :

```bash
chmod +x scripts/import_redis.sh
```

Lancer l'importation :

```bash
./scripts/import_redis.sh
```

Le script importe les données du fichier `data/redis_queenbee.json` dans Redis sans supprimer les autres données de la base.

Les alertes sont contrôlées avant insertion pour éviter les doublons lors des réexécutions séquentielles.

## 5. Structures Redis utilisées

| Structure | Utilisation |
|---|---|
| String | Sessions et compteurs |
| Hash | Informations des ruches |
| Set | Ruches par site |
| Sorted Set | Classement des risques |
| List | File d'alertes |
| String JSON | Cache du tableau de bord |

## 6. Se connecter à Redis

```bash
docker exec -it queenbee-redis redis-cli
```

Pour quitter Redis :

```redis
EXIT
```

## 7. Vérifier les ruches (Hash)

```redis
HGETALL ruche:RU-0142
HGETALL ruche:RU-0202
```

## 8. Vérifier les ruches par site (Set)

```redis
SMEMBERS site:Kolda-03:ruches
SMEMBERS site:Tambacounda-01:ruches
```

## 9. Consulter le classement des risques (Sorted Set)

```redis
ZREVRANGE risque 0 -1 WITHSCORES
```

## 10. Consulter la file d'alertes (List)

```redis
LRANGE file:envois 0 -1
GET alerte:1042
```

## 11. Sessions et expiration TTL

```redis
GET session:a1b2c3
TTL session:a1b2c3
```

Durée de vie configurée : 1 800 secondes (30 minutes).

## 12. Compteurs de sécurité

```redis
GET login_failures:user01
TTL login_failures:user01
```

Durée de vie configurée : 900 secondes (15 minutes).

## 13. Rate Limiting

```redis
GET ratelimit:192.0.2.10
TTL ratelimit:192.0.2.10
```

Durée de vie configurée : 60 secondes.

## 14. Cache du tableau de bord

```redis
GET synthese:Kolda-03
TTL synthese:Kolda-03
```

Durée de vie configurée : 300 secondes (5 minutes).

## 15. Pub/Sub – Diffusion des alertes

Dans un premier terminal Redis :

```redis
SUBSCRIBE queenbee:alertes
```

Dans un deuxième terminal Redis :

```redis
PUBLISH queenbee:alertes "Alerte critique sur la ruche RU-0202"
```

Le message est reçu par les abonnés connectés au moment de sa publication.

**Attention :** Redis Pub/Sub ne conserve pas les messages pour les abonnés déconnectés.

## 16. Diagnostic et statistiques

Vérifier la disponibilité :

```redis
PING
```

Consulter les informations mémoire :

```redis
INFO memory
```

Consulter les statistiques :

```redis
INFO stats
```

Compter les clés :

```redis
DBSIZE
```

Parcourir les clés :

```redis
SCAN 0
```

## 17. Persistance Redis

Déclencher une sauvegarde en arrière-plan :

```redis
BGSAVE
```

Consulter la date de la dernière sauvegarde :

```redis
LASTSAVE
```

## 18. Architecture globale Queen Bee

| Composant | Responsabilité |
|---|---|
| PostgreSQL + PostGIS | Gestion des utilisateurs, sites et ruches |
| MongoDB | Stockage des inspections et mesures des capteurs |
| Redis | Cache, sessions, compteurs de sécurité et alertes |

Chaque technologie répond à un besoin spécifique dans l'architecture.

## 19. Objectifs pédagogiques

À la fin de ce TP, l'étudiant doit être capable de :

- Comprendre le fonctionnement de Redis.
- Manipuler les structures String, Hash, List, Set et Sorted Set.
- Organiser et consulter des données dans Redis.
- Configurer et contrôler une expiration TTL.
- Mettre en place un cache avec le modèle Cache-Aside.
- Comprendre la gestion des sessions et des compteurs de sécurité.
- Présenter le principe du Rate Limiting.
- Utiliser Redis Pub/Sub pour diffuser des alertes.
- Consulter les statistiques et les informations de persistance.
- Identifier la place de Redis dans une architecture multi-bases de données.

---

**Projet pédagogique – ITIS Évry – Mastère 1 Développement**  
**Module : MongoDB et Redis – Jour 3**1~# TP Redis – Queen Bee

**ITIS Évry – Mastère 1 Développement**  
**MongoDB et Redis – Jour 3 : Accélérer et sécuriser**

---

## 1. Environnement

- Redis 7
- Docker et Docker Compose
- Conteneur : `queenbee-redis`
- Port : `6379`

## 2. Structure du projet

```text
ITIS/
├── data/
│   └── redis_queenbee.json
├── scripts/
│   └── import_redis.sh
├── docker-compose.yml
└── README_REDIS.md
```

## 3. Démarrer Redis

Depuis le répertoire du projet :

```bash
docker compose start redis
```

Vérifier les conteneurs :

```bash
docker compose ps
```

Vérifier que Redis fonctionne :

```bash
docker exec queenbee-redis redis-cli PING
```

Résultat attendu :

```text
PONG
```

## 4. Préparer et importer le dataset

Rendre le script d'importation exécutable :

```bash
chmod +x scripts/import_redis.sh
```

Lancer l'importation :

```bash
./scripts/import_redis.sh
```

Le script importe les données du fichier `data/redis_queenbee.json` dans Redis sans supprimer les autres données de la base.

Les alertes sont contrôlées avant insertion pour éviter les doublons lors des réexécutions séquentielles.

## 5. Structures Redis utilisées

| Structure | Utilisation |
|---|---|
| String | Sessions et compteurs |
| Hash | Informations des ruches |
| Set | Ruches par site |
| Sorted Set | Classement des risques |
| List | File d'alertes |
| String JSON | Cache du tableau de bord |

## 6. Se connecter à Redis

```bash
docker exec -it queenbee-redis redis-cli
```

Pour quitter Redis :

```redis
EXIT
```

## 7. Vérifier les ruches (Hash)

```redis
HGETALL ruche:RU-0142
HGETALL ruche:RU-0202
```

## 8. Vérifier les ruches par site (Set)

```redis
SMEMBERS site:Kolda-03:ruches
SMEMBERS site:Tambacounda-01:ruches
```

## 9. Consulter le classement des risques (Sorted Set)

```redis
ZREVRANGE risque 0 -1 WITHSCORES
```

## 10. Consulter la file d'alertes (List)

```redis
LRANGE file:envois 0 -1
GET alerte:1042
```

## 11. Sessions et expiration TTL

```redis
GET session:a1b2c3
TTL session:a1b2c3
```

Durée de vie configurée : 1 800 secondes (30 minutes).

## 12. Compteurs de sécurité

```redis
GET login_failures:user01
TTL login_failures:user01
```

Durée de vie configurée : 900 secondes (15 minutes).

## 13. Rate Limiting

```redis
GET ratelimit:192.0.2.10
TTL ratelimit:192.0.2.10
```

Durée de vie configurée : 60 secondes.

## 14. Cache du tableau de bord

```redis
GET synthese:Kolda-03
TTL synthese:Kolda-03
```

Durée de vie configurée : 300 secondes (5 minutes).

## 15. Pub/Sub – Diffusion des alertes

Dans un premier terminal Redis :

```redis
SUBSCRIBE queenbee:alertes
```

Dans un deuxième terminal Redis :

```redis
PUBLISH queenbee:alertes "Alerte critique sur la ruche RU-0202"
```

Le message est reçu par les abonnés connectés au moment de sa publication.

**Attention :** Redis Pub/Sub ne conserve pas les messages pour les abonnés déconnectés.

## 16. Diagnostic et statistiques

Vérifier la disponibilité :

```redis
PING
```

Consulter les informations mémoire :

```redis
INFO memory
```

Consulter les statistiques :

```redis
INFO stats
```

Compter les clés :

```redis
DBSIZE
```

Parcourir les clés :

```redis
SCAN 0
```

## 17. Persistance Redis

Déclencher une sauvegarde en arrière-plan :

```redis
BGSAVE
```

Consulter la date de la dernière sauvegarde :

```redis
LASTSAVE
```

## 18. Architecture globale Queen Bee

| Composant | Responsabilité |
|---|---|
| PostgreSQL + PostGIS | Gestion des utilisateurs, sites et ruches |
| MongoDB | Stockage des inspections et mesures des capteurs |
| Redis | Cache, sessions, compteurs de sécurité et alertes |

Chaque technologie répond à un besoin spécifique dans l'architecture.

**Projet pédagogique – ITIS Évry – Mastère 1 Développement**  
**Module : MongoDB et Redis – Jour 3**

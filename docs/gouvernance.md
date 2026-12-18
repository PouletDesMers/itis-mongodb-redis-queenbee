# Fiche de gouvernance des données - QueenBee - Groupe Clément, Aimé Césaire, Riantsoa, Brice

> J3-09 · 18/12/2026 · rédigée par Brice (gouvernance). Construite à partir des livrables J1 à J3 ; chaque règle renvoie au fichier qui l'applique.
> Principe directeur : **Redis n'est jamais la source de vérité**, et une donnée n'entre dans une base ou un cache
> que si on sait la décrire, la classer, la protéger, la tracer et décider combien de temps on la garde.
> Légende : ✅ appliqué dans le code · ❌ à faire (limite assumée).

## 1. Catalogue

| Donnée | Où | Contenu | Source de vérité | Détail |
|---|---|---|---|---|
| `hives` | MongoDB | 411 ruches : code, site, espèce, position GPS, tags | copie opérationnelle (référentiel commun : PostgreSQL) | [dictionnaire](dictionnaire.md#hives) |
| `inspections` | MongoDB | visites, observations imbriquées, références de photos, traçabilité | **oui** | [dictionnaire](dictionnaire.md#inspections) |
| `measures` | MongoDB | 115 210 mesures (température, humidité, poids), 96 par ruche et par jour | **oui** | [dictionnaire](dictionnaire.md#measures) |
| `users` | MongoDB | 2 comptes de démonstration : login, rôle, mot de passe **haché** (scrypt + sel) | copie de démonstration (référentiel commun : PostgreSQL) | [dictionnaire](dictionnaire.md) |
| `sites_ref` | MongoDB | référentiel climatique des 8 sites (contrôle de cohérence) | copie (source : PostgreSQL) | [dictionnaire](dictionnaire.md) |
| `rejets` | MongoDB | journal des saisies refusées | oui (journal) | [dictionnaire](dictionnaire.md) |
| `ruche:<code>`, `risque`, `file:envois` | Redis | dernier état, classement par risque, file d'alertes | **non** (reconstruits depuis MongoDB) | [preuve J3-01](preuve/j3-01_j3-07_j3-08_redis.md) |
| `synthese:<site>`, `verrou:synthese:<site>` | Redis | cache du tableau de bord, verrou anti-avalanche | non | [preuve J3-02](preuve/j3-02_j3-03_cache.md) |
| `session:<jti>`, `echecs:login:<empreinte>`, `echecs:ip:<empreinte>`, `debit:<empreinte>:<minute>` | Redis | sessions, compteurs d'échecs, limitation de débit | non | [preuve J3-04 à J3-06](preuve/j3-04_05_06_securite_api.md) |
| `alertes:<site>` | Redis (canal) | alertes d'inspection critique, **rien n'est stocké** | non | [preuve J3-08](preuve/j3-01_j3-07_j3-08_redis.md) |
| Utilisateurs, sites, récoltes | PostgreSQL + PostGIS | référentiel commun | oui | hors périmètre du TP ([choix](choix_architecture.md)) |

## 2. Classification

| Niveau | Données | Justification |
|---|---|---|
| **Sensible** | `hives.position` (GPS) | Localise un rucher : risque de **vol de ruches**. Jamais exposée par l'API, absente de Redis et des alertes. Les sauvegardes qui la contiennent sont hors du dépôt (`backups/` ignoré). |
| **Sensible** | `observations[].photos` | Une photo peut montrer une personne, une plaque ou un lieu identifiable. Seule une référence de fichier est stockée, pas l'image. |
| **Personnelle (pseudonymisée)** | `inspections.auteur` | Identifie une personne indirectement : format `u-xxxx`, un nom ou un e-mail est refusé (400). |
| **Personnelle (secret)** | mots de passe, jetons de session | Mots de passe des comptes hachés (scrypt + sel), jamais en clair ni journalisés ; jeton = identifiant aléatoire (`jti`) révocable ; secrets Redis, de session et mot de passe de démonstration générés hors dépôt. |
| **Personnelle** | `users.login`, adresse IP du client | Servent au blocage (J3-05) et à la limitation (J3-06), mais n'apparaissent dans Redis que sous forme d'**empreinte** (voir 7). |
| Interne | mesures, inspections (état, notes), clés Redis | Utiles à l'exploitation, sans identité. Une note libre peut contenir une donnée personnelle : elle n'est jamais recopiée dans les journaux ni les alertes. |
| Public | espèce, pays et climat des sites | Information générale, sans risque. |

## 3. Qualité

| Règle | Où elle est codée | Comment on la mesure |
|---|---|---|
| Types, champs obligatoires, bornes (humidité 0–100 %, poids > 0…) | Schéma JSON MongoDB `strict/error` (`mongo/schemas/`) | 9 documents invalides refusés, 115 210 conformes ([J2-03](preuve/j2-03_validation_schemas.md)) |
| Pas de doublon | Index uniques `code_unique`, `ruche_id_1_date_-1`, `client_uuid_unique` | Rejeu → 200 sans doublon, autre contenu → 409 |
| Plausibilité (climat du site et du mois, sauts, dates) | `api/src/coherence.js` + `sites_ref` | -2 °C à Kolda en décembre → 422 ; audit à chaque démarrage : 0 doublon, 0 valeur impossible ([contrôle](controle_coherence.md)) |
| Entrées sûres (pas de clé `$`, types contrôlés) | `api/src/validation.js` | Injection `{"$ne": null}` → 400 ([J2-04](preuve/j2-04_j2-05_injection_api.md)) |
| Cache juste | Invalidation de `synthese:<site>` à chaque inspection ; import de démonstration isolé sous `exemple:` | MISS puis HIT avec les vrais chiffres ([J3-02](preuve/j3-02_j3-03_cache.md)) |
| Indicateur | `mongo/indicateur_rejets.js` | Taux de rejet par motif |

## 4. Traçabilité

- **Champs d'audit** posés par le serveur à la création (`$setOnInsert`) : `auteur` (qui), `cree_le` / `modifie_le` (quand), `origine` (d'où : `app_terrain`, `api`, `import`, `script`), `version` (conflits hors connexion). ✅
- **Journal des rejets** (`rejets`) : route, code HTTP, motif, noms des champs reçus ; **ni le corps brut ni l'adresse IP**. ✅
- **Conservation** : 90 jours, purge automatique par l'index TTL `rejets_ttl_90j`. ✅
- Fusion de conflit notée dans le document (J2-06). ✅
- ❌ Les routes métier ne sont pas encore protégées par la session : `auteur` est déclaré par l'application (`u-anonyme` par défaut) au lieu d'être tiré du compte connecté.

## 5. Accès et sécurité

| Rôle (cahier des charges commun) | Besoin | Principe |
|---|---|---|
| Apiculteur (app terrain) | écrire ses inspections et mesures | moindre privilège : écriture, pas d'administration |
| Coordinateur | lire le tableau de bord, prioriser les ruches | lecture des synthèses |
| Gestionnaire | consulter les rapports | lecture |
| Administrateur | comptes, référentiel | seul rôle à droits étendus |

- **Redis** ✅ : mot de passe obligatoire (`NOAUTH` sinon), port non exposé, utilisateurs ACL **limités** : `queenbee-api` (8 préfixes de clés, ~30 commandes, ni `CONFIG` ni `KEYS`), `alertes-lecteur` (abonnement seul). Preuve des refus `NOPERM` : [J3-07](preuve/j3-01_j3-07_j3-08_redis.md).
- **Secrets** ✅ : générés au premier démarrage dans un volume Docker, jamais dans le dépôt (`.env` ignoré par Git), lus dans le conteneur (pas en paramètre visible dans `ps`).
- **Injection** ✅ : corrigée et démontrée (J2-04), y compris sur `/auth/login` (400).
- **Authentification** ✅ (J3-04 à J3-06) : session de 15 min révocable (`/auth/logout`) ; **blocage après 5 échecs** (429 pendant 15 min, même avec le bon mot de passe) ; **60 requêtes par minute et par IP** (429 + `Retry-After`). Comptes de démonstration créés au démarrage, mot de passe généré dans le volume des secrets.
- ❌ **MongoDB sans authentification** dans le Docker du TP (port limité à `127.0.0.1`). À faire : activer l'authentification et un compte `readWrite` limité à la base `queenbee` pour l'API.
- ❌ **Chiffrement** : pas de TLS entre l'API et les bases (réseau Docker local), archives de sauvegarde non chiffrées. À prévoir en production.

## 6. Cycle de vie et rétention

| Donnée | Durée de vie | Suppression |
|---|---|---|
| `synthese:<site>` | 300 s ± 30 s | expiration, ou `DEL` à chaque inspection du site |
| `verrou:synthese:<site>` | 10 s | expiration, ou libération par son propriétaire (Lua) |
| `ruche:<code>` | 24 h, renouvelée à chaque mesure | expiration (ruche muette = état périmé) |
| `session:<jti>` / `echecs:*` / `debit:*` | 900 s (= le jeton) / 900 s / 60 s | expiration ; `DEL session:<jti>` à la déconnexion (révocation) ; compteur du login remis à zéro après un succès |
| `alertes:<site>` | 0 (pub/sub) | rien n'est stocké |
| `rejets` | 90 jours | index TTL |
| `measures` | conservées brutes dans le TP | ❌ à décider : agréger par jour au-delà d'un an, puis supprimer le brut |
| `inspections` | conservées | ❌ durée légale à vérifier (responsable : administrateur) |

## 7. Conformité et souveraineté

- **Minimisation** ✅ : auteur pseudonyme ; journal sans contenu ni IP ; alerte limitée à `type`, `ruche_id`, `site`, `date`, `inspection_id` (ni auteur, ni note).
- **Pas de donnée personnelle en clair dans les clés Redis** ✅ : le cahier demande un compteur **par login et par adresse IP** (J3-05, J3-06) ; la clé contient une **empreinte HMAC-SHA256** calculée avec un secret (`empreinte()` dans `api/src/auth.js`), par exemple `echecs:ip:559cdd63932da9ac`. Un simple SHA-256 ne suffirait pas : une adresse IPv4 se retrouve par force brute. Seules exceptions : les clés **fictives** de l'exercice de l'enseignant chargées par l'import (`echecs:apiculteur_A`, `debit:192.0.2.10:…`, adresses réservées à la documentation), qui expirent en moins de 15 minutes.
- **Consentement** : à recueillir à la création du compte (photos, géolocalisation) — à vérifier, responsable : administrateur.
- **Cadre applicable** : RGPD (établissement en France) et lois des trois pays hôtes des sites (`sites_ref`) : Sénégal (loi n° 2008-12 sur les données personnelles), Côte d'Ivoire et Cameroun — **à vérifier** par l'administrateur avec un juriste, notamment le pays où les sauvegardes peuvent être stockées.

## 8. Continuité

- **Source de vérité** : MongoDB pour les inspections et les mesures. Redis peut être vidé sans perte : la route de synthèse passe en `X-Cache: BYPASS`, une inspection est enregistrée (201) même si Redis est en panne.
- **Sauvegarde testée** ✅ : `scripts/backup.sh`, restauration dans une base de test, **115 633 documents avant et après**, index et validateurs restaurés ([J2-08](preuve/j2-08_sauvegarde.md)).
- **Ce qui est perdu en cas de panne** : Redis → caches, classement, file, sessions (les utilisateurs se reconnectent) et les alertes émises pendant la panne (pub/sub non durable). MongoDB (un seul serveur) → tout ce qui a été écrit depuis la dernière sauvegarde.
- **Objectif de perte acceptable** : 24 h pour les mesures capteurs, aucune perte pour une inspection confirmée (201). ❌ Atteignable seulement avec un replica set de 3 nœuds en `w: "majority"` et une sauvegarde quotidienne hors serveur.

## 9. Responsabilités

| Données | Propriétaire |
|---|---|
| `measures`, `synthese:*`, `verrou:*`, rapport de mesure | **Clément** |
| `inspections`, `users`, `session:*`, `echecs:*`, `debit:*` | **Aimé Césaire** |
| `hives`, `sites_ref`, `ruche:*`, `risque`, `file:*`, `alertes:*`, secrets et ACL Redis | **Riantsoa** |
| Fiche de gouvernance, dictionnaire, schémas de validation, sauvegarde, `rejets` (rétention) | **Brice** |

## 10. Décisions et limites

**Les 3 décisions les plus importantes**

1. **Redis n'est jamais la source de vérité.** Tout ce qu'il contient se reconstruit depuis MongoDB ou se perd sans gravité ; une panne Redis ne bloque aucune écriture (code : `getOrSetSynthese`, `publierAlerte`).
2. **Minimisation partout** : auteur pseudonyme, journal sans contenu ni IP, alertes sans donnée personnelle, aucun identifiant personnel en clair dans une clé Redis.
3. **Moindre privilège et secrets hors dépôt** : Redis protégé, comptes ACL limités (preuves `NOPERM`), secrets générés automatiquement ; la donnée est vérifiée deux fois (API puis schéma MongoDB).

**Ce qui reste à faire**

- Authentification MongoDB avec un compte limité pour l'API ; TLS et chiffrement des sauvegardes.
- Protéger les routes métier par la session, puis tirer `auteur` du compte connecté ; déplacer les comptes vers PostgreSQL (référentiel commun).
- Politique de rétention des mesures brutes et des inspections ; cadre légal des pays hôtes à faire vérifier.
- Réplication (3 nœuds, `w: "majority"`) et sauvegarde planifiée hors serveur.

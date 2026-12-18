# J1-08 / J2-09 — Dictionnaire de données

> Mis à jour au jour 2 (J2-09) : champs d'idempotence et de traçabilité des
> inspections, collection `rejets`, règles de qualité appliquées par le schéma
> JSON (J2-03) et par l'API. Puis contrôle de cohérence : collection `sites_ref`,
> doublons impossibles, règles de plausibilité (voir
> [`controle_coherence.md`](controle_coherence.md)).

Les données d'exemple sont synthétiques. Les champs `_id` sont générés par
MongoDB. Le générateur J1 utilise une graine fixe pour ses valeurs, et une
période de trois jours calculée relativement au jour UTC de son exécution.

## `hives`

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique MongoDB. | Interne |
| `code` | String | Oui | Identifiant métier unique, ex. `RU-0142` ; garanti par l'index unique `code_unique`. | Interne |
| `site` | String | Oui | Référence au site, ex. `Kolda-03`. | Interne |
| `espece` | String | Oui | Espèce de l'abeille, ex. `Apis mellifera`. | Public |
| `actif` | Boolean | Oui | Indique si la ruche est en activité. | Interne |
| `tags` | Array\<String\> | Oui | Étiquettes opérationnelles, ex. `["colline", "ombre"]`. | Interne |
| `position` | Object | Oui | Position GeoJSON de type `Point`. | **Sensible** — localisation d'un rucher : risque de vol de ruches, ne pas exposer publiquement |
| `position.type` | String | Oui | Type GeoJSON ; `Point` dans le jeu fourni. | Interne |
| `position.coordinates` | Array\<Double\> | Oui | `[longitude, latitude]`, ex. `[-14.95, 12.88]`. | **Sensible** — localisation précise (vol de ruches) |
| `derniere_maintenance` | Date ou Null | Non | Date de maintenance ; champ absent sur les ruches sans valeur renseignée. | Interne |

## `inspections`

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique de l'inspection. | Interne |
| `ruche_id` | String | Oui | Référence à `hives.code`, ex. `RU-0142`. | Interne |
| `date` | Date | Oui | Date et heure de visite, ex. `2026-12-16T09:00:00Z`. | Interne |
| `etat` | String | Oui | État observé : `bon`, `surveillance` ou `critique` dans les exemples. | Interne |
| `observations` | Array\<Object\> | Oui | Observations de la visite, de types différents. | Interne |
| `observations[].type` | String | Oui | Type d'observation : `couvain`, `varroa` ou `note` dans les exemples. | Interne |
| `observations[].etat` | String | Selon le type | État du couvain, ex. `compact` ou `irregulier`. | Interne |
| `observations[].niveau` | Number | Selon le type | Niveau observé pour le varroa, ex. `2`, `5` ou `8`. | Interne |
| `observations[].photos` | Array\<String\> | Non | Noms ou références de photos, ex. `["varroa_0142.jpg"]`. Les fichiers binaires ne sont pas stockés dans MongoDB. | **Sensible** — une photo peut montrer des personnes ou des lieux identifiables |
| `observations[].texte` | String | Selon le type | Note libre de l'inspection (2 000 caractères max). | Interne — peut contenir des informations opérationnelles |
| `client_uuid` | String (UUID) | Non (oui via l'API) | Identifiant généré par l'application terrain hors connexion ; clé d'idempotence, index unique `client_uuid_unique`. Ex. `5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb`. | Interne |
| `version` | Int | Non (oui via l'API) | Version du document, `1` à la création ; sert à la détection de conflit (J2-06). | Interne |
| `auteur` | String | Non (oui via l'API) | **Traçabilité** — identifiant pseudonyme de l'auteur de la saisie, format `u-xxxx`, ex. `u-1042`. Jamais un nom ni un e-mail (minimisation). `u-anonyme` tant que les sessions (J3-04) ne fournissent pas l'utilisateur. | Personnelle (pseudonymisée) |
| `origine` | String | Non (oui via l'API) | **Traçabilité** — canal de saisie : `app_terrain`, `api`, `import`, `script`. | Interne |
| `cree_le` | Date | Non (oui via l'API) | **Traçabilité** — date de création du document, posée par le serveur (`$setOnInsert`). | Interne |
| `modifie_le` | Date | Non (oui via l'API) | **Traçabilité** — date de dernière modification ; égale à `cree_le` à la création. | Interne |

## `measures`

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique MongoDB. | Interne |
| `ruche_id` | String | Oui | Référence à `hives.code`, ex. `RU-0142`. Avec `date` : **unique** (index `ruche_id_1_date_-1`), une seule mesure par ruche et par instant. | Interne |
| `date` | Date | Oui | Date et heure de la mesure. | Interne |
| `temperature` | Number (entier ou décimal) | Oui | Température intérieure en degrés Celsius, ex. `34.5`. De 0 à 60 °C (schéma), et au-dessus du minimum plausible du site pour le mois (API). | Interne |
| `humidite` | Number (entier ou décimal) | Oui | Humidité en pourcentage, ex. `65`. | Interne |
| `poids_kg` | Number (entier ou décimal) | Oui | Poids mesuré en kilogrammes, ex. `28.4`. | Interne |

## `users` (comptes de démonstration, J3-04)

Copie de démonstration : dans le cahier des charges commun, les utilisateurs et
leurs rôles restent dans PostgreSQL. Créés ou mis à jour à chaque démarrage de
l'API (`api/demo/creer_utilisateurs.js`, lancé par `redis/demarrer_api.sh`).

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique. | Interne |
| `login` | String | Oui | Identifiant de connexion, unique (index `login_unique`), ex. `apiculteur_demo`. N'apparaît jamais en clair dans une clé Redis (empreinte). | Personnelle |
| `role` | String | Oui | `apiculteur` ou `coordinateur`. | Interne |
| `mot_de_passe` | String | Oui | `sel:hachage` scrypt en hexadécimal ; jamais le mot de passe en clair. | **Secret** |

## `sites_ref` (référentiel climatique des sites, contrôle de cohérence)

Copie en MongoDB du référentiel des sites (la source reste PostgreSQL dans le
cahier des charges commun). Chargée par `mongo/referentiel_sites.js`.

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | String | Oui | Nom du site, égal à `hives.site`, ex. `Kolda-03`. | Interne |
| `pays` | String | Oui | Ex. `Sénégal`. | Public |
| `centre` | Object (GeoJSON `Point`) | Oui | Centre du site ; une ruche du site doit être à moins de `rayon_km`. | Interne |
| `rayon_km` | Int | Oui | Ex. `25`. | Interne |
| `temperature_min_par_mois` | Array\<Int\> (12) | Oui | Minimum plausible dans une ruche, de janvier à décembre, ex. Kolda `[9, 11, …, 9]`. | Public |
| `temperature_max_ruche` | Int | Oui | Maximum plausible, `50`. | Public |

## `rejets` (journal des documents refusés, J2-09)

Alimentée par l'API à chaque saisie refusée. Rétention : **90 jours**, purge
automatique par l'index TTL `rejets_ttl_90j` sur `date`.
Minimisation : ni corps de requête brut (une note peut contenir des données
personnelles), ni adresse IP.

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique. | Interne |
| `date` | Date | Oui | Date du refus ; porte l'index TTL. | Interne |
| `route` | String | Oui | Route appelée, ex. `POST /inspections`. | Interne |
| `code_http` | Int | Oui | Code renvoyé : `400` (entrée invalide ou schéma), `404` (ruche inconnue), `409` (conflit d'idempotence ou doublon), `422` (donnée incohérente). | Interne |
| `motif` | String | Oui | Raison du refus, ex. `Ruche introuvable.` ; pour un `422`, préfixé par la règle, ex. `TEMPERATURE_IMPOSSIBLE : …`. | Interne |
| `champs_recus` | Array\<String\> | Oui | Noms des champs reçus (20 max), sans leurs valeurs. | Interne |
| `client_uuid` | String | Non | UUID reçu s'il est une chaîne de 36 caractères max. | Interne |
| `ruche_id` | String | Non | Code de ruche reçu s'il est une chaîne (jamais un objet d'opérateur). | Interne |

## Règles de qualité appliquées (J2-03, J2-09)

| Règle | Où elle est codée | Effet |
|---|---|---|
| Champs obligatoires, types BSON, `date` en BSON Date | Schéma JSON (`mongo/schemas/*.schema.js`), `collMod` en `strict` / `error` | Insertion ou mise à jour refusée (code 121) |
| `temperature` entre 0 et 60 °C (aucun site QueenBee n'atteint 0 °C), `humidite` entre 0 et 100 %, `poids_kg` > 0 et ≤ 200 | Schéma `measures` | Refus des valeurs physiquement impossibles |
| Ruche : code `RU-0000`, site, `actif` booléen, position `[longitude, latitude]` dans les bornes | Schéma `hives` | Refus (code 121) |
| **Pas de doublon** : une mesure par ruche et par instant ; un code par ruche ; un `client_uuid` par inspection | Index uniques `ruche_id_1_date_-1`, `code_unique`, `client_uuid_unique` | Refus (code 11000), même par un script ; l'API répond `200` (rejeu identique) ou `409 DOUBLON` |
| Même inspection (ruche, date, état, observations) sous un autre `client_uuid` | `api/src/app.js` | Refus (409 `DOUBLON`) |
| **Plausibilité** : température possible pour le site et le mois, pas de saut de plus de 10 °C ou 20 kg en une heure, poids de 5 à 150 kg, date ni future ni trop ancienne, varroa ≥ 7/10 incompatible avec l'état « bon » | `api/src/coherence.js` + référentiel `sites_ref` | Refus (422) avec le nom de la règle |
| Toute la base relue avec les mêmes règles | `mongo/controle_coherence.js`, à chaque `docker compose up` | Rapport d'anomalies |
| `etat` ∈ {bon, surveillance, critique} ; `observations[].type` ∈ {couvain, varroa, note} ; varroa 0–10 ; pas de champ inconnu dans une observation | Schéma `inspections` + `api/src/validation.js` | Refus (400) |
| Pas de clé commençant par `$` ou contenant `.` ; types contrôlés | `api/src/validation.js` | Refus (400) avant toute requête : protection contre l'injection (J2-04) |
| Ruche existante (`ruche_id` = un `hives.code`) | `api/src/app.js` | Refus (404) |
| Idempotence : même `client_uuid` + même contenu = rejeu ; contenu différent = conflit | `api/src/app.js` (`upsert` + `$setOnInsert`, index unique) | 200 sans doublon, ou 409 |
| Tout refus est journalisé | `api/src/app.js` → collection `rejets` | Indicateur de rejet : `mongo/indicateur_rejets.js` |

## Règles de qualité du jeu fourni

- `hives.code` identifie une ruche ; les champs `ruche_id` des inspections et
  mesures reprennent cette valeur.
- Les dates sont enregistrées comme BSON Date après import.
- Les coordonnées GeoJSON sont ordonnées longitude puis latitude.
- L'humidité est un pourcentage ; ses bornes (0 à 100) sont appliquées par le
  schéma MongoDB depuis J2-03.
- Les étiquettes de sensibilité décrivent le jeu pédagogique ; elles ne
  constituent pas une classification de sécurité de production.

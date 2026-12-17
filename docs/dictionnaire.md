# J1-08 / J2-09 — Dictionnaire de données

> Mis à jour au jour 2 (J2-09) : champs d'idempotence et de traçabilité des
> inspections, collection `rejets`, règles de qualité appliquées par le schéma
> JSON (J2-03) et par l'API.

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
| `ruche_id` | String | Oui | Référence à `hives.code`, ex. `RU-0142`. | Interne |
| `date` | Date | Oui | Date et heure de la mesure. | Interne |
| `temperature` | Number (entier ou décimal) | Oui | Température en degrés Celsius, ex. `34.5`. | Interne |
| `humidite` | Number (entier ou décimal) | Oui | Humidité en pourcentage, ex. `65`. | Interne |
| `poids_kg` | Number (entier ou décimal) | Oui | Poids mesuré en kilogrammes, ex. `28.4`. | Interne |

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
| `code_http` | Int | Oui | Code renvoyé : `400` (entrée invalide ou schéma), `404` (ruche inconnue), `409` (conflit d'idempotence). | Interne |
| `motif` | String | Oui | Raison du refus, ex. `Ruche introuvable.` | Interne |
| `champs_recus` | Array\<String\> | Oui | Noms des champs reçus (20 max), sans leurs valeurs. | Interne |
| `client_uuid` | String | Non | UUID reçu s'il est une chaîne de 36 caractères max. | Interne |
| `ruche_id` | String | Non | Code de ruche reçu s'il est une chaîne (jamais un objet d'opérateur). | Interne |

## Règles de qualité appliquées (J2-03, J2-09)

| Règle | Où elle est codée | Effet |
|---|---|---|
| Champs obligatoires, types BSON, `date` en BSON Date | Schéma JSON (`mongo/schemas/*.schema.js`), `collMod` en `strict` / `error` | Insertion ou mise à jour refusée (code 121) |
| `temperature` entre -20 et 70 °C, `humidite` entre 0 et 100 %, `poids_kg` > 0 et ≤ 200 | Schéma `measures` | Refus des valeurs physiquement impossibles |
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

# J1-08 — Dictionnaire de données

Les données d'exemple sont synthétiques. Les champs `_id` sont générés par
MongoDB. Le générateur J1 utilise une graine fixe pour ses valeurs, et une
période de trois jours calculée relativement au jour UTC de son exécution.

## `hives`

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique MongoDB. | Interne |
| `code` | String | Oui | Identifiant métier unique, ex. `RU-0142`. | Interne |
| `site` | String | Oui | Référence au site, ex. `Kolda-03`. | Interne |
| `espece` | String | Oui | Espèce de l'abeille, ex. `Apis mellifera`. | Public |
| `actif` | Boolean | Oui | Indique si la ruche est en activité. | Interne |
| `tags` | Array\<String\> | Oui | Étiquettes opérationnelles, ex. `["colline", "ombre"]`. | Interne |
| `position` | Object | Oui | Position GeoJSON de type `Point`. | Interne — localisation |
| `position.type` | String | Oui | Type GeoJSON ; `Point` dans le jeu fourni. | Interne |
| `position.coordinates` | Array\<Double\> | Oui | `[longitude, latitude]`, ex. `[-14.95, 12.88]`. | Interne — localisation |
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
| `observations[].photos` | Array\<String\> | Non | Noms ou références de photos, ex. `["varroa_0142.jpg"]`. Les fichiers binaires ne sont pas stockés dans MongoDB. | Interne |
| `observations[].texte` | String | Selon le type | Note libre de l'inspection. | Interne — peut contenir des informations opérationnelles |

## `measures`

| Champ | Type BSON | Obligatoire | Description et exemple | Sensibilité |
|---|---|---:|---|---|
| `_id` | ObjectId | Oui (généré) | Identifiant technique MongoDB. | Interne |
| `ruche_id` | String | Oui | Référence à `hives.code`, ex. `RU-0142`. | Interne |
| `date` | Date | Oui | Date et heure de la mesure. | Interne |
| `temperature` | Number (entier ou décimal) | Oui | Température en degrés Celsius, ex. `34.5`. | Interne |
| `humidite` | Number (entier ou décimal) | Oui | Humidité en pourcentage, ex. `65`. | Interne |
| `poids_kg` | Number (entier ou décimal) | Oui | Poids mesuré en kilogrammes, ex. `28.4`. | Interne |

## Règles de qualité du jeu fourni

- `hives.code` identifie une ruche ; les champs `ruche_id` des inspections et
  mesures reprennent cette valeur.
- Les dates sont enregistrées comme BSON Date après import.
- Les coordonnées GeoJSON sont ordonnées longitude puis latitude.
- L'humidité est un pourcentage ; les bornes métier de validation seront
  appliquées par le schéma MongoDB dans le livrable J2.
- Les étiquettes de sensibilité décrivent le jeu pédagogique ; elles ne
  constituent pas une classification de sécurité de production.

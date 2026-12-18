# VALIDATION DE SCHÉMA (J2-03)

**Fichiers :**
- [`mongo/schemas/measures.schema.js`](../../mongo/schemas/measures.schema.js) : schéma JSON des mesures
- [`mongo/schemas/inspections.schema.js`](../../mongo/schemas/inspections.schema.js) : schéma JSON des inspections
- [`mongo/schemas/appliquer_schemas.js`](../../mongo/schemas/appliquer_schemas.js) : `collMod` et démonstration des rejets
- [`scripts/appliquer_schemas.sh`](../../scripts/appliquer_schemas.sh) : lanceur, rejouable

```bash
./scripts/appliquer_schemas.sh
```

## Choix

| Choix | Raison |
|---|---|
| `collMod`, pas `createCollection` | Les collections existent déjà et contiennent 115 210 mesures. |
| `validationLevel: "strict"` | Les insertions **et** les mises à jour sont contrôlées. |
| `validationAction: "error"` | Un document invalide est refusé ; `"warn"` le laisserait entrer en le signalant seulement dans les journaux. |
| Contrôle préalable des documents existants | `collMod` ne revalide pas ce qui est déjà en base. Le script compte d'abord les documents non conformes avec le même schéma utilisé comme filtre (`$nor: [schema]`) : **0** pour les deux collections. |
| Bornes « plausibles », pas « normales » | On rejette l'impossible (humidité de 150 %, poids négatif), pas l'anormal : une ruche à 40 °C est une vraie alerte à détecter, pas une erreur de saisie. |
| Racine d'`inspections` ouverte, observations fermées | `additionalProperties: false` sur chaque observation (pas de champ inventé), mais pas à la racine, pour que J2-06 et J2-09 puissent ajouter des champs (typés dans le schéma, facultatifs). |

### Règles de `measures`

| Champ | Règle |
|---|---|
| `ruche_id` | chaîne, motif `^RU-[0-9]{4}$`, **obligatoire** |
| `date` | BSON Date (une chaîne est refusée), **obligatoire** |
| `temperature` | nombre de 0 à 60 °C, **obligatoire** (bornes resserrées lors du contrôle de cohérence : aucun site QueenBee n'atteint 0 °C) |
| `humidite` | nombre de 0 à 100 %, **obligatoire** |
| `poids_kg` | nombre **strictement positif** (`minimum: 0, exclusiveMinimum: true`), 200 kg au plus, **obligatoire** |

> MongoDB applique le brouillon 4 de JSON Schema : `exclusiveMinimum` y est un **booléen** associé à `minimum`. La forme `exclusiveMinimum: 0` est refusée avec l'erreur `FailedToParse`.

### Règles d'`inspections`

`ruche_id`, `date`, `etat` et `observations` sont obligatoires. `etat` ∈ {`bon`, `surveillance`, `critique`}, 50 observations au plus. Dans chaque observation, `type` ∈ {`couvain`, `varroa`, `note`}, le niveau de varroa va de 0 à 10, 20 photos au plus et une note de 2 000 caractères au plus. Les champs `client_uuid`, `version`, `auteur`, `origine`, `cree_le` et `modifie_le` sont typés.

## Résultat (17/12/2026)

```
[measures] documents existants non conformes : 0
[measures] collMod : ok=1
[inspections] documents existants non conformes : 0
[inspections] collMod : ok=1

Validateurs actifs :
  inspections -> strict/error, champs requis : ruche_id, date, etat, observations
  measures -> strict/error, champs requis : ruche_id, date, temperature, humidite, poids_kg
```

### Documents invalides : tous refusés

| Collection | Document | Résultat | Règle non satisfaite (`errInfo`) |
|---|---|---|---|
| measures | `humidite: 150` | **REFUSÉ** (121) | `maximum` 100, valeur 150 |
| measures | `poids_kg: -2` | **REFUSÉ** (121) | `minimum` 0 exclusif, valeur -2 |
| measures | `poids_kg: 0` | **REFUSÉ** (121) | `minimum` 0 exclusif, valeur 0 |
| measures | `temperature: "35"` (chaîne) | **REFUSÉ** (121) | `bsonType`, type `string` reçu |
| measures | `date: "2026-12-17T10:00:00Z"` (chaîne) | **REFUSÉ** (121) | `bsonType: date`, type `string` reçu |
| measures | `poids_kg` absent | **REFUSÉ** (121) | `required`, `missingProperties: ["poids_kg"]` |
| inspections | `etat: "inconnu"` | **REFUSÉ** (121) | `enum` bon / surveillance / critique |
| inspections | observation `{ type: "frelon", nombre: 3 }` | **REFUSÉ** (121) | `enum` sur `type` **et** `additionalProperties: ["nombre"]` |
| inspections | varroa `niveau: 15` | **REFUSÉ** (121) | `maximum` 10, valeur 15 |
| measures | `updateOne` → `humidite: 120` | **REFUSÉ** (121) | la mise à jour est contrôlée aussi (`strict`) |

Exemple d'erreur complète :

```
REFUSE   | measures | humidite = 150 (> 100)
  DocumentValidationFailure (code 121) : Document failed validation
  Raison : [{"operatorName":"properties","propertiesNotSatisfied":[{"propertyName":"humidite",
  "description":"Humidité relative en %, entre 0 et 100","details":[{"operatorName":"maximum",
  "specifiedAs":{"maximum":100},"reason":"comparison failed","consideredValue":150}]}]}]
```

### Documents valides : acceptés

```
ACCEPTE  | measures | mesure valide
ACCEPTE  | inspections | inspection valide
```

Le script les supprime aussitôt avec `deleteOne` sur leur `_id`.

## Lien avec l'API

L'API ([`api/src/validation.js`](../../api/src/validation.js)) applique les mêmes règles **avant** d'écrire et répond `400` avec un message clair. Le schéma MongoDB est la **dernière barrière** : si un document le viole malgré tout (code 121), l'API répond `400` et journalise le refus dans `rejets` (J2-09). Les deux niveaux sont voulus : l'API pour des messages utiles au client, le schéma pour protéger la base contre tout autre écrivain (scripts, imports, shell).

## Limites

- Les bornes de température du schéma (0 à 60 °C) sont absolues, valables pour tous les sites. Le contrôle fin, par site et par mois, est fait par l'API avec le référentiel `sites_ref` : voir [`controle_coherence.md`](../controle_coherence.md). Un schéma `hives` a aussi été ajouté.
- Le schéma ne vérifie pas que `ruche_id` existe dans `hives` : MongoDB n'a pas de clé étrangère. C'est l'API qui le contrôle (réponse `404`).
- Un écrivain qui a le privilège `bypassDocumentValidation` peut contourner le schéma : le compte applicatif ne doit pas l'avoir (fiche de gouvernance, axe 5).

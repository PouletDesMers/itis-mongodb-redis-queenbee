# Modèle de documents

- [Modèle de documents](#modèle-de-documents)
  - [1. Modèle documentaire](#1-modèle-documentaire)
  - [2. Exemples de documents](#2-exemples-de-documents)
    - [`hives`](#hives)
    - [`inspections`](#inspections)
    - [`measures`](#measures)
  - [3. Choix de modélisation](#3-choix-de-modélisation)
    - [Observations dans `inspections` : imbriquer](#observations-dans-inspections--imbriquer)
    - [Mesures capteurs : un document par mesure](#mesures-capteurs--un-document-par-mesure)
    - [Lien ruche / site : référencer](#lien-ruche--site--référencer)
  - [4. Comparaison avec le relationnel](#4-comparaison-avec-le-relationnel)

## 1. Modèle documentaire

```mermaid
erDiagram
    hives ||--o{ inspections : "code -> ruche_id"
    hives ||--o{ measures : "code -> ruche_id"

    hives {
        string code PK
        string site
        string espece
        boolean actif
        array tags
        object position
    }

    inspections {
        string ruche_id FK "référence hives.code"
        date date
        string etat
        array observations "observations[]"
    }

    measures {
        string ruche_id FK "référence hives.code"
        date date
        float temperature
        float humidite
        float poids_kg
    }
```
Generation automatique à partir de la base:

![alt text](img/queenbee_18_12_2026.png)
## 2. Exemples de documents

### `hives`

```json
{
  "code": "RU-0142",
  "site": "Kolda-03",
  "espece": "Apis mellifera",
  "actif": true,
  "tags": ["colline", "ombre"],
  "position": {
    "type": "Point",
    "coordinates": [-14.95, 12.88]
  }
}
```

### `inspections`

```json
{
  "ruche_id": "RU-0142",
  "date": "2026-12-16T09:00:00Z",
  "etat": "bon",
  "observations": [
    { "type": "couvain", "etat": "compact" },
    { "type": "varroa", "niveau": 2, "photos": ["varroa_0142.jpg"] },
    { "type": "note", "texte": "Activite normale. Presence de frelons a surveiller." }
  ]
}
```

*(En base, `date` est converti en BSON `Date`.)*

### `measures`

```json
{
  "ruche_id": "RU-0142",
  "date": "2026-12-16T08:00:00Z",
  "temperature": 34.5,
  "humidite": 65,
  "poids_kg": 28.4
}
```

## 3. Choix de modélisation

### Observations dans `inspections` : imbriquer
Une inspection est toujours saisie, lue et synchronisée d'un seul bloc (notamment hors connexion pour UC-A01). Le nombre d'observations par visite reste faible et borné, et les photos sont stockées sous forme de noms de fichiers/URLs plutôt qu'en binaire : la taille du document reste très loin de la limite de 16 Mo. Imbriquer permet aussi de gérer facilement des formats différents (`couvain`, `varroa`, `note`) sans multiplier les collections.

### Mesures capteurs : un document par mesure
Avec 400 ruches à 96 mesures par jour, on génère 38 400 documents/jour (~1,15 million/mois). On retient le modèle « un document par mesure » utilisé dans le dépôt : la taille de chaque document est fixe et bornée, les insertions sont directes sans mise à jour de tableau, et l'index `{ ruche_id: 1, date: -1 }` suffit pour les requêtes par ruche ou par période. Un regroupement journalier (bucket borné à 96 mesures par document) deviendrait pertinent uniquement si le volume sur plusieurs années rendait la taille des index trop lourde en RAM.

### Lien ruche / site : référencer
Plusieurs ruches appartiennent à un même site dont les données complètes (coopérative, responsable, géométrie) sont gérées dans PostgreSQL. On référence donc uniquement l'identifiant/nom du site (`site`) dans `hives` afin d'éviter la duplication et les mises à jour en cascade.

## 4. Comparaison avec le relationnel

| Aspect | Approche MongoDB (retenue pour inspections/mesures) | Équivalent relationnel (PostgreSQL) |
|---|---|---|
| Inspection complète | 1 document unique, lecture sans jointure | 3 à 4 tables (`inspections`, `observations`, `photos`) + `JOIN` |
| Types d'observations | Schéma flexible dans un même tableau `observations` | Colonnes optionnelles nulles ou tables spécialisées |
| Saisie hors ligne (UC-A01) | Un payload JSON correspond directement au document | Plusieurs insertions transactionnelles coordonnées |
| Référentiels métier | Copie minimale (`hives.code`, `site`) | Cœur relationnel : utilisateurs, sites, coopératives, récoltes |
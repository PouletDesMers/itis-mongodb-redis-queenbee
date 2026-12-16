# Rapport de mesure des index MongoDB

## Protocole

Les mesures portent sur `measures`, avec la même requête et le même tri avant
et après l'index :

```javascript
db.measures.find({ ruche_id: "RU-0142" }).sort({ date: -1 })
```

La mesure avant index a été faite après le retrait temporaire de l'index
composé `ruche_id_1_date_-1`. Après sa recréation, la même requête a été
relancée sans `hint`, afin de laisser MongoDB choisir le plan. Les statistiques
sont lues dans `explain("executionStats")`.

Depuis PowerShell, à la racine du dépôt :

```powershell
Get-Content -Raw scripts/indexes.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

Le script automatise également la comparaison en forçant le parcours complet
et l'index composé. Il crée l'index `2dsphere` sur `hives.position` et l'index
texte sur `inspections.observations.texte`, puis exécute une recherche `$near`
et une recherche `$text`. Les valeurs ci-dessous proviennent de la manipulation
manuelle dans `mongosh`, sans forcer le plan après création de l'index.

## Résultats

Mesures relevées sur le jeu de données fourni. Les durées sont en millisecondes
et peuvent varier entre les exécutions.

| Étape | Stage | Documents examinés | Documents retournés | Temps (ms) |
|---|---|---:|---:|---:|
| Avant index | SORT / COLLSCAN | 10 | 3 | 1 |
| Après index | FETCH / IXSCAN | 3 | 3 | 3 |

## Interprétation

- Avant l'index, MongoDB utilise `COLLSCAN` pour examiner les 10 mesures, puis
  `SORT` pour ordonner les 3 résultats par date.
- Après la création de `{ ruche_id: 1, date: -1 }`, le plan choisi sans `hint`
  utilise `IXSCAN`, puis `FETCH` pour lire les 3 documents correspondants.
  L'index fournit déjà l'ordre des dates; aucun stage `SORT` séparé n'est
  nécessaire.
- Le nombre de documents examinés passe de 10 à 3, tandis que le nombre
  retourné reste 3. En revanche, le temps observé passe ici de 1 à 3 ms :
  cette mesure ne montre pas de gain de temps.
- Avec seulement 10 mesures, les durées sont trop faibles et variables pour
  conclure à une performance représentative. Les stages et les documents
  examinés illustrent mieux le fonctionnement de l'index.
- Les données pédagogiques ne comprennent que 10 mesures, 5 ruches et
  5 inspections. Ces résultats illustrent le choix du plan, pas un gain de
  performance représentatif en production.

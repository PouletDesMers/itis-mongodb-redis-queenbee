# Rapport de mesure des index MongoDB

## Protocole

Les mesures portent sur `measures`, avec la même requête et le même tri avant
et après l'index :

```javascript
db.measures.find({ ruche_id: "RU-0142" }).sort({ date: -1 })
```

Le premier passage force `{ $natural: 1 }` pour garantir le parcours complet,
y compris si le script est rejoué après la création de l'index. Le second
force l'index composé avec `hint`, afin de mesurer le parcours indexé même
si le planificateur préfère un `COLLSCAN` sur ces 10 documents. Les statistiques
sont lues dans `explain("executionStats")`.

Depuis PowerShell, à la racine du dépôt :

```powershell
Get-Content -Raw scripts/indexes.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

Le script crée également l'index `2dsphere` sur `hives.position` et l'index
texte sur `inspections.observations.texte`, puis exécute une recherche `$near`
et une recherche `$text`.

## Résultats

Résultats de l'exécution du script sur le jeu de données fourni. Les durées
sont en millisecondes et peuvent varier entre les exécutions.

| Étape | Stage | Documents examinés | Documents retournés | Temps (ms) |
|---|---|---:|---:|---:|
| Avant index | COLLSCAN | 10 | 3 | 0 |
| Après index | IXSCAN | 3 | 3 | 0 |

## Interprétation

- Avant l'index, le plan attendu est `COLLSCAN` : MongoDB parcourt les
  documents de `measures` pour trouver ceux de `RU-0142`.
- Après la création de `{ ruche_id: 1, date: -1 }`, le plan attendu est
  `IXSCAN` quand l'index est explicitement sélectionné : il filtre par ruche
  et fournit les mesures dans l'ordre de date demandé.
- Sans `hint`, le planificateur a choisi `COLLSCAN` après la création de
  l'index. C'est cohérent avec une collection si petite; le passage indexé
  forcé sert à comparer le travail d'accès, pas à affirmer que le planificateur
  sélectionnera cet index pour ce volume.
- La baisse de `totalDocsExamined` par rapport à `nReturned` illustre la
  réduction du travail de lecture. `executionTimeMillis` peut rester à zéro
  ou varier avec un si petit jeu de données; les volumes examinés et le stage
  sont plus parlants ici que le temps.
- Les données pédagogiques ne comprennent que 10 mesures, 5 ruches et
  5 inspections. Ces résultats illustrent le choix du plan, pas un gain de
  performance représentatif en production.

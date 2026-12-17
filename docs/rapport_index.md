# Rapport de mesure des index MongoDB

## Protocole

Les mesures portent sur `measures`, avec la même requête et le même tri avant
et après l'index :

```javascript
db.measures.find({ ruche_id: "RU-0142" }).sort({ date: -1 })
```

Le script force un parcours naturel avant l'index avec `hint({ $natural: 1 })`,
puis force l'index composé après sa création. Cela garantit que les deux plans
à comparer sont bien exécutés, même si MongoDB conserve un index d'une exécution
précédente. Les statistiques sont lues dans `explain("executionStats")`.

Depuis PowerShell, à la racine du dépôt :

```powershell
Get-Content -Raw scripts/indexes.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

Avant la mesure J1-07, générer les données J1-06 :

```powershell
Get-Content -Raw scripts/generate_measures.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

Le script automatise la comparaison en forçant le parcours complet et l'index
composé. Il crée l'index `2dsphere` sur `hives.position` et l'index
texte sur `inspections.observations.texte`, puis exécute une recherche `$near`
et une recherche `$text`. Les valeurs ci-dessous sont une mesure manuelle de
référence sur le jeu initial de 10 documents ; elles ne sont pas la sortie du
protocole forcé exécuté par le script.

## Résultats

Mesure après génération du jeu volumineux : 115 210 documents dans `measures`
(115 200 générés et 10 initiaux), 408 ruches et 5 inspections. Les durées sont
en millisecondes et peuvent varier entre les exécutions.

| Requête / étape | Stage d'accès | Documents examinés | Documents retournés | Temps (ms) |
|---|---|---:|---:|---:|
| Mesures avant index | COLLSCAN | 115 210 | 3 | 37 |
| Mesures après index | IXSCAN | 3 | 3 | 0 |
| Recherche géospatiale `$near` | IXSCAN | 52 | 52 | 2 |
| Recherche texte `$text` | IXSCAN | 1 | 1 | 1 |

## Interprétation

- Avant l'index, MongoDB utilise `COLLSCAN` pour examiner les 115 210 mesures,
  puis `SORT` pour ordonner les 3 résultats de `RU-0142` par date.
- Après la création de `{ ruche_id: 1, date: -1 }`, le plan utilise `IXSCAN`
  pour lire les 3 mesures correspondantes.
  L'index fournit déjà l'ordre des dates; aucun stage `SORT` séparé n'est
  nécessaire.
- Le nombre de documents examinés passe de 115 210 à 3, tandis que le nombre
  retourné reste 3. Le temps après index, arrondi à 0 ms, n'est pas une mesure
  de latence précise ; les stages et les documents examinés sont les preuves
  les plus utiles sur ce jeu.
- La recherche `$near` utilise l'index `2dsphere` et la recherche `$text`
  utilise l'index texte ; les statistiques affichées sont celles de la même
  exécution de `scripts/indexes.js`.

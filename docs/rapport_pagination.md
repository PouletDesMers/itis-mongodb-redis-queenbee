# J2-07 : Pagination robuste par curseur

Route concernée : `GET /ruches/:id/inspections`.
Code : [`api/src/app.js`](../api/src/app.js) (route et `encoderCurseur` / `decoderCurseur`),
[`api/src/server.js`](../api/src/server.js) (index),
[`scripts/generate_inspections.js`](../scripts/generate_inspections.js) (volume),
[`scripts/explain_pagination.js`](../scripts/explain_pagination.js) (mesures).

## 1. Le problème de `skip`

La version J2-05 paginait avec `skip((page - 1) * limit)`, ce qui pose deux problèmes :

- **le coût** : MongoDB lit puis jette tous les éléments sautés. Le coût augmente
  avec la profondeur de la page ;
- **la cohérence** : une insertion pendant la navigation décale les pages, si
  bien qu'un élément est vu deux fois ou sauté.

## 2. Le principe du curseur

La réponse contient un `nextCursor` : la `date` et l'`_id` du **dernier élément**
de la page, encodés en base64url. Le client le renvoie tel quel. La page suivante
contient les éléments **strictement après** ce marque-page, dans l'ordre
`{ date: -1, _id: -1 }` :

```js
{ ruche_id,
  $or: [
    { date: { $lt: curseur.date } },                    
    { date: curseur.date, _id: { $lt: curseur.id } }  
  ] }
```

- `_id` rend l'ordre **total** : deux inspections peuvent avoir la même date.
  Sans `_id`, des éléments seraient sautés à la jonction de deux pages.
- La route lit `limit + 1` éléments pour savoir s'il existe une suite, sans
  `countDocuments`. À la dernière page, `nextCursor` vaut `null`.
- Le curseur est **validé** avant usage (date valide, ObjectId de 24 caractères
  hexadécimaux, 200 caractères au plus) : on ne place jamais une valeur client non
  typée dans un filtre MongoDB (même logique qu'en J2-04).

## 3. Contrat de la route (compatible avec J2-05)

| Requête | Réponse |
|---|---|
| `?limit=20` ou `?page=N&limit=20` | mode page inchangé (`page`, `total`, `totalPages`, `nextPage`) avec en plus `nextCursor` |
| `?cursor=<nextCursor>&limit=20` | `items` et `pagination: { limit, nextCursor }`, sans `skip` ni `total` |
| `cursor` et `page` ensemble | `400` |
| `cursor` mal formé | `400 cursor invalide.` |

En mode curseur, on ne peut plus sauter directement à la page N, seulement
demander la suite. Ce fonctionnement correspond au défilement de l'application
terrain.

## 4. Choix de l'index

Le sujet propose `{ date: -1, _id: -1 }`. La route filtre d'abord par `ruche_id`.
Selon la règle **ESR** (Égalité, puis Tri, puis Plage), l'index retenu est :

```js
{ ruche_id: 1, date: -1, _id: -1 }   // nom : ruche_date_id, créé au démarrage de l'API
```

## 5. Mesures `explain("executionStats")`

Volume de test : ruche RU-0999, **10 000 inspections**, dont 2 par date pour
tester le départage par `_id`. Requête mesurée : la **page 400** (`limit=20`,
soit 7 980 éléments à sauter avec `skip`).

| Scénario | Méthode | Clés lues | Documents lus | Plan |
|---|---|---|---|---|
| A. Sans index | skip | 0 | 10 013 | `SKIP <- SORT <- COLLSCAN` |
| | curseur | 0 | 10 013 | `SORT <- COLLSCAN` |
| B. `{ date, _id }` (sujet) | skip | 8 013 | 8 013 | `LIMIT <- SKIP <- FETCH <- IXSCAN` |
| | curseur | **20** | **20** | `LIMIT <- FETCH <- SORT_MERGE <- IXSCAN \| IXSCAN` |
| C. `{ ruche_id, date, _id }` (ESR) | skip | 8 000 | 20 | `LIMIT <- FETCH <- SKIP <- IXSCAN` |
| | curseur | **20** | **20** | `LIMIT <- FETCH <- SORT_MERGE <- IXSCAN \| IXSCAN` |

Les deux méthodes renvoient **exactement les mêmes 20 éléments** (vérifié par le
script).

Lecture des résultats :
- **Sans index**, les deux méthodes font un parcours complet et un tri en mémoire
  (`SORT`). L'index est indispensable.
- **Avec un index**, `skip` lit environ 8 000 entrées pour en renvoyer 20. Le
  curseur en lit **20**, quelle que soit la page : son coût est constant.
- **B contre C pour `skip`** : avec l'index du sujet, `ruche_id` n'est pas dans
  l'index, et MongoDB lit 8 013 documents pour le vérifier. Avec l'index ESR, il
  avance dans l'index sans lire les documents (20 documents lus).
- `SORT_MERGE` : chaque branche du `$or` est lue déjà triée dans l'index, puis
  les deux sont fusionnées. Il n'y a **pas de tri en mémoire**.
- Les durées (en ms) varient d'une exécution à l'autre. Seuls les compteurs sont
  comparés.

Limite de la mesure : pour le curseur, B et C donnent le même résultat ici, car
les autres ruches n'ont que 13 inspections. Avec des inspections nombreuses sur
toutes les ruches, l'index du sujet obligerait à parcourir celles des autres
ruches, et l'index ESR prendrait l'avantage.

## 6. Preuves

```powershell
# Volume (rejouable : nettoyage ciblé de RU-0999)
Get-Content -Raw -Encoding UTF8 scripts/generate_inspections.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
# Mesures explain
Get-Content -Raw -Encoding UTF8 scripts/explain_pagination.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
# Test automatique (parcours complet par curseur, 2 inspections à la même date)
cd api ; npm.cmd test
```

- Sortie des mesures : [preuve_j2-07.txt](preuve_j2-07.txt)
- Test : `parcourt toutes les inspections par curseur sans doublon ni oubli (J2-07)`,
  avec 9 tests sur 9 réussis.
- Parcours complet de RU-0999 par l'API (`limit=100`) : 100 pages, 10 000
  éléments distincts, ordre respecté.

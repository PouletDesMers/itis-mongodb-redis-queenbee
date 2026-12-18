# PAGINATION PAR CURSEUR (J2-07)

**Fichiers :**
- [`api/src/app.js`](../../api/src/app.js) : route `GET /ruches/:id/inspections` (curseur), fonctions `encoderCurseur` et `decoderCurseur`
- [`api/src/server.js`](../../api/src/server.js) (`ruche_date_id`) et [`mongo/setup_indexes.js`](../../mongo/setup_indexes.js) (`ruche_date_id` et `date_id`) : index
- [`mongo/pagination_j2-07.js`](../../mongo/pagination_j2-07.js) : mesure `explain` comparant `skip` et le curseur (base jetable, 5 ruches)
- [`scripts/generate_inspections.js`](../../scripts/generate_inspections.js) et [`scripts/explain_pagination.js`](../../scripts/explain_pagination.js) : mesure complémentaire sans index / index du sujet / index ESR (Cas 3 ci-dessous)

```bash
docker cp mongo/pagination_j2-07.js queenbee-mongodb:/tmp/p.js
docker exec queenbee-mongodb mongosh --quiet --file /tmp/p.js
```

## Le problème de `skip`

Avec `skip((page - 1) * 20)`, MongoDB doit **parcourir puis jeter** tous les éléments des pages précédentes : la page 450 coûte 450 fois plus cher que la page 1. Et si une inspection est ajoutée entre deux pages, tout se décale d'un cran : l'utilisateur voit un **doublon**, ou un élément est **sauté**.

## La solution : un curseur sur (`date`, `_id`)

La page suivante est demandée « après le dernier élément vu », et non « à partir de la position n » :

```js
// tri : date décroissante, puis _id décroissant
{ ruche_id, $or: [ { date: { $lt: d } }, { date: d, _id: { $lt: id } } ] }
```

- **`date` seule ne suffit pas** : deux inspections peuvent avoir la même date. `_id` est unique et départage ; sans lui, on sauterait ou on répéterait des éléments à la frontière de deux pages.
- **Le curseur est opaque** pour le client : (`date`, `_id`) du dernier élément, encodé en base64url. Le client renvoie simplement `pagination.nextCursor` dans `cursor`. Un curseur mal formé est refusé (`400`).
- **L'API lit `limit + 1` éléments** pour savoir s'il existe une page suivante, sans `countDocuments` coûteux.

### Index

| Index | Utilisé par |
|---|---|
| `{ ruche_id: 1, date: -1, _id: -1 }` (`ruche_date_id`) | la route de l'API : égalité sur la ruche, puis l'ordre (date, _id) déjà trié dans l'index |
| `{ date: -1, _id: -1 }` (`date_id`, celui de l'énoncé) | le fil global de toutes les inspections, sans filtre de ruche |

Avec le seul index `{ date: -1, _id: -1 }`, la liste d'**une** ruche devrait parcourir les inspections de toutes les ruches pour garder les siennes. D'où l'index préfixé par `ruche_id` (règle **ESR** : Égalité, Tri, Plage) pour la route.

### Contrat de la route (compatible avec J2-05)

| Requête | Réponse |
|---|---|
| `?limit=20` ou `?page=N&limit=20` | mode page inchangé (`page`, `total`, `totalPages`, `nextPage`) avec en plus `nextCursor` |
| `?cursor=<nextCursor>&limit=20` | `items` et `pagination: { limit, nextCursor }`, sans `skip` ni `total` (`null` à la dernière page) |
| `cursor` et `page` ensemble | `400` |
| `cursor` mal formé | `400 cursor invalide.` |

Le curseur est validé avant usage (date valide, ObjectId de 24 caractères hexadécimaux, 200 caractères au plus) : on ne place jamais une valeur client non typée dans un filtre MongoDB (même logique qu'en J2-04).

## Résultats mesurés (17/12/2026)

La base `queenbee` ne contient qu'une dizaine d'inspections : on ne peut rien y mesurer. Le script crée une base **jetable**, `queenbee_j207` (5 ruches × 10 000 inspections, avec des dates en double), puis la supprime. Les autres preuves ne sont donc pas faussées.

### Cas 1 : inspections d'une ruche (10 000), pages de 20

| Méthode | Plan | Clés examinées | Documents examinés | Retournés | Temps |
|---|---|---:|---:|---:|---:|
| skip, page 1 | IXSCAN(ruche_date_id) | 20 | 20 | 20 | 0 ms |
| skip, page 100 | **SKIP** < IXSCAN(ruche_date_id) | 2 000 | 20 | 20 | 0 ms |
| skip, page 450 | **SKIP** < IXSCAN(ruche_date_id) | **9 000** | 20 | 20 | 2 ms |
| curseur, page 100 | IXSCAN(ruche_date_id) | **20** | 20 | 20 | 1 ms |
| curseur, page 450 | IXSCAN(ruche_date_id) | **20** | 20 | 20 | 0 ms |

### Cas 2 : fil global (50 000 inspections), index `{ date: -1, _id: -1 }`

| Méthode | Plan | Clés examinées | Documents examinés | Retournés | Temps |
|---|---|---:|---:|---:|---:|
| skip, page 1 | IXSCAN(date_id) | 20 | 20 | 20 | 0 ms |
| skip, page 2 000 | **SKIP** < IXSCAN(date_id) | **40 000** | 20 | 20 | **11 ms** |
| curseur, page 2 000 | IXSCAN(date_id) | **20** | 20 | 20 | **0 ms** |

### Cas 3 : comparaison sans index / index du sujet / index ESR (`scripts/explain_pagination.js`)

Volume de test sur la base `queenbee` : ruche `RU-0999`, **10 000 inspections** dont 2 par date pour tester le départage par `_id`, requête à la **page 400** (`limit=20`, 7 980 éléments sautés par `skip`) :

```powershell
# Volume (rejouable : nettoyage ciblé de RU-0999) puis mesures explain
Get-Content -Raw -Encoding UTF8 scripts/generate_inspections.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
Get-Content -Raw -Encoding UTF8 scripts/explain_pagination.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

| Scénario | Méthode | Clés lues | Documents lus | Plan |
|---|---|---:|---:|---|
| A. Sans index | `skip` | 0 | 10 013 | `SKIP <- SORT <- COLLSCAN` |
| | curseur | 0 | 10 013 | `SORT <- COLLSCAN` |
| B. `{ date: -1, _id: -1 }` (sujet) | `skip` | 8 013 | 8 013 | `LIMIT <- SKIP <- FETCH <- IXSCAN` |
| | curseur | **20** | **20** | `LIMIT <- FETCH <- SORT_MERGE <- IXSCAN \| IXSCAN` |
| C. `{ ruche_id: 1, date: -1, _id: -1 }` (ESR) | `skip` | 8 000 | 20 | `LIMIT <- FETCH <- SKIP <- IXSCAN` |
| | curseur | **20** | **20** | `LIMIT <- FETCH <- SORT_MERGE <- IXSCAN \| IXSCAN` |

- **Sans index**, `skip` et curseur font un parcours complet (`COLLSCAN`) et un tri en mémoire (`SORT`).
- **B contre C pour `skip`** : avec l'index du sujet (`{ date: -1, _id: -1 }`), `ruche_id` n'est pas dans l'index et MongoDB lit 8 013 documents pour filtrer ; avec l'index ESR, il avance dans l'index et ne lit que 20 documents. Avec des inspections nombreuses sur toutes les ruches, l'index ESR prend aussi l'avantage sur le curseur.

### Contrôles

```
Contrôle page 450 : skip et curseur renvoient les mêmes 20 inspections -> true
Insertion entre la page 1 et la page 2 : doublon avec skip -> true, avec le curseur -> false
```

## Interprétation

- **Le coût de `skip` croît avec le numéro de page.** Le nombre de clés d'index parcourues vaut `(page - 1) × 20 + 20` : 9 000 à la page 450, 40 000 à la page 2 000. Le nombre de documents examinés reste à 20, car MongoDB saute les entrées dans l'index avant de lire les documents. C'est le parcours de l'index qui coûte.
- **Le curseur a un coût constant** : 20 clés, quelle que soit la page. L'index positionne directement la lecture juste après le dernier élément vu.
- **Les résultats sont identiques** (même page, mêmes 20 inspections), mais seul le curseur reste **stable** quand une inspection arrive entre deux pages. C'est le cas normal pour QueenBee : les téléphones synchronisent pendant qu'un coordinateur consulte la liste.
- Le plan du curseur montre un `SORT_MERGE` : le `$or` donne deux parcours d'index déjà triés, que MongoDB fusionne sans tri en mémoire.

## Tests automatiques

`npm test` (dans `api/`) :

```
✔ pagine par curseur (date, _id) sans doublon ni saut (J2-07)
✔ refuse un curseur invalide et le melange cursor + page
✔ parcourt toutes les inspections par curseur sans doublon ni oubli (J2-07)
```

Le premier test crée 5 inspections, dont deux à la même date, et parcourt les pages par 2. **Entre la page 1 et la page 2, il ajoute une inspection plus récente.** Il vérifie que les 5 inspections attendues sont toutes vues, une seule fois, dans l'ordre.

Parcours complet de `RU-0999` par l'API (`limit=100`) : 100 pages, 10 000 éléments distincts, ordre respecté.

## Limites

- On ne peut pas sauter directement à la « page 37 » : on avance de page en page. Ça convient à une liste d'inspections (défilement), moins à un tableau avec des numéros de page.
- En mode curseur, le nombre total d'éléments n'est pas renvoyé : le calculer demanderait un `countDocuments` à chaque page, ce qu'on cherche justement à éviter. L'ancien mode `?page=N` (J2-05) reste accepté pour compatibilité et renvoie `total`.
- Les temps (0 à 11 ms) restent faibles sur 50 000 documents en mémoire ; l'écart grandit avec le volume. Les nombres de clés examinées sont la preuve déterministe.

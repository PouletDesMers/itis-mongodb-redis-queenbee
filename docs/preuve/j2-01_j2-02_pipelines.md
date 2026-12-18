# PIPELINES D'AGRÉGATION ET ORDRE DES ÉTAPES (J2-01, J2-02)

Script : [`mongo/pipelines_j2.js`](../../mongo/pipelines_j2.js)

```bash
docker cp mongo/pipelines_j2.js queenbee-mongodb:/tmp/p.js
docker exec queenbee-mongodb mongosh queenbee --quiet --file /tmp/p.js
```

(Ne pas passer le script par l'entrée standard avec `<` : mongosh le lit alors comme une console et refuse les lignes qui commencent par `.map`.)

**Base mesurée (17/12/2026) :** 411 ruches, 8 inspections, 115 210 mesures (jeu volumineux J1-06 + jeu de départ).
**Index utilisé :** `measures { ruche_id: 1, date: -1 }` (créé en J1-07).
Le script est rejouable : il supprime puis recrée uniquement ses ruches de test (`RU-0901` à `RU-0903`), avec un filtre sur leur code.

---

## J2-01 (a) · Mesures moyennes par ruche et par jour

`$match` sur la date → `$group` par `{ ruche, jour }` (jour obtenu par `$dateToString`) → `$sort`.

- **Résultat :** 1 205 lignes (ruche × jour).
- **Contrôle :** chaque ruche générée a **96 mesures par jour**, soit la cadence du cahier des charges (une mesure toutes les 15 min).

```js
{ _id: { ruche: 'RU-0500', jour: '2026-12-15' },
  temp_moy: 34.66, humidite_moy: 66.35, poids_moy: 37.48, nb_mesures: 96 }
```

## J2-01 (b) · Ruches sans inspection depuis 30 jours

`$lookup` avec sous-pipeline : pour chaque ruche, on ne ramène que les inspections dont la date est postérieure à `$dateSubtract: { startDate: "$$NOW", unit: "day", amount: 30 }`. On garde ensuite les ruches dont ce tableau est vide (`$size: 0`).
La date limite est calculée par le serveur à chaque exécution : rien n'est codé en dur.

Le jeu de départ ne contenant que des inspections récentes (le résultat serait vide), le script insère trois ruches témoins :

| Ruche | Inspections | Attendu | Obtenu |
|---|---|---|---|
| RU-0901 | aucune | présente | ✅ présente |
| RU-0902 | une, il y a 45 jours | présente | ✅ présente |
| RU-0903 | il y a 60 jours **et** il y a 5 jours | absente | ✅ absente |

**Total :** 405 ruches sans inspection récente = les 400 ruches générées (aucune inspection) + RU-0401 à RU-0403 + RU-0901 et RU-0902.
RU-0903 montre que le pipeline regarde bien l'inspection **la plus récente** et ne s'arrête pas à l'ancienne.

## J2-01 (c) · Rapport par site

C'est le tableau de bord du coordinateur : pour chaque site, l'état des ruches qui envoient des mesures. Le pipeline part des 115 200 mesures :

1. `$group` par ruche (nombre de mesures, sommes, dernière date) ;
2. `$lookup` sur `hives` par `code` (index unique `code_unique`) pour connaître le site ;
3. `$group` par site (moyennes pondérées par le nombre de mesures) ;
4. `$lookup` sur `inspections` (sous-pipeline) pour compter les inspections par état.

Toute la collection, 8 sites, **107 ms** :

| Site | Ruches mesurées | Actives | Mesures | T moy (°C) | Humidité (%) | Poids (kg) | Inspections |
|---|---|---|---|---|---|---|---|
| Abidjan-02 | 51 | 51 | 14 401 | 34,96 | 63,2 | 30,03 | bon : 1 |
| Bouake-01 | 50 | 50 | 14 400 | 35,10 | 61,8 | 29,17 | — |
| Dakar-01 | 52 | 51 | 14 404 | 35,07 | 62,4 | 30,18 | critique : 3, bon : 1 |
| Douala-01 | 50 | 50 | 14 400 | 35,05 | 62,6 | 29,62 | — |
| Kolda-03 | 52 | 52 | 14 405 | 34,89 | 62,3 | 30,98 | bon : 1, surveillance : 1 |
| Thies-02 | 50 | 50 | 14 400 | 35,03 | 62,3 | 29,37 | — |
| Yamoussoukro-01 | 50 | 50 | 14 400 | 35,00 | 63,6 | 29,87 | — |
| Yaounde-01 | 50 | 50 | 14 400 | 35,03 | 62,6 | 29,46 | — |

« Ruches mesurées » ne compte que les ruches qui ont des mesures : les ruches ajoutées par les jeux d'essai, sans capteur, n'y figurent pas.

Le même pipeline accepte un site en paramètre (`rapportParSite("Kolda-03")`). Le filtre est alors placé **en tête**, sur `ruche_id` (règle démontrée en J2-02) : il utilise l'index `{ ruche_id: 1, date: -1 }` et ne lit que les mesures du site, **34 ms** au lieu de 107. C'est ce résultat que Redis mettra en cache au jour 3 (clé `synthese:<site>`).

## J2-01 (d) · Option : niveau moyen de varroa par ruche (`$unwind`)

`$unwind` sur `observations` (un document par observation) → `$match` sur `type: "varroa"` → `$avg` du niveau.

| Ruche | Niveau moyen | Observations |
|---|---|---|
| RU-0202 | 8 | 1 |
| RU-0902 | 6 | 1 |
| RU-0143 | 5 | 1 |
| RU-0903 | 4,5 | 2 |
| RU-0142 | 2 | 1 |

---

## J2-02 · Place du `$match`, vérifiée avec `explain("executionStats")`

**Règle retenue :** le `$match` se place **le plus tôt possible**, en première étape quand c'est possible. En tête, il est transmis au moteur de requête et peut utiliser un index. Les étapes suivantes (`$sort`, `$group`, `$lookup`) traitent alors moins de documents.

L'optimiseur de MongoDB remonte lui-même un `$match` quand c'est sans risque. Il ne le peut plus quand le filtre porte sur un champ **calculé** par une étape précédente. Les trois cas ci-dessous comparent les deux ordres sur des pipelines qui renvoient exactement les mêmes résultats.

| Cas | Ordre écrit | Filtre transmis au moteur | Stage | Clés examinées | Docs examinés | Docs entrant dans le pipeline | Résultats | Temps |
|---|---|---|---|---|---|---|---|---|
| 1 · tri + filtre `ruche_id` | `$sort` → `$match` | `ruche_id = RU-0500` | IXSCAN | 288 | 288 | 288 | 288 | 0 ms |
| | `$match` → `$sort` | `ruche_id = RU-0500` | IXSCAN | 288 | 288 | 288 | 288 | 0 ms |
| 2 · groupe + filtre sur un jour, une ruche | `$group` → `$match` | `ruche_id = RU-0500` seulement | IXSCAN | 288 | 288 | 288 | 1 | 0 ms |
| | `$match` → `$group` | `ruche_id` **+ plage de date** | IXSCAN | **96** | **96** | **96** | 1 | 0 ms |
| 3 · groupe + filtre sur un jour, toutes ruches | `$group` → `$match` | `{}` (aucun) | COLLSCAN | 0 | 115 210 | 115 210 | 400 | 89 ms |
| | `$match` → `$group` | plage de date | COLLSCAN | 0 | 115 210 | **38 400** | 400 | **55 ms** |

### Interprétation

1. **Cas 1 : l'optimiseur corrige l'ordre.** Le `$match` porte sur `ruche_id`, un champ d'origine. MongoDB le place lui-même devant le `$sort` et pousse tout le pipeline dans le moteur : les deux plans sont identiques (IXSCAN, 288 documents). Comparer deux ordres sur ce cas ne montre donc rien. C'est pour cela qu'il faut le cas 2.

2. **Cas 2 : l'optimiseur ne peut remonter qu'une partie du filtre.** Le champ `_id.jour` est calculé par `$dateToString` dans le `$group`. MongoDB remonte la condition sur `_id.ruche`, qui correspond à la clé `ruche_id`, mais pas celle sur le jour. Il lit donc les 3 jours de la ruche (288 mesures) pour n'en garder qu'un.
   Écrit en premier sur le champ d'origine `date`, le filtre devient une **plage sur l'index** `{ ruche_id: 1, date: -1 }` : 96 clés et 96 documents, soit **3 fois moins de lectures** pour le même résultat.

3. **Cas 3 : aucune partie du filtre ne peut remonter.** Groupe en premier : les 115 210 mesures entrent dans le `$group`, qui forme 1 200 groupes pour n'en garder que 400. Filtre en premier : seules les 38 400 mesures du jour entrent dans le `$group` (−67 %), et le temps passe de **89 ms à 55 ms**.
   Le moteur parcourt quand même toute la collection (COLLSCAN), car aucun index ne commence par `date` sur `measures`. L'index `{ ruche_id: 1, date: -1 }` ne sert pas pour un filtre sur la date seule.

**Conclusion :** on écrit le `$match` en tête, **sur les champs d'origine** (`date` plutôt que le jour calculé). On ne compte pas sur l'optimiseur : il ne réordonne que les cas simples.

### Limites

- Une seule exécution par ligne ; les temps (0 à 89 ms) sont indicatifs. Les nombres de clés et de documents examinés sont, eux, déterministes : ce sont eux qui font la preuve.
- Le cache de MongoDB est chaud (données déjà en mémoire) : sur disque froid, l'écart du cas 3 serait plus grand.
- Ajouter un index `{ date: 1 }` sur `measures` transformerait le cas 3 en IXSCAN. Il n'est pas créé ici : aucune requête de l'application ne filtre les mesures par date seule sans ruche.

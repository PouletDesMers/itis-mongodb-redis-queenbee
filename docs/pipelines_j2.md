# Pipelines d'agrégation et ordre des étapes (J2-01 & J2-02)

## Exécution

Prérequis : jeu volumineux (`scripts/generate_measures.js`) et index (`scripts/indexes.js`).

```bash
docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin < mongo/pipelines_j2.js
```

Sous PowerShell :

```powershell
Get-Content -Raw mongo/pipelines_j2.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

---

## J2-01 — Résultats commentés

### (a) Mesures moyennes par ruche et par jour
- `$match` en tête sur `date >= 2026-12-01`, puis `$group` sur `{ ruche: "$ruche_id", jour: { $dateToString: ... } }` avec `$avg` et `$sum`, puis `$sort`.
- Résultat : **1 205 lignes** (5 ruches initiales sur 1 jour + 400 ruches générées sur 3 jours à 96 mesures/jour).

### (b) Ruches sans inspection depuis 30 jours (`$lookup`, `$$NOW`, `$dateSubtract`)
- Dans le jeu initial, toutes les ruches ont une inspection récente. Le script ajoute 3 ruches de test : `RU-0901` (0 inspection), `RU-0902` (1 inspection à 45 j) et `RU-0903` (1 inspection à 60 j + 1 récente à 5 j).
- Le `$lookup` avec sous-pipeline filtre les inspections des 30 derniers jours (`$date >= $dateSubtract($$NOW, 30 days)`), puis `$match: { recentes: { $size: 0 } }` garde uniquement les ruches sans inspection récente.
- Résultat : **402 ruches** (`400` ruches générées `RU-0500..RU-0899` + `RU-0901` + `RU-0902`). `RU-0903` est bien exclue grâce à son contrôle d'il y a 5 jours.

### (c) Rapport par site
- `$group` sur `$site` avec `nb_ruches` et `actives` (`$cond: ["$actif", 1, 0]`), trié par `nb_ruches` décroissant. Ce pipeline servira de base pour le cache du tableau de bord au jour 3.
- Résultat (**8 sites**) : `Dakar-01` (53 ruches, 52 actives), `Kolda-03` (53, 53), `Abidjan-02` (52, 52), et 50 ruches actives sur chacun des 5 autres sites (`Bouake-01`, `Douala-01`, `Thies-02`, `Yamoussoukro-01`, `Yaounde-01`).

### (d) Option — Niveau moyen de varroa par ruche (`$unwind`)
- `$unwind: "$observations"`, suivi de `$match: { "observations.type": "varroa" }`, puis `$group` sur `$ruche_id` (`niveau_moy` et `n`).
- Résultat (**5 ruches**) : `RU-0202` (`8`, n=1), `RU-0902` (`6`, n=1), `RU-0143` (`5`, n=1), `RU-0903` (`4.5`, n=2), `RU-0142` (`2`, n=1).

---

## J2-02 — Ordre des étapes et `explain("executionStats")`

Mesures sur `measures` (`115 210` documents) pour la ruche `RU-0500` (`288` mesures réparties sur `3` jours).

| Étape testée | Stage | Documents examinés | Documents retournés | Temps (ms) |
|---|---|---:|---:|---:|
| Tri puis filtre (`$sort` puis `$match`) | `IXSCAN` | 288 | 288 | 1 |
| Filtre puis tri (`$match` puis `$sort`) | `IXSCAN` | 288 | 288 | 1 |
| Groupe puis filtre (`$group` puis `$match`) | `IXSCAN` | 288 | 288 | 1 |
| Filtre puis groupe (`$match` puis `$group`) | `IXSCAN` | 288 | 288 | 1 |

### Interprétation
- Un `$match` en tête s'appuie directement sur l'index `{ ruche_id: 1, date: -1 }` (`IXSCAN`) et ne lit que les **288 documents** de `RU-0500` au lieu des `115 210` de la collection.
- Sur ces cas simples (`$sort` suivi de `$match`, ou `$group` suivi d'un `$match` sur `_id.ruche`), l'optimiseur de MongoDB réordonne automatiquement les étapes pour remonter le `$match` en tête et utiliser l'index.
- Conformément au cours, il ne faut toutefois pas compter sur cette réécriture automatique (elle ne fonctionne plus dès qu'une étape intermédiaire empêche de remonter le filtre) : on place toujours `$match` au début du pipeline et on vérifie le plan avec `explain("executionStats")`.

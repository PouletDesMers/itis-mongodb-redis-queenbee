# CACHE DU TABLEAU DE BORD ET MESURE DU GAIN (J3-02, J3-03)

Clément · Cache & Perfs.

**Fichiers :**
- [`api/src/redis.js`](../../api/src/redis.js) : client Redis (reconnexion, abandon après 10 tentatives)
- [`api/src/cache.js`](../../api/src/cache.js) : cache-aside, verrou, durée de vie variable, invalidation
- [`api/src/app.js`](../../api/src/app.js) : route `GET /sites/:site/synthese` (en-tête `X-Cache`) et invalidation dans les routes d'inspection
- [`api/test/cache.test.js`](../../api/test/cache.test.js) : tests
- [`scripts/benchmark_cache.js`](../../scripts/benchmark_cache.js) : mesure J3-03
- [`docs/rapport_mesure.pdf`](../rapport_mesure.pdf) ([version Markdown](../rapport_mesure.md)) : rapport d'une page

---

## J3-02 · Cache-aside devant le « rapport par site »

| Élément | Choix |
|---|---|
| Clé | `synthese:<site>` (chaîne JSON), ex. `synthese:Kolda-03` |
| Calcul | pipeline d'agrégation J2-01 c (`calculerRapportSite`) : mesures du site, moyennes, inspections par état |
| Durée de vie | **300 s ± 30 s**, tirée au hasard à chaque écriture (`ttlAvecJitter`) |
| Invalidation | `DEL synthese:<site>` après chaque inspection **créée**, **modifiée** ou **fusionnée** (`invalidateSiteSynthese`) |
| Anti-avalanche | verrou `verrou:synthese:<site>` posé par `SET NX EX 10` avec un identifiant de propriétaire (UUID) ; libéré par un script Lua qui ne supprime le verrou **que s'il appartient encore à la requête** |
| Panne de Redis | la route calcule depuis MongoDB et répond `X-Cache: BYPASS` : le cache n'est jamais indispensable |

### Cycle de vie d'une clé `synthese:<site>`

```mermaid
flowchart TD
    A["GET /sites/:site/synthese"] --> B{"GET synthese:site"}
    B -- trouvée --> HIT["Réponse X-Cache: HIT<br/>(aucune requête MongoDB)"]
    B -- absente --> C{"SET verrou:synthese:site uuid NX EX 10"}
    C -- "OK : cette requête calcule" --> D["Agrégation MongoDB"]
    D --> E["SET synthese:site json EX 270..330"]
    E --> F["Lua : DEL du verrou si GET = uuid"]
    F --> MISS["Réponse X-Cache: MISS"]
    C -- "déjà pris : une autre calcule" --> G["Attente 50 ms puis GET<br/>(25 essais au plus)"]
    G -- trouvée --> HIT
    G -- "toujours absente" --> D2["Calcul MongoDB sans écrire"] --> MISS
    E -. "270 à 330 s plus tard" .-> X["Expiration automatique"]
    I["POST / PUT /inspections<br/>(création, modification, fusion)"] -. "DEL synthese:site" .-> X
    X -. "requête suivante" .-> B
```

Version texte, si le schéma ne s'affiche pas :

```
absente ──GET──► verrou NX ──► calcul MongoDB ──► SET EX 270..330 s ──► présente (HIT)
   ▲                                                                       │
   └────── expiration (≈ 5 min)  ou  DEL après une inspection ─────────────┘
```

### Pourquoi ces choix

- **Durée de vie variable.** Avec 300 s fixes, toutes les clés écrites au même moment expirent ensemble et MongoDB reçoit tous les recalculs d'un coup. Avec 270 à 330 s, les expirations s'étalent.
- **Verrou avec propriétaire.** Sans propriétaire, une requête lente dont le verrou a expiré pourrait supprimer le verrou d'une autre requête. Le script Lua fait la vérification et la suppression en une seule opération atomique.
- **Invalidation plutôt que mise à jour.** On supprime la clé au lieu de la recalculer : la requête suivante reconstruit une valeur juste. MongoDB reste la source de vérité.
- **Limite assumée :** une nouvelle **mesure** (`POST /mesures`) n'invalide pas le cache, comme le demande J3-02 (invalidation à l'inspection). Les moyennes peuvent donc avoir jusqu'à 5 minutes de retard, ce qui est acceptable pour un tableau de bord.

### Preuve (18/12/2026)

```
$ curl -i http://127.0.0.1:3000/sites/Kolda-03/synthese     (1ʳᵉ fois)
  X-Cache: MISS
$ curl -i http://127.0.0.1:3000/sites/Kolda-03/synthese     (2ᵉ fois)
  X-Cache: HIT
  {"cache":"HIT","synthese":{"site":"Kolda-03","ruches_mesurees":52,"ruches_actives":52,
   "nb_mesures":14405,"temperature_moy":34.89,"humidite_moy":62.3,"poids_moy_kg":30.98,...}}
```

**Bogue corrigé :** l'import de démonstration (`scripts/import_redis.sh`) écrivait des chiffres
fictifs dans `synthese:<site>`, la clé du vrai cache. Juste après `docker compose up`, la route
répondait `HIT` avec ces faux chiffres (`total_ruches: 3`) pendant 5 minutes. Ces données
d'exemple vont maintenant dans `exemple:synthese:<site>`.

---

## J3-03 · Mesure du gain

Détail et interprétation : **[rapport de mesure](../rapport_mesure.md)** (une page, [PDF](../rapport_mesure.pdf)).

Rejouer la mesure (pile démarrée, ≥ 100 000 mesures). La limitation de débit (J3-06,
60 requêtes par minute) bloquerait la mesure, qui envoie plus de 200 requêtes en quelques
secondes : on la relève le temps du test, puis on la remet (PowerShell) :

```powershell
$env:RATE_LIMIT_MAX=1000; docker compose up -d api
node scripts/benchmark_cache.js
Remove-Item Env:RATE_LIMIT_MAX; docker compose up -d api
```

Sans cela, le script s'arrête sur un message qui donne ces commandes. Mesure refaite le
18/12/2026 après l'ajout de J3-06 : 28,8 ms sans cache, 1,8 à 2,1 ms avec, 99 % de réussite,
2 agrégations pour 100 requêtes : mêmes résultats que le rapport.

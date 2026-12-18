# Rapport de mesure : cache Redis du rapport par site (J3-03)

**QueenBee · 18/12/2026 · Clément (Cache & Perfs)** — route `GET /sites/Kolda-03/synthese`,
jeu volumineux J1-06 : **115 210 mesures**, 411 ruches (Kolda-03 : 53 ruches dont 52 mesurées, 14 405 mesures).
Script : `node scripts/benchmark_cache.js` · API, MongoDB 7 et Redis 7 en conteneurs Docker sur un même poste.

## Protocole

- **Sans cache** : 100 requêtes identiques ; la clé `synthese:Kolda-03` est supprimée avant chacune (hors chronomètre). Chaque requête relance l'agrégation.
- **Avec cache** : 100 requêtes identiques en partant d'un cache vide (1 calcul, puis lectures Redis).
- **Avalanche** : 10 requêtes simultanées sur un cache vide.
- Compteurs : `INFO stats` de Redis (`keyspace_hits`, `keyspace_misses`) et `db.serverStatus().metrics.commands.aggregate` de MongoDB, relevés avant et après chaque série. Trois exécutions.

## Résultats (exécution 1 ; les deux autres entre crochets)

| 100 requêtes | Sans cache | Avec cache |
|---|---|---|
| Temps moyen | **27,8 ms** [28,5 · 29,1] | **2,2 ms** [3,4 · 1,7] |
| Médiane | 26,7 ms | 1,4 ms |
| 95ᵉ centile | 34,9 ms | 3,1 ms |
| Maximum | 44,1 ms | 28,6 ms (le seul calcul) |
| `X-Cache` | 100 MISS | 1 MISS + 99 HIT |
| Taux de réussite `hits / (hits + misses)` | — | **99,0 %** (100 / 101) |
| Agrégations MongoDB | 104 [105 · 105] | **2** [2 · 2] |

| Avalanche : 10 requêtes simultanées, cache vide | Résultat |
|---|---|
| Réponses | 1 MISS + 9 HIT |
| Agrégations MongoDB | **2** (au lieu de 10 sans verrou) |
| Durée totale | 61 ms |

## Interprétation

- **Temps de réponse divisé par 8 à 17** (gain de 88 à 94 %) : une lecture Redis d'une clé en mémoire coûte environ 1,5 ms, contre environ 27 ms pour agréger 14 405 mesures.
- **Charge MongoDB réduite de 98 %** : 1 calcul pour 100 requêtes au lieu de 100. C'est le gain principal : la base reste disponible pour les écritures du terrain.
- **Le verrou fonctionne** : sur 10 requêtes simultanées, une seule calcule, les 9 autres attendent puis lisent le résultat.
- **Taux de 99 %** : le seul échec de lecture est le premier appel. Redis compte 100 hits pour 99 réponses HIT, car le script Lua de libération du verrou lit aussi une clé.
- **Agrégations en trop** (104 au lieu de 100 ; 2 au lieu de 1) : elles ne viennent pas de la route. Sans aucune requête, le compteur augmente déjà de 1 à 2 par relevé (le `mongosh` de mesure et l'activité de fond de MongoDB).

## Limites

- Mesure locale, un seul poste, sans réseau entre l'API et les bases : en production, la latence réseau vers MongoDB augmenterait encore l'écart.
- Une seule route et un seul site (Kolda-03, 53 ruches, parmi les plus gros ; Dakar-01 en a 54) ; les temps varient d'une exécution à l'autre de quelques millisecondes (d'où les 3 exécutions).
- Le gain n'existe que tant que la clé vit : **270 à 330 s**, ou jusqu'à la prochaine inspection du site, qui supprime la clé.
- Une nouvelle mesure n'invalide pas le cache : les moyennes peuvent avoir jusqu'à 5 minutes de retard (choix accepté pour un tableau de bord).
- Si Redis tombe, la route revient au calcul MongoDB (`X-Cache: BYPASS`) : on perd le gain, pas le service.

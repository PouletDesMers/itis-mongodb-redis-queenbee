# CONTRÔLE DE COHÉRENCE DES DONNÉES

**Objectif :** même fictives, les données doivent rester **possibles et logiques**. Une température de -2 °C dans une ruche de Kolda (Sénégal) en décembre est bien formée (c'est un nombre), mais elle est impossible. Une mesure envoyée deux fois ne doit pas compter deux fois.

**Fichiers :**
- [`api/src/coherence.js`](../api/src/coherence.js) : les règles (fonctions pures, testées seules)
- [`api/src/app.js`](../api/src/app.js) : nouvelle route `POST /mesures`, contrôles ajoutés à `POST` et `PUT /inspections`
- [`mongo/referentiel_sites.js`](../mongo/referentiel_sites.js) : référentiel climatique des 8 sites (collection `sites_ref`)
- [`mongo/schemas/hives.schema.js`](../mongo/schemas/hives.schema.js), [`mongo/schemas/measures.schema.js`](../mongo/schemas/measures.schema.js) : schémas MongoDB
- [`mongo/setup_indexes.js`](../mongo/setup_indexes.js) : index uniques
- [`mongo/controle_coherence.js`](../mongo/controle_coherence.js) : audit de toute la base

Tout est appliqué automatiquement par `docker compose up -d` (service `mongo-init`, étapes 4, 5 et 7).

## Trois couches de contrôle

| Couche | Ce qu'elle refuse | Réponse |
|---|---|---|
| **1. API : forme** (`validation.js`) | type faux, champ inconnu, humidité à 150 %, opérateur `$ne` | `400` |
| **2. API : cohérence** (`coherence.js`) | donnée bien formée mais **impossible dans son contexte** (site, saison, mesure précédente, observations) | `422` avec `regle` |
| **2. API : doublons** | autre valeur pour la même ruche au même instant, même inspection sous un autre identifiant | `409 DOUBLON` |
| **3. MongoDB : dernier rempart** | doublons (index uniques) et valeurs impossibles partout (schémas), **même par un script ou un import** qui contourne l'API | erreur `11000` ou `121` |
| **Audit** (`controle_coherence.js`) | relit toute la base avec les mêmes règles, à chaque démarrage | rapport |

`400` signifie « je ne comprends pas la requête ». `422` signifie « je la comprends, mais ce qu'elle dit est impossible » : l'application terrain peut afficher le message tel quel à l'apiculteur.

## Les règles

### Mesures capteurs (`POST /mesures`)

| Règle | Refus si… | Pourquoi |
|---|---|---|
| `TEMPERATURE_IMPOSSIBLE` | sous le **minimum plausible du site pour ce mois**, ou au-dessus de 50 °C | une colonie garde son couvain vers 34-35 °C ; une ruche vide suit l'air extérieur, qui ne descend pas sous ce plancher ; au-delà de 50 °C la cire s'affaisse |
| `SAUT_TEMPERATURE` | plus de 10 °C d'écart avec une mesure de la même ruche à moins d'une heure | une ruche a une forte inertie thermique : c'est un capteur défaillant |
| `SAUT_POIDS` | plus de 20 kg d'écart en moins d'une heure | une récolte retire moins ; c'est une erreur de balance |
| `POIDS_IMPOSSIBLE` | moins de 5 kg ou plus de 150 kg | le corps de ruche vide pèse déjà environ 5 kg |
| `DATE_FUTURE` | plus de 5 minutes dans le futur | 5 minutes de tolérance pour l'horloge du capteur |
| `DATE_TROP_ANCIENNE` | plus de 30 jours | un capteur ne garde pas plus de 30 jours en mémoire |
| `SITE_SANS_REFERENTIEL` | le site de la ruche n'a pas de référentiel | on ne peut pas contrôler, donc on n'accepte pas |
| `DOUBLON` (409) | une **autre** valeur existe déjà pour cette ruche à cet instant | un capteur ne mesure pas deux choses au même instant ; la **même** mesure renvoyée répond `200` (`replayed`) |

### Inspections (`POST` et `PUT /inspections`)

| Règle | Refus si… |
|---|---|
| `DATE_FUTURE` | date à plus de 5 minutes dans le futur |
| `DATE_TROP_ANCIENNE` | plus d'un an : une saisie hors connexion n'attend pas aussi longtemps |
| `VARROA_INCOHERENT` | état « bon » alors qu'un varroa est à 7/10 ou plus (aussi vérifié sur `PUT`) |
| `DOUBLON` (409) | même ruche, même date, même état, mêmes observations, mais un autre `client_uuid` (application réinstallée, saisie recopiée). Le même `client_uuid` reste un rejeu idempotent (`200`) |

### Ruches (schéma MongoDB `hives` et audit)

- Code au format `RU-0000`, **unique** (index `code_unique`) ; `site`, `actif` (booléen) et `position` obligatoires.
- Position GeoJSON `[longitude, latitude]` dans les bornes : une latitude à 95 (coordonnées inversées) est refusée.
- L'audit vérifie que chaque ruche est à **moins de 25 km du centre de son site** : une ruche de Kolda positionnée au Cameroun serait signalée.

## Le référentiel climatique (`sites_ref`)

Minimum plausible à l'intérieur d'une ruche, en °C, par mois. Il est calculé à partir de la température minimale moyenne de la ville, moins 6 °C de marge.

| Site | Pays | Jan | Fév | Mar | Avr | Mai | Juin | Juil | Août | Sep | Oct | Nov | Déc |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Dakar-01 | Sénégal | 12 | 11 | 12 | 12 | 14 | 17 | 19 | 19 | 19 | 19 | 17 | 14 |
| Thies-02 | Sénégal | 10 | 11 | 12 | 13 | 15 | 17 | 18 | 18 | 18 | 17 | 14 | 11 |
| Kolda-03 | Sénégal | 9 | 11 | 13 | 15 | 17 | 17 | 16 | 16 | 16 | 16 | 12 | 9 |
| Abidjan-02 | Côte d'Ivoire | 17 | 18 | 18 | 18 | 17 | 17 | 16 | 15 | 16 | 17 | 17 | 17 |
| Bouake-01 | Côte d'Ivoire | 13 | 15 | 16 | 16 | 15 | 15 | 14 | 14 | 14 | 14 | 14 | 13 |
| Yamoussoukro-01 | Côte d'Ivoire | 14 | 15 | 16 | 16 | 16 | 15 | 15 | 15 | 15 | 15 | 15 | 14 |
| Yaounde-01 | Cameroun | 13 | 13 | 13 | 13 | 13 | 13 | 12 | 12 | 12 | 12 | 13 | 13 |
| Douala-01 | Cameroun | 17 | 17 | 17 | 17 | 17 | 16 | 16 | 16 | 16 | 16 | 17 | 17 |

La saison compte : 10 °C est possible à Kolda en janvier (plancher 9 °C), mais pas en juillet (plancher 16 °C). Un test automatique le vérifie.

Le schéma MongoDB garde des bornes **absolues** valables pour tous les sites : de 0 à 60 °C (aucun site QueenBee n'atteint 0 °C, la cire fond vers 60 °C). Le schéma ne peut pas faire le contrôle par site, car une mesure ne contient que `ruche_id` et pas le site.

## Résultats (17/12/2026)

### Démonstration dans Swagger (API dans Docker)

```
/inspections valide               -> 201
/inspections valide               -> 200 replayed=true
/inspections conflit              -> 409 IDEMPOTENCY_CONFLICT
/inspections doublon              -> 409 DOUBLON  Une inspection identique (même ruche, date, état et observations) existe déjà.
/inspections varroa_incoherent    -> 422 VARROA_INCOHERENT  Un niveau varroa de 8/10 ne peut pas être déclaré « bon » (seuil d'alerte : 7).
/inspections date_future          -> 422 DATE_FUTURE  La date est dans le futur.
/mesures     valide               -> 201
/mesures     valide               -> 200 replayed=true
/mesures     doublon              -> 409 DOUBLON  Une mesure différente existe déjà pour cette ruche à cette date.
/mesures     moins_2_degres_kolda -> 422 TEMPERATURE_IMPOSSIBLE  -2 °C est impossible dans une ruche de Kolda-03 (Sénégal) en décembre : minimum plausible 9 °C.
/mesures     saut_capteur         -> 422 SAUT_TEMPERATURE  Écart de 13.1 °C en 15 min avec la mesure du 2026-12-17T12:00:00.000Z (maximum 10 °C en 60 min) : capteur défaillant ?
/mesures     mal_formee           -> 400  humidite doit être un nombre entre 0 et 100 (%).
```

Chaque refus est journalisé dans `rejets` avec le nom de la règle (J2-09). Tests automatiques : **16 sur 16**, dont 5 nouveaux sur la cohérence. La simulation hors connexion (J2-06) donne toujours **14 OK**.

### Audit de la base `queenbee` (115 210 mesures, 411 ruches, 1,7 s)

```
OK       | Mesures en double (même ruche, même instant) : 0
OK       | Inspections en double (même ruche, date, état et observations) : 0
OK       | Ruches avec le même code : 0
OK       | Mesures d'une ruche inconnue (codes) : 0
OK       | Inspections d'une ruche inconnue (codes) : 0
OK       | Sites de ruche absents du référentiel : 0
ANOMALIE | Mesures datées dans le futur : 1          ex. RU-0301 2026-12-18T08:00:00.000Z
ANOMALIE | Inspections datées dans le futur : 1      ex. RU-0301 2026-12-18T09:45:00.000Z
OK       | Ruches trop loin du centre de leur site : 0
OK       | Températures impossibles pour le site et le mois : 0
OK       | Poids hors de 5-150 kg : 0
OK       | Sauts impossibles en moins de 60 min (> 10 °C ou > 20 kg) : 0
OK       | État « bon » avec un varroa >= 7/10 : 0

REFUSÉ  | copie d'une mesure existante  -> DuplicateKey : index unique (code 11000)
REFUSÉ  | mesure à -2 °C                -> DocumentValidationFailure : schéma JSON (code 121)
REFUSÉ  | ruche avec un code déjà utilisé (RU-0142) -> DuplicateKey : index unique (code 11000)
REFUSÉ  | ruche en latitude 95          -> DocumentValidationFailure : schéma JSON (code 121)

=== BILAN : 13 contrôles, 11 OK, 2 anomalie(s) ===
```

**Interprétation :**
- Les 115 200 mesures générées (J1-06) et les ruches sont **cohérentes** : aucun doublon, aucune valeur impossible pour le site et la saison, aucun saut de capteur.
- Les 2 anomalies viennent du **jeu de départ fourni** : RU-0301 a une mesure et une inspection datées du 18/12/2026, alors que l'audit tourne le 17. L'audit les signale mais ne les corrige pas : décider si une donnée est fausse revient au métier, pas au script. L'API, elle, les aurait refusées (`DATE_FUTURE`).
- La partie 6 montre que **MongoDB refuse lui-même** les doublons et les valeurs impossibles, même sans passer par l'API.

## Choix et limites

- **Une ruche « hors service » n'est pas refusée.** Dans le jeu de départ, RU-0202 est `actif: false` avec le tag `maintenance`, et elle a une inspection « critique » et des mesures le même jour. Une ruche en maintenance s'inspecte justement, et ses capteurs continuent d'émettre. Une règle « ruche hors service = aucune donnée » aurait produit de fausses alertes : nous l'avons écartée.
- **Le référentiel climatique donne des ordres de grandeur**, avec une marge de 6 °C. Il doit être validé par un apiculteur ou par le service météo national avant une mise en production. Les seuils (10 °C, 20 kg, varroa 7/10) sont des choix du groupe, regroupés dans `SEUILS` (`coherence.js`) pour être ajustés en un seul endroit.
- **Le doublon d'inspection par contenu** est vérifié par l'API (lecture avant écriture). Deux envois strictement simultanés pourraient passer tous les deux. Le cas courant, le renvoi après une coupure réseau, est déjà couvert par l'index unique sur `client_uuid`. Deux inspections **différentes** à la même date restent permises (deux apiculteurs, J2-07).
- **Le contrôle par site ne peut pas se faire dans MongoDB**, car une mesure ne contient pas son site. Il est fait par l'API et par l'audit ; le schéma garde les bornes absolues (0-60 °C).

# API d'inspections QueenBee — J2-04 / J2-05

API Node.js / Express connectée à MongoDB via le pilote officiel `mongodb`.
Les clients envoient un document d'inspection ; l'API valide les types et
n'accepte jamais un filtre MongoDB fourni par le client.

## Démarrer

**Avec Docker (recommandé)**, depuis la racine du dépôt : `docker compose up -d --build`,
puis http://127.0.0.1:3000/docs. La base est préparée automatiquement.

**Sans Docker** (développement) :

À la racine du dépôt, démarrer MongoDB si nécessaire :

```powershell
docker compose up -d mongodb
```

Puis dans `api/` :

```powershell
npm.cmd install
npm.cmd start
```

L'API écoute uniquement sur `127.0.0.1:3000`. Les paramètres facultatifs sont
`PORT`, `MONGODB_URI` et `MONGODB_DB` ; voir [`.env.example`](.env.example).

## Documentation Swagger

Une fois l'API lancée, ouvrir **http://127.0.0.1:3000/docs** : toutes les routes,
les règles de validation et des exemples prêts à envoyer (`valide`, `conflit`,
`injection`, `invalide`, `ruche_inconnue`) avec **Try it out → Execute**.
Le contrat est dans [`openapi.yaml`](openapi.yaml), et servi brut sur
`/openapi.json` (importable dans Postman).

## Contrat HTTP

### `POST /inspections`

Le client envoie un UUID stable pour cette inspection. Il sert de clé
d'idempotence : le même UUID et le même contenu rejouent la réponse existante
(`200`), tandis que le même UUID avec un contenu différent produit un conflit
(`409`). Un premier enregistrement répond `201`.

```json
{
  "client_uuid": "1c0c3ce1-926c-4c64-8b5a-0719f76f51e0",
  "ruche_id": "RU-0142",
  "date": "2026-12-17T10:00:00.000Z",
  "etat": "bon",
  "observations": [
    { "type": "couvain", "etat": "compact" },
    { "type": "varroa", "niveau": 2, "photos": ["varroa_0142.jpg"] },
    { "type": "note", "texte": "Activite normale." }
  ]
}
```

Champs facultatifs de traçabilité (J2-09) : `auteur` (identifiant pseudonyme
`u-xxxx`, défaut `u-anonyme`) et `origine` (`app_terrain` ou `api`, défaut
`api`). Le serveur ajoute `version: 1`, `cree_le` et `modifie_le`. Tout refus
(`400`, `404`, `409`) est journalisé dans la collection `rejets` (sans le corps
brut ni l'IP, rétention 90 jours par index TTL).

Réponses principales : `201` créé, `200` rejoué, `400` entrée invalide,
`404` ruche inconnue, `409` UUID réutilisé avec un contenu différent
(`IDEMPOTENCY_CONFLICT`) ou même inspection sous un autre UUID (`DOUBLON`),
`422` inspection incohérente (`DATE_FUTURE`, `DATE_TROP_ANCIENNE`,
`VARROA_INCOHERENT`).
`client_uuid` reçoit un index unique sparse ; les inspections existantes sans
ce champ restent lisibles.

### `POST /mesures`

Reçoit une mesure capteur `{ ruche_id, date, temperature, humidite, poids_kg }`
et vérifie qu'elle est **possible** avant de l'écrire (`api/src/coherence.js`) :
température plausible pour le site et le mois (référentiel `sites_ref`), pas de
saut de plus de 10 °C ou 20 kg en une heure, poids de 5 à 150 kg, date ni future
ni de plus de 30 jours. Sinon `422` avec la règle enfreinte, ex. :

```json
{ "error": "-2 °C est impossible dans une ruche de Kolda-03 (Sénégal) en décembre : minimum plausible 9 °C.",
  "code": "INCOHERENT", "regle": "TEMPERATURE_IMPOSSIBLE" }
```

Doublons : index unique `{ ruche_id, date }`. La même mesure renvoyée répond
`200` (`replayed: true`), une autre valeur au même instant `409 DOUBLON`.
Détail des règles : [`docs/controle_coherence.md`](../docs/controle_coherence.md).

### `GET /inspections/:id`

Retourne une inspection par son ObjectId (`200`), `400` si l'identifiant est
mal formé et `404` s'il n'existe pas.

### `GET /ruches/:id/inspections?limit=20&cursor=<curseur>`

Retourne les inspections de la ruche triées par date décroissante puis `_id`
décroissant. `limit` est borné entre 1 et 100. La pagination se fait par
**curseur** (J2-07) : la réponse contient `pagination.nextCursor`, à renvoyer tel
quel dans `cursor` pour obtenir la page suivante (`null` à la dernière page).
Le coût est constant quelle que soit la page, et une inspection ajoutée entre
deux pages ne crée ni doublon ni saut. Le paramètre `page` (mode `skip` de J2-05)
reste accepté pour compatibilité ; `cursor` et `page` ensemble répondent `400`.
Preuve : [`docs/preuve/j2-07_pagination_curseur.md`](../docs/preuve/j2-07_pagination_curseur.md).

## Preuve J2-04 — injection par opérateur

`demo/injection_login.js` lance une route de connexion **vulnérable**
(`/avant/login`) et sa version **corrigée** (`/apres/login`) sur
`127.0.0.1:3001`, avec une base jetable supprimée à l'arrêt (Ctrl+C).

```powershell
node demo/injection_login.js        # terminal 1
curl.exe -i -X POST http://127.0.0.1:3001/avant/login -H "Content-Type: application/json" --data-binary "@examples/login_injection.json"   # 200 : connecté sans mot de passe
curl.exe -i -X POST http://127.0.0.1:3001/apres/login -H "Content-Type: application/json" --data-binary "@examples/login_injection.json"   # 400 : refusé
```

La même protection (`hasUnsafeKeys` + contrôle des types) s'applique à
`POST /inspections` : `examples/injection.json` répond `400`.
Résultats complets : [`docs/preuve/j2-04_j2-05_injection_api.md`](../docs/preuve/j2-04_j2-05_injection_api.md).

## Vérification manuelle avec curl

Depuis `api/` (le fichier d'exemple utilise la ruche `RU-0142` du jeu de départ) :

```powershell
curl.exe -i http://127.0.0.1:3000/health
curl.exe -i -X POST http://127.0.0.1:3000/inspections `
  -H "Content-Type: application/json" `
  --data-binary "@examples/inspection.json"
curl.exe -i "http://127.0.0.1:3000/ruches/RU-0142/inspections?limit=20"
```

Le premier POST répond `201`; le rejouer répond `200` sans créer un doublon.
Copier `_id` depuis la réponse pour tester
`GET /inspections/<_id>`. Le fichier `examples/injection.json` doit répondre
`400`.

## Tests

Depuis `api/`, avec le conteneur MongoDB démarré :

```powershell
npm.cmd test
```

Les tests créent une base `queenbee_api_test_*` isolée, couvrent les codes
`201`, `200`, `400`, `404`, `409` et `422`, toutes les routes, la pagination par
curseur, le rejet de l'opérateur, les champs de traçabilité, le journal des
rejets (POST et PUT), les contrôles de cohérence et de doublons, et la page
Swagger (16 tests). La base temporaire est supprimée en fin de test.

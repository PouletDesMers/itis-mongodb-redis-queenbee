# API d'inspections QueenBee — J2-04 / J2-05

API Node.js / Express connectée à MongoDB via le pilote officiel `mongodb`.
Les clients envoient un document d'inspection ; l'API valide les types et
n'accepte jamais un filtre MongoDB fourni par le client.

## Démarrer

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

Réponses principales : `201` créé, `200` rejoué, `400` entrée invalide,
`404` ruche inconnue, `409` UUID réutilisé avec un contenu différent.
`client_uuid` reçoit un index unique sparse ; les inspections existantes sans
ce champ restent lisibles.

### `GET /inspections/:id`

Retourne une inspection par son ObjectId (`200`), `400` si l'identifiant est
mal formé et `404` s'il n'existe pas.

### `GET /ruches/:id/inspections?page=1&limit=20`

Retourne les inspections de la ruche triées par date décroissante puis `_id`
décroissant. `limit` est borné entre 1 et 100. Cette pagination par page est
le socle J2-05 ; J2-07 la fera évoluer vers un curseur.

## Preuve J2-04 — injection par opérateur

Une implémentation vulnérable qui passe directement `req.body.ruche_id` dans
`findOne({ code: req.body.ruche_id })` peut interpréter un objet JSON comme un
opérateur MongoDB. Le test local vérifie ce comportement sur une base de test
isolée, puis envoie la même forme à l'API corrigée : elle rejette les clés
commençant par `$` avant toute requête ou écriture.

Exemple à envoyer uniquement à l'API locale depuis le dossier `api/` :

```powershell
curl.exe -i -X POST http://127.0.0.1:3000/inspections `
  -H "Content-Type: application/json" `
  --data-binary "@examples/injection.json"
```

Résultat après correction : `400 Bad Request` et aucune inspection insérée.
Le serveur ne fournit pas de route volontairement vulnérable ; la preuve
« avant » est limitée au test de la requête MongoDB vulnérable dans la base
éphémère de test.

## Vérification manuelle avec curl

Depuis `api/`, le fichier d'exemple contient `RU-API-E2E` ; remplace ce code
par une ruche présente dans ta base avant l'envoi :

```powershell
curl.exe -i http://127.0.0.1:3000/health
curl.exe -i -X POST http://127.0.0.1:3000/inspections `
  -H "Content-Type: application/json" `
  --data-binary "@examples/inspection.json"
curl.exe -i "http://127.0.0.1:3000/ruches/RU-0142/inspections?page=1&limit=20"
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
`201`, `200`, `400`, `404` et `409`, les trois routes, la pagination et le
rejet de l'opérateur. La base temporaire est supprimée en fin de test.

# INJECTION (J2-04) ET API D'INSPECTIONS (J2-05)

Toutes les requêtes ci-dessous ont été jouées le 17/12/2026 contre MongoDB local (`127.0.0.1`).

---

## J2-04 · Injection par objet d'opérateur

### Montage

[`api/demo/injection_login.js`](../../api/demo/injection_login.js) reproduit la route de connexion de l'API d'exercice vue en séance, en deux versions côte à côte :

| Route | Code |
|---|---|
| `POST /avant/login` | **vulnérable** : `users.findOne({ login, password })` avec les valeurs du corps JSON telles quelles |
| `POST /apres/login` | **corrigé** : rejet des clés `$` et `.` (même imbriquées), puis contrôle des types (`login` et `password` doivent être des chaînes) |

Le serveur n'écoute que sur `127.0.0.1:3001` et utilise une base jetable, `queenbee_demo_injection`, supprimée à l'arrêt (Ctrl+C). Le mot de passe y est stocké en clair **uniquement** pour isoler le sujet : une vraie API compare un hachage (sessions, J3-04).

```powershell
# terminal 1
cd api ; node demo/injection_login.js
# terminal 2 (depuis api/)
curl.exe -i -X POST http://127.0.0.1:3001/avant/login -H "Content-Type: application/json" --data-binary "@examples/login_injection.json"
curl.exe -i -X POST http://127.0.0.1:3001/apres/login -H "Content-Type: application/json" --data-binary "@examples/login_injection.json"
```

### Résultats : mêmes requêtes, avant et après correction

| Corps envoyé (`api/examples/…`) | AVANT `/avant/login` | APRÈS `/apres/login` |
|---|---|---|
| `login_ok.json` : `{ "login": "coordinateur_demo", "password": "Mot2Passe-Demo!" }` | `200` connecté | `200` connecté |
| `login_mauvais_mdp.json` : `{ …, "password": "mauvais" }` | `401` | `401` |
| **`login_injection.json`** : `{ "login": "coordinateur_demo", "password": { "$ne": null } }` | **`200` connecté sans mot de passe** ❌ | **`400` refusé** ✅ |
| **`login_injection_login.json`** : `{ "login": { "$ne": null }, "password": { "$ne": null } }` | **`200` connecté au premier compte** ❌ | **`400` refusé** ✅ |
| `login_type_tableau.json` : `{ …, "password": ["Mot2Passe-Demo!"] }` | `401` | `400` (contrôle de type) |

Sorties brutes :

```
### AVANT / login_injection : { "login": "coordinateur_demo", "password": { "$ne": null } }
HTTP/1.1 200 OK
{"message":"Connecté en tant que coordinateur_demo","role":"coordinateur"}

### AVANT / login_injection_login : { "login": { "$ne": null }, "password": { "$ne": null } }
HTTP/1.1 200 OK
{"message":"Connecté en tant que coordinateur_demo","role":"coordinateur"}

### APRÈS / login_injection
HTTP/1.1 400 Bad Request
{"error":"Requête refusée : opérateur MongoDB interdit."}

### APRÈS / login_injection_login
HTTP/1.1 400 Bad Request
{"error":"Requête refusée : opérateur MongoDB interdit."}

### APRÈS / login_type_tableau
HTTP/1.1 400 Bad Request
{"error":"login et password doivent être des chaînes."}
```

### Explication

JSON permet d'envoyer un **objet** là où le code attend une **chaîne**. `{ "$ne": null }` arrive dans le filtre MongoDB comme un opérateur : `password ≠ null` est vrai pour tout compte, donc la connexion réussit sans mot de passe. Avec un `$ne` sur le login aussi, on est connecté au premier compte de la collection.

La correction a deux niveaux, conformes à l'énoncé :

1. **Rejet des clés commençant par `$`** (et contenant `.`), à toute profondeur : `hasUnsafeKeys` dans [`api/src/validation.js`](../../api/src/validation.js), la même fonction que celle utilisée par l'API d'inspections.
2. **Contrôle des types** : `typeof login === "string"` et `typeof password === "string"`. Il bloque aussi les tableaux et les nombres, que le premier niveau ne voit pas.

### Dans l'API d'inspections

La même attaque sur `POST /inspections` avec `api/examples/injection.json` (`"ruche_id": { "$ne": null }`) :

```
HTTP/1.1 400 Bad Request
{"error":"Les clés commençant par $ ou contenant un point sont interdites."}
```

Aucune inspection n'est écrite (vérifié par le test automatique), et le refus est journalisé dans `rejets` (J2-09).

---

## J2-05 · API d'inspections

Code : [`api/src/`](../../api/src/). Node.js et Express, **pilote natif `mongodb`**, **un seul `MongoClient` partagé** (`maxPoolSize: 10`) créé au démarrage dans [`server.js`](../../api/src/server.js) et injecté dans l'application. Documentation et commandes : [`api/README.md`](../../api/README.md).

### Jeu de requêtes de test (curl, depuis `api/`, API lancée par `npm start`)

| # | Requête | Attendu | Obtenu |
|---|---|---|---|
| 1 | `GET /health` | 200 | `200 {"status":"ok"}` |
| 2 | `POST /inspections` avec `examples/inspection.json` | 201 | `201`, `"replayed":false`, `version: 1` |
| 3 | même POST rejoué (même `client_uuid`, même contenu) | 200 | `200`, `"replayed":true`, même `_id`, aucun doublon |
| 4 | même `client_uuid`, `etat` changé en `critique` | 409 | `409 {"code":"IDEMPOTENCY_CONFLICT"}` |
| 5 | `examples/injection.json` (`ruche_id: {"$ne": null}`) | 400 | `400` clés `$` interdites |
| 6 | ruche inconnue `RU-9999` | 404 | `404 {"error":"Ruche introuvable."}` |
| 7 | `GET /inspections/6b23f1480c960e33e810162a` | 200 | `200`, l'inspection |
| 8 | `GET /inspections/pas-un-id` | 400 | `400` ObjectId invalide |
| 9 | `GET /ruches/RU-0142/inspections?limit=2` | 200 | `200`, 2 éléments triés par `date` puis `_id` décroissants, `pagination.nextCursor` = curseur de la page suivante (J2-07) |
| 10 | `GET /ruches/RU-0142/inspections?limit=500` | 400 | `400`, `limit` doit être compris entre 1 et 100 |

```powershell
curl.exe -i http://127.0.0.1:3000/health
curl.exe -i -X POST http://127.0.0.1:3000/inspections -H "Content-Type: application/json" --data-binary "@examples/inspection.json"
curl.exe -i -X POST http://127.0.0.1:3000/inspections -H "Content-Type: application/json" --data-binary "@examples/injection.json"
curl.exe -i http://127.0.0.1:3000/inspections/<_id>
curl.exe -i "http://127.0.0.1:3000/ruches/RU-0142/inspections?limit=2"
```

Réponse 201 (extrait) :

```json
{"replayed":false,"inspection":{"_id":"6b23f1480c960e33e810162a",
 "client_uuid":"5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb","auteur":"u-1042",
 "cree_le":"2026-12-17T14:27:20.644Z","date":"2026-12-17T10:00:00.000Z","etat":"bon",
 "modifie_le":"2026-12-17T14:27:20.644Z","observations":[…],
 "origine":"app_terrain","ruche_id":"RU-0142","version":1}}
```

### Tests automatiques

`npm test` (depuis `api/`) crée une base `queenbee_api_test_*` isolée et la supprime à la fin. Résultat : **16 tests sur 16** (les 5 derniers viennent du contrôle de cohérence, voir [controle_coherence.md](../controle_coherence.md)).

```
✔ crée une inspection, relit par id et rejoue un POST idempotent
✔ refuse un corps avec opérateur MongoDB avant toute écriture
✔ retourne 409 si un UUID existant est réutilisé avec un autre contenu
✔ rejette les types incorrects et les ObjectId invalides
✔ pose les champs de traçabilité à la création (J2-09)
✔ refuse un auteur non pseudonyme (pas d'e-mail ni de nom)
✔ journalise les rejets sans le corps brut (J2-09)
✔ journalise aussi les refus de modification (PUT)
✔ sert la documentation Swagger et le contrat OpenAPI
✔ pagine par curseur (date, _id) sans doublon ni saut (J2-07)
✔ refuse un curseur invalide et l'ancienne pagination par page
✔ refuse une inspection incohérente (422) : futur, trop ancienne, varroa contradictoire
✔ refuse le doublon d'une inspection envoyée avec un autre client_uuid (409)
✔ accepte une mesure plausible, rejoue sans doublon et refuse un doublon différent
✔ refuse une mesure impossible dans son contexte (422)
✔ tient compte de la saison : 10 °C possible à Kolda en janvier, pas en juillet
ℹ pass 16 · fail 0
```

### Limites

- La pagination de `GET /ruches/:id/inspections` est passée de `skip` à un curseur sur (`date`, `_id`) en J2-07 : voir [j2-07_pagination_curseur.md](j2-07_pagination_curseur.md). Le paramètre `page` reste accepté pour compatibilité.
- Il n'y a pas encore d'authentification : `auteur` est envoyé par le client et vaut `u-anonyme` par défaut, en attendant les sessions de J3-04.

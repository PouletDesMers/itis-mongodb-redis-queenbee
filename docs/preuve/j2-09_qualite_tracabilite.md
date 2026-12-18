# QUALITÉ ET TRAÇABILITÉ (J2-09)

**Fichiers :**
- [`api/src/app.js`](../../api/src/app.js) : champs de traçabilité et journal des rejets
- [`api/src/validation.js`](../../api/src/validation.js) : contrôle de `auteur` et `origine`
- [`api/src/server.js`](../../api/src/server.js) : index TTL du journal
- [`mongo/indicateur_rejets.js`](../../mongo/indicateur_rejets.js) : indicateur de rejet
- [`docs/dictionnaire.md`](../dictionnaire.md) : mis à jour (nouveaux champs, collection `rejets`, tableau des règles de qualité)

## 1. Règles de qualité

| Règle | Où | Preuve |
|---|---|---|
| Schéma JSON (types, champs obligatoires, bornes) | MongoDB, `collMod` strict / error | [j2-03_validation_schemas.md](j2-03_validation_schemas.md) : 9 refus et 2 acceptations |
| Validation des entrées et rejet des opérateurs `$` | API, `validation.js` | [j2-04_j2-05_injection_api.md](j2-04_j2-05_injection_api.md) |
| Idempotence (`client_uuid` unique, `upsert` + `$setOnInsert`) | API + index `client_uuid_unique` | POST rejoué → `200`, aucun doublon |
| Intégrité référentielle (ruche existante) | API | ruche `RU-9999` → `404` |
| **Tout refus est journalisé** | API → collection `rejets` | ci-dessous |

## 2. Document tracé

Chaque inspection créée par l'API reçoit, **côté serveur** et une seule fois (dans le `$setOnInsert`), ses champs de traçabilité :

| Champ | Rôle | Valeur |
|---|---|---|
| `auteur` | qui | identifiant **pseudonyme** `u-xxxx` ; un e-mail ou un nom est refusé (400) |
| `cree_le` / `modifie_le` | quand | date du serveur, jamais celle du client |
| `origine` | d'où | `app_terrain` ou `api` (`import` et `script` sont réservés aux traitements par lot) |
| `version` | état du document | `1` à la création (base pour les conflits de J2-06) |

Document réellement écrit par `POST /inspections` le 17/12/2026 :

```js
{
  _id: ObjectId('6b23f1480c960e33e810162a'),
  client_uuid: '5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb',
  auteur: 'u-1042',                                 // qui
  cree_le: ISODate('2026-12-17T14:27:20.644Z'),     // quand (création)
  date: ISODate('2026-12-17T10:00:00.000Z'),        // date de la visite (saisie terrain)
  etat: 'bon',
  modifie_le: ISODate('2026-12-17T14:27:20.644Z'),  // quand (dernière modification)
  observations: [ { type: 'couvain', etat: 'compact' },
                  { type: 'varroa', niveau: 2, photos: [ 'varroa_test.jpg' ] },
                  { type: 'note', texte: 'Inspection de demonstration.' } ],
  origine: 'app_terrain',                           // d'où
  ruche_id: 'RU-0142',
  version: 1
}
```

`date` (le moment de la visite, saisi hors connexion) et `cree_le` (l'arrivée sur le serveur) sont volontairement distincts : l'écart entre les deux mesure le délai de synchronisation.

## 3. Journal des documents refusés

La collection `rejets` est alimentée à chaque réponse `400`, `404` ou `409` de `POST /inspections`, ainsi qu'à chaque refus par le schéma MongoDB (code 121).

**Minimisation (gouvernance, axe 7) :** le journal ne contient **ni le corps brut** (une note de terrain peut contenir des données personnelles ou une localisation), **ni l'adresse IP**. Il garde seulement le motif, la route, les noms des champs reçus, et le `client_uuid` et le `ruche_id` s'ils sont des chaînes. Un objet `{ "$ne": null }` n'est donc jamais recopié. Une panne du journal ne fait jamais échouer la réponse au client.

**Rétention (axe 6) :** 90 jours, purge automatique par l'index TTL `rejets_ttl_90j` (`expireAfterSeconds: 7776000`).

Journal après le jeu de requêtes de [j2-04_j2-05_injection_api.md](j2-04_j2-05_injection_api.md) :

```js
[
  { date: ISODate('2026-12-17T14:27:21.040Z'), route: 'POST /inspections', code_http: 409,
    motif: "Conflit d'idempotence : client_uuid déjà utilisé.",
    champs_recus: ['client_uuid','ruche_id','auteur','origine','date','etat','observations'],
    client_uuid: '5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb', ruche_id: 'RU-0142' },
  { date: ISODate('2026-12-17T14:27:21.189Z'), route: 'POST /inspections', code_http: 400,
    motif: 'Les clés commençant par $ ou contenant un point sont interdites.',
    champs_recus: ['client_uuid','ruche_id','date','etat','observations'],
    client_uuid: '6e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb' },          // ruche_id (objet $ne) non recopié
  { date: ISODate('2026-12-17T14:27:21.351Z'), route: 'POST /inspections', code_http: 404,
    motif: 'Ruche introuvable.',
    champs_recus: ['client_uuid','ruche_id','date','etat','observations'],
    client_uuid: '7e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb', ruche_id: 'RU-9999' }
]
```

## 4. Indicateur de rejet

```bash
docker exec -i queenbee-mongodb mongosh queenbee --quiet < mongo/indicateur_rejets.js
```

Taux de rejet = rejets / (rejets + inspections créées) sur 24 h. Les inspections créées sont comptées grâce à `cree_le`.

```
Période : 24 h | inspections créées : 1 | rejets : 3 | taux de rejet : 75.0 %
Rejets par code HTTP et motif :
  400 | 1 | Les clés commençant par $ ou contenant un point sont interdites.
  409 | 1 | Conflit d'idempotence : client_uuid déjà utilisé.
  404 | 1 | Ruche introuvable.
```

Le taux de 75 % vient du jeu de démonstration, volontairement composé de requêtes invalides. En exploitation, un taux qui monte signale un problème concret : une version de l'application terrain qui envoie un mauvais format, une ruche absente du référentiel, ou une tentative d'injection répétée.

Le test automatique `journalise les rejets sans le corps brut (J2-09)` vérifie la minimisation : le texte d'une note envoyée dans un corps refusé n'apparaît pas dans le journal.

## Limites

- `auteur` est déclaré par le client tant qu'il n'y a pas d'authentification. En J3-04, il devra venir de la session, sinon n'importe qui peut signer au nom d'un autre.
- `modifie_le` n'évolue pas encore, car l'API ne propose pas de modification. La mise à jour (`version` + 1, `modifie_le`) relève de J2-06.
- Les inspections importées avant J2 n'ont pas de champs de traçabilité : le schéma les laisse facultatifs pour ne pas les rendre invalides.
- Les refus des routes de lecture (`GET` avec un paramètre invalide) ne sont pas journalisés : le journal vise les **documents** refusés.

# J2-06 : Saisies hors connexion et règle de résolution des conflits

Cas d'utilisation : **UC-A01, inspection hors ligne**.
Code : [`api/src/app.js`](../api/src/app.js) (route `PUT`, fonctions de fusion),
[`api/src/validation.js`](../api/src/validation.js) (`validateInspectionUpdate`),
[`scripts/simulate_sync.js`](../scripts/simulate_sync.js) (scénario).

## 1. Le problème

Sur le terrain, l'apiculteur saisit ses inspections sans réseau. Le téléphone les
synchronise plus tard. Cela pose deux risques :

- **le doublon** : après une coupure, le téléphone ne sait pas si l'envoi a
  abouti et renvoie la même saisie ;
- **le conflit** : deux téléphones modifient la même inspection hors ligne. Sans
  règle, la seconde synchronisation écraserait la première sans que personne le
  voie (« mise à jour perdue »).

## 2. Idempotence de la création (`POST /inspections`)

- L'identifiant `client_uuid` (UUID v4) est généré **par le téléphone** au
  moment de la saisie, puisque le serveur est injoignable.
- Le serveur exécute
  `updateOne({ client_uuid }, { $setOnInsert: document }, { upsert: true })` :
  il insère si l'UUID est inconnu, et ne modifie rien sinon. Le document est
  créé avec `version: 1`.
- L'index `{ client_uuid: 1 }` est **unique**, ce qui garantit l'absence de
  doublon même si deux envois arrivent au même instant (erreur `E11000`
  interceptée). Il est aussi **sparse** : les inspections historiques sans
  `client_uuid` ne sont pas indexées, sinon elles partageraient toutes la valeur
  `null` dans un index unique.

| Situation | Réponse |
|---|---|
| Première réception | `201`, `replayed: false` |
| Même UUID, même contenu (renvoi) | `200`, `replayed: true`, même `_id` |
| Même UUID, contenu différent | `409 IDEMPOTENCY_CONFLICT` |

## 3. Détection des conflits (`PUT /inspections/:client_uuid`)

Le client envoie `{ version, etat, observations }`. `version` indique **la
version sur laquelle il a travaillé hors ligne**. `ruche_id`, `date` et
`client_uuid` ne sont pas modifiables (liste blanche).

On utilise le **verrouillage optimiste** : la modification n'est appliquée que si
la base est toujours dans cette version, en **une seule opération atomique** :

```js
findOneAndUpdate(
  { client_uuid, version },                                    // version attendue
  { $set: { etat, observations, modifie_le }, $inc: { version: 1 } }
)
```

Si aucun document ne correspond alors que l'inspection existe, c'est qu'un autre
téléphone est passé avant : **le conflit est détecté**.
Un `findOne` suivi d'un `updateOne` ne suffirait pas : deux clients pourraient
lire la même version avant que l'un des deux n'écrive.

## 4. Règle choisie : fusion des observations

| Champ | Règle | Justification |
|---|---|---|
| `observations` | union des observations du serveur et du client, sans doublon | aucune saisie de terrain n'est perdue |
| `etat` | le plus grave (`critique` > `surveillance` > `bon`) | précaution sanitaire : une alerte n'est jamais effacée |
| `version` | + 1 | la fusion est une nouvelle version |
| `derniere_resolution` | `{ regle: "fusion", version_client, version_serveur, le }` | traçabilité de la résolution |

La fusion est **commutative** : l'état final est le même quel que soit l'ordre
d'arrivée des deux téléphones.

Règles écartées :
- **Dernière écriture gagne** : simple, mais elle perd silencieusement la saisie
  du premier apiculteur, par exemple une alerte varroa.
- **Arbitrage manuel** : le plus sûr, mais il bloque la synchronisation tant
  qu'un humain n'a pas tranché, et il demande une interface dédiée.

## 5. Cas particuliers

| Cas | Comportement |
|---|---|
| Rejeu d'une modification déjà intégrée | la fusion ne change rien, donc aucune écriture : `200`, `replayed: true`, version inchangée |
| Version annoncée supérieure à celle de la base | `409 VERSION_INCONNUE` |
| Écriture concurrente pendant la fusion | l'écriture de la fusion est elle aussi filtrée par la version lue ; jusqu'à 3 essais, puis `409 VERSION_CONFLICT` |
| UUID inconnu | `404` |

## 6. Limites 

- **Les suppressions ne se propagent pas.** Le serveur reçoit l'état final de
  chaque téléphone, pas la liste des opérations. Une observation retirée par A
  mais conservée par B réapparaît après la fusion. Exemple : le varroa niveau 2,
  remplacé par niveau 6 chez A, est revenu. On préfère une observation en trop,
  que l'apiculteur pourra trier, à une alerte perdue.
- Deux observations de même type aux valeurs différentes (varroa 2 et varroa 6)
  sont toutes les deux conservées. C'est à l'apiculteur de les interpréter.
- Piste d'amélioration : synchroniser un **journal d'opérations** (ajout et
  suppression) plutôt que l'état final, comme le font les CRDT.

## 7. Preuve

Prérequis : MongoDB et l'API démarrés (`cd api`, puis `npm.cmd start`).

```powershell
node scripts/simulate_sync.js
```

Le scénario crée une inspection, la rejoue, puis fait synchroniser **en même
temps** (`Promise.all`) deux téléphones partis de la v1. Il vérifie ensuite
l'état final, le rejeu et la version impossible.

Résultat : **14 vérifications OK, 0 échec**. Voir [preuve/j2-06_hors_connexion.md](preuve/j2-06_hors_connexion.md).

# SYNCHRONISATION HORS CONNEXION (J2-06)

**API :** `http://127.0.0.1:3000`

## Scénario testé

### 1. Création initiale

Création de l'inspection avec l'UUID client `6f34df76-c122-4d5d-8f47-a3d3d5273307`.

- `POST` -> `201`
- Version initiale : `1`

### 2. Rejeu hors réseau

Le téléphone renvoie la même création après une coupure réseau.

- `POST` rejoué -> `200`, `replayed: true`
- Même `_id` : aucun doublon créé

### 3. Modifications hors ligne

Après le découplage réseau, A et B modifient la version `1` chacun de son côté :

| Client | Modification |
|---|---|
| A | état `critique` et varroa niveau `6` |
| B | état `surveillance` et note « frelons » |

### 4. Synchronisation simultanée

A et B reviennent en réseau et synchronisent en même temps.

- A -> `200`, fusion `false`
- B -> `200`, fusion `true`

Les deux synchronisations sont acceptées avec `200`. Une seule retourne `fusion: true`, ce qui confirme que le conflit a été détecté puis résolu.

## Etat final

- Version : `3`
- Etat : `critique`
- Nombre d'observations : `4`
- Etat `critique` conservé : la gravité la plus élevée gagne
- Observation de A conservée : varroa niveau `6`
- Observation de B conservée : note « frelons »
- Fusion tracée dans `derniere_resolution`

Le passage de la version `1` à la version `3` correspond à une séquence `v1 -> v2 -> v3` par fusion.

## Contrôles complémentaires

### Rejeu de la synchronisation de B

- `PUT` rejoué -> `200`, `replayed: true`
- Version inchangée : `3`
- Aucun écriture supplémentaire

### Version inexistante

Une modification annonce une version qui n'existe pas : `v99`.

- `PUT v99` -> `409`
- Code : `VERSION_INCONNUE`

## Bilan

```text
Bilan : 14 OK, 0 ECHEC(S)
SIMULATION REUSSIE
```

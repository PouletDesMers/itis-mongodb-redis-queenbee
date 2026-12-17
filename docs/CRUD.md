# J1-02 — Prise en main CRUD MongoDB

Le script [`../scripts/j1_crud.js`](../scripts/j1_crud.js) est la preuve
exécutable du cycle CRUD. Il crée trois ruches de test aux caractéristiques
différentes, puis réalise le cycle complet d'une inspection.

## Exécution

Depuis PowerShell à la racine du dépôt :

```powershell
Get-Content -Raw scripts/j1_crud.js | docker exec -i queenbee-mongodb mongosh queenbee --quiet --file /dev/stdin
```

## Opérations démontrées

L'inspection utilise le modèle du dépôt : `ruche_id`, `date`, `etat` et le
tableau d'observations imbriquées.

1. **CREATE** — `insertOne` crée une inspection pour `RU-0401`.
2. **READ** — `findOne` relit l'inspection par son `_id`.
3. **UPDATE** — `updateOne` modifie son état et ajoute une observation avec
   `$push`.
4. **DELETE** — `deleteOne` supprime précisément l'inspection par son `_id`.
5. **Vérification** — une lecture par le même `_id` retourne `null`.

Le script supprime uniquement les ruches de test `RU-0401`, `RU-0402` et
`RU-0403` avant de les recréer. Il ne supprime pas les collections et n'utilise
pas `deleteMany({})`.

Les valeurs `_id` et les résultats exacts sont produits par MongoDB à chaque
exécution ; ils ne sont donc pas recopiés ici comme s'ils étaient constants.
Le script affiche les identifiants, les compteurs d'update et de suppression,
la vérification après suppression et les compteurs finaux.
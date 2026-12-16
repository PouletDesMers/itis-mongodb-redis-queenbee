# TP CRUD — MongoDB

## 1. CREATE (Création)

**Requête :**
```javascript
db.inspections.insertOne({
  ruche: "RU-0144",
  etat: "bon",
  date: new Date()
})
```

**Résultat :**
```javascript
{
  acknowledged: true,
  insertedId: ObjectId('6b22748302b9aa17b3328d1a')
}
```

---

## 2. READ (Lecture)

**Requête :**
```javascript
db.inspections.find({ ruche: "RU-0144" })
```

**Résultat :**
```javascript
[
  {
    _id: ObjectId('6b22748302b9aa17b3328d1a'),
    ruche: 'RU-0144',
    etat: 'bon',
    date: ISODate('2026-12-16T11:22:43.671Z')
  }
]
```

---

## 3. UPDATE (Mise à jour)

**Requête :**
```javascript
db.inspections.updateOne(
  { ruche: "RU-0144" },
  { $set: { etat: "faible" } }
)
```

**Résultat :**
```javascript
[
  {
    _id: ObjectId('6b22748302b9aa17b3328d1a'),
    ruche: 'RU-0144',
    etat: 'bon',
    date: ISODate('2026-12-16T11:22:43.671Z')
  }
]
```

---

## 4. DELETE (Suppression)

**Requête :**
```javascript
db.inspections.deleteOne({ ruche: "RU-0144" })
```

**Résultat :**
```javascript
db.inspections.deleteOne({ ruche: "RU-0144" })
```

---

## 5. READ après DELETE (Vérification)

**Requête :**
```javascript
db.inspections.insertOne({
  ruche: "RU-0144",
  etat: "bon",
  date: new Date()
})
```

**Résultat :**
```javascript
{
  acknowledged: true,
  insertedId: ObjectId('6b22748302b9aa17b3328d1a')
}
```
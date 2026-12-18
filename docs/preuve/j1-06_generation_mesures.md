# GÉNÉRATION DU JEU VOLUMINEUX

1. **Codes des ruches :** 400 (`RU-0500` à `RU-0899`)
2. **Ruches préparées :** 400 (50 par site)
3. **Période :** `2026-12-14T00:00:00.000Z` -> `2026-12-16T23:45:00.000Z` (288 créneaux par ruche)
4. **Mesures préparées :** 115 200
5. **Bornes des valeurs générées :**
   - `temperature` : 33.1 à 36.9 °C
   - `humidite` : 48 à 77 %
   - `poids_kg` : 19.24 à 40.96 kg

   **Première mesure :**

   ```js
   {
     ruche_id: 'RU-0500',
     date: ISODate('2026-12-14T00:00:00.000Z'),
     temperature: 34.4,
     humidite: 69,
     poids_kg: 37.38
   }
   ```

   **Dernière mesure :**

   ```js
   {
     ruche_id: 'RU-0899',
     date: ISODate('2026-12-16T23:45:00.000Z'),
     temperature: 33.9,
     humidite: 70,
     poids_kg: 24.51
   }
   ```

6. **Nettoyage ciblé :** 400 ruche(s) et 115 200 mesure(s) d'une exécution précédente supprimées
7. **Ruches insérées :** 400
8. **Mesures insérées :** 115 200 en 24 lots de 5 000
9. **Comptage en base :**

| Collection | Détail | Nombre |
| --- | --- | --- |
| `hives` | total | 405 |
| `measures` | total | 115 210 |
| `measures` | générées *(attendu : 115 200)* | 115 200 |

10. **Ruches générées par site :**

| Site | Nombre de ruches |
| --- | --- |
| Abidjan-02 | 50 |
| Bouake-01 | 50 |
| Dakar-01 | 50 |
| Douala-01 | 50 |
| Kolda-03 | 50 |
| Thies-02 | 50 |
| Yamoussoukro-01 | 50 |
| Yaounde-01 | 50 |

11. **Type du champ `date` :** BSON Date OK
12. **Taille de `measures` :** 12.15 Mo de données, 6.29 Mo sur disque, 110 octets/document en moyenne
13. **Durée totale :** 5.0 s

---

> **GÉNÉRATION RÉUSSIE** (>= 100 000 mesures)
# J1-04 — Décision d'architecture des données

## Décision

Les clients passent par une API unique. Dans le périmètre du TP, MongoDB porte
les inspections, les mesures et les documents opérationnels des ruches. Redis
sert uniquement aux données temporaires. PostgreSQL/PostGIS reste le référentiel
relationnel et géographique du cahier des charges commun, mais n'est pas
implémenté dans ce TP.

| Concept métier | Stockage retenu | Pourquoi ? | Source de vérité ? |
|---|---|---|---|
| Utilisateurs | PostgreSQL | Les rôles, identités et relations sont structurés et nécessitent des contraintes relationnelles. | Oui, référentiel commun |
| Ruches | MongoDB (`hives`) | Document opérationnel avec tags et position GeoJSON, lu avec les inspections et les mesures. Le champ `site` reste une référence. | Copie opérationnelle dans le TP ; référentiel commun à synchroniser |
| Sites | PostgreSQL/PostGIS | Données partagées, relations avec coopératives et géométries, requêtes spatiales. | Oui, référentiel commun |
| Mesures | MongoDB (`measures`) | Flux volumineux de mesures horodatées, écritures fréquentes et lectures par ruche/période. | Oui |
| Inspections | MongoDB (`inspections`) | Une inspection et ses observations hétérogènes se lisent et se synchronisent comme un document, y compris hors connexion. | Oui |
| Récoltes | PostgreSQL | Données métier structurées, liées aux ruches/sites et susceptibles d'être agrégées avec d'autres référentiels. | Oui, référentiel commun |
| Alertes | Redis | Publication, compteurs et cache d'alertes rapides ; une alerte en cache peut être reconstruite. | Non |

## Règles à défendre à l'oral

- **MongoDB** est la source de vérité des inspections et mesures ; les observations
  sont imbriquées dans l'inspection, tandis que chaque mesure est un document
  séparé.
- **Redis** est un accélérateur et un stockage temporaire, jamais le seul endroit
  où conserver une donnée métier.
- **PostgreSQL/PostGIS** porte les référentiels partagés et les relations
  nécessitant intégrité et requêtes spatiales. Son absence d'implémentation dans
  le TP est un choix de périmètre, pas un oubli.
- L'API est le point d'entrée commun : elle valide les entrées et décide quel
  stockage interroger.

Les documents et choix détaillés du modèle MongoDB sont dans
[`modele_documents.md`](modele_documents.md).

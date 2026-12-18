# QueenBee : présentation de 5 minutes (J3-10)

> Support préparé par Brice (J3-10). 6 diapositives, minutage du chapitre 8 du cahier des charges. Tous les chiffres viennent de nos mesures
> (jeu volumineux : 115 210 mesures, 411 ruches). Chaque diapositive indique **qui parle** et **quelle preuve montrer**.
> Démonstration : captures d'écran plutôt que du direct (consigne). Répéter une fois en chronométrant.

---

## Diapo 1 · Contexte et notre réponse (0:00 – 0:30) · *Riantsoa*

> **MongoDB pour ce qui arrive du terrain, PostgreSQL pour le référentiel, Redis uniquement pour accélérer et
> alerter — jamais comme source de vérité. Chaque choix est prouvé par une mesure.**

- Groupe : Clément · Aimé Césaire · Riantsoa · Brice.
- Le client ne parle qu'à **une API**, qui valide puis choisit la base.

---

## Diapo 2 · MongoDB : ce qu'on y met et pourquoi (0:30 – 1:30) · *Clément*

| Donnée | Modèle | Pourquoi |
|---|---|---|
| Inspection | **1 document**, observations imbriquées | saisie et synchronisée d'un bloc, même hors connexion |
| Mesure capteur | 1 document par mesure | gros volume (38 400 par jour), lue par ruche et période |
| Ruche | document, référence au site par son nom | lue avec inspections et mesures, position GPS |

- **Index (ruche, date)** : 115 210 mesures lues → **3**.
- **API d'inspections** : 201 créée · **200** si rejouée (pas de doublon) · 409 conflit · 400 injection refusée.
- Preuve à montrer : capture Swagger (201 puis 200 `replayed: true`).

---

## Diapo 3 · Redis : ce qu'on y met et pourquoi (1:30 – 2:30) · *Aimé Césaire puis Riantsoa*

| Besoin | Clé Redis | Durée de vie |
|---|---|---|
| Tableau de bord par site | `synthese:<site>` + verrou anti-avalanche | 300 s ± 30, effacée à chaque inspection |
| Sessions, blocage après 5 échecs, limitation | `session:*`, `echecs:*`, `debit:*` | jeton / 15 min / 60 s |
| Dernier état, priorité des ruches, file | `ruche:<code>` (hash), `risque` (ensemble trié), `file:envois` (liste) | 24 h / reconstructibles |
| Alerte inspection critique | canal `alertes:<site>` | rien n'est stocké |

- *Aimé Césaire* : « Redis est une mémoire très rapide. Il sert aussi à **protéger la connexion** : une session dure 15 minutes et se coupe dès qu'on se déconnecte ; après **5 mauvais mots de passe**, le compte est bloqué 15 minutes (réponse 429, même avec le bon mot de passe) ; au-delà de **60 requêtes par minute**, l'API fait patienter. Et Redis ne voit jamais le login ni l'adresse IP en clair, seulement une empreinte. »
- *Riantsoa* : Redis **sécurisé** — sans mot de passe `NOAUTH`, compte de l'API limité (`CONFIG GET` → `NOPERM`), port fermé, secrets générés hors dépôt. Alerte reçue en direct par un abonné ; **pas durable** : un abonné absent la perd (une file durable, comme les Streams, la garderait).

---

## Diapo 4 · Base relationnelle : ce qu'on y laisse et pourquoi (2:30 – 3:30) · *Brice*

| Donnée | Où | Pourquoi |
|---|---|---|
| Utilisateurs et rôles | PostgreSQL | identités, droits, contraintes d'intégrité |
| Sites, coopératives | PostgreSQL + PostGIS | relations partagées, requêtes géographiques |
| Récoltes | PostgreSQL | données structurées, agrégées avec le référentiel |

- Non implémenté dans le TP : **choix de périmètre, pas un oubli** (tableau de décision J1-04).
- Ne pas utiliser MongoDB pour ces données est aussi un choix : elles ont besoin de jointures et de contraintes.

---

## Diapo 5 · Résultats mesurés (3:30 – 4:15) · *Clément*

| Mesure | Avant | Après |
|---|---:|---:|
| Index : mesures lues pour une ruche | 115 210 | **3** |
| Filtrer avant de regrouper : mesures traitées | 115 210 | **38 400** |
| Cache : temps moyen du rapport par site (100 requêtes) | 27,8 ms | **2,2 ms** (÷ 8 à 17) |
| Cache : agrégations MongoDB pour 100 requêtes | 104 | **2** (− 98 %) |
| Cache : taux de réussite | — | **99 %** |
| 10 requêtes simultanées, cache vide | 10 calculs sans verrou | **1 calcul** |

Preuve : [`docs/rapport_mesure.pdf`](../docs/rapport_mesure.pdf), [`docs/rapport_index.md`](../docs/rapport_index.md).

---

## Diapo 6 · Gouvernance et conclusion (4:15 – 5:00) · *Brice (gouvernance), Riantsoa (conclusion)*

**Nos 3 décisions, appliquées dans le code** ([fiche](../docs/gouvernance.md)) :
1. **Redis n'est jamais la source de vérité** : panne Redis → l'inspection est quand même enregistrée, la synthèse est recalculée.
2. **Minimisation** : auteur pseudonyme `u-1042`, journal des refus sans contenu ni IP (purgé à 90 jours), alertes sans donnée personnelle.
3. **Moindre privilège** : comptes Redis limités, secrets hors dépôt, donnée vérifiée par l'API **et** par le schéma MongoDB.

**Une limite** : MongoDB sur un seul serveur et sans compte limité → perte possible depuis la dernière sauvegarde.
**Une piste** : replica set de 3 nœuds en `w: "majority"`, authentification MongoDB, sauvegarde quotidienne hors serveur.

---

## Répartition de la parole

| Qui | Diapos | Durée |
|---|---|---|
| Riantsoa | 1, fin de 3, conclusion | ≈ 1 min 15 |
| Clément | 2, 5 | ≈ 1 min 45 |
| Aimé Césaire | début de 3 (sessions, blocage, limitation) | ≈ 30 s |
| Brice | 4, gouvernance | ≈ 1 min 30 |

## Captures à préparer (secours si la démonstration échoue)

1. Swagger : `POST /inspections` → 201, puis le même → 200 `replayed: true`.
2. `curl -i …/sites/Kolda-03/synthese` deux fois : `X-Cache: MISS` puis `HIT`.
3. `docker exec queenbee-redis redis-cli PING` → `NOAUTH` ; `sh /redis/cli.sh api CONFIG GET dir` → `NOPERM`.
4. Deux terminaux : l'abonné reçoit l'alerte `alertes:Kolda-03` après une inspection critique.
5. *(Aimé Césaire)* 6ᵉ tentative de connexion → 429 ; boucle de requêtes → 429.

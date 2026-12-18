# QueenBee : ce que nous avons fait (jours 1 et 2)

> Support de la présentation de 5 minutes, partie MongoDB.
> La partie Redis (jour 3) sera ajoutée demain.
> Tous les chiffres viennent de nos propres mesures, sur une base de **115 200 mesures générées**.

---

## Notre réponse en une phrase

> **MongoDB pour ce qui arrive du terrain** (inspections saisies hors connexion, flux de mesures des capteurs), **PostgreSQL pour le référentiel** (utilisateurs, sites, récoltes), **Redis uniquement pour accélérer**, jamais comme source de vérité. Chaque choix est prouvé par une mesure.

---

## 1. Qui stocke quoi (jour 1)

| Donnée | Où | Pourquoi, en une ligne |
|---|---|---|
| Inspections | **MongoDB** | Une visite (couvain, varroa, photos, note) se saisit et se synchronise **d'un seul bloc**, même hors ligne |
| Mesures des capteurs | **MongoDB** | Gros volume (38 400 par jour), une écriture par mesure, lues par ruche et par période |
| Ruches | **MongoDB** (copie) | Lues avec leurs inspections et leurs mesures ; position GPS pour la recherche de proximité |
| Utilisateurs, sites, récoltes | **PostgreSQL** (non codé dans le TP) | Relations, intégrité, géographie : c'est le cœur du cahier des charges commun |
| Alertes | **Redis** (jour 3) | Diffusion instantanée ; une alerte perdue peut être recalculée |

**Modèle retenu :** une inspection = un document qui contient ses observations. Une mesure = un document. La ruche fait référence à son site par son nom, sans copier les données du site.
Avec une base relationnelle, une inspection serait répartie sur 3 ou 4 tables (inspection, observations, photos) et sa lecture demanderait des jointures.

---

## 2. Résultats mesurés

### Jour 1 : l'index change tout

Nous avons généré **115 200 mesures** (400 ruches × 96 mesures par jour × 3 jours) avec un script rejouable, puis demandé « toutes les mesures d'une ruche, de la plus récente à la plus ancienne ».

| | Sans index | Avec l'index (ruche, date) |
|---|---:|---:|
| Mesures lues par MongoDB | **115 210** | **3** |
| Temps | 37 ms | ~0 ms |

→ Sans index, MongoDB lit toute la collection pour trouver 3 mesures. Avec l'index, il lit **exactement les 3 mesures utiles**, déjà triées par date.
Nous avons aussi ajouté un index géographique (« ruches à proximité d'un point » : 52 ruches trouvées par l'index) et un index texte (recherche du mot « frelon » dans les notes).

### Jour 2 : l'ordre des étapes compte

Calcul « température moyenne d'une ruche pour un jour donné » :

| | Regrouper puis filtrer | **Filtrer d'abord** |
|---|---:|---:|
| Mesures lues (une ruche, un jour) | 288 | **96** (÷ 3) |
| Mesures traitées (toutes les ruches, un jour) | 115 210 | **38 400** |
| Temps (toutes les ruches) | 89 ms | **55 ms** |

→ MongoDB remet parfois lui-même les étapes dans le bon ordre, mais **pas quand on filtre sur une valeur calculée**. Règle retenue : toujours filtrer en premier, sur les champs d'origine.

### Jour 2 : les tableaux de bord (agrégations)

| Ce qu'on calcule | Résultat |
|---|---|
| Moyennes par ruche et par jour (température, humidité, poids) | 1 205 lignes, 96 mesures par ruche et par jour : la cadence du cahier des charges est respectée |
| Ruches **non inspectées depuis 30 jours** (à prioriser) | 405 ruches ; testé avec 3 ruches témoins (jamais inspectée, inspectée il y a 45 jours, inspectée il y a 60 puis 5 jours) : les 3 cas sont corrects |
| Rapport par site (tableau de bord du coordinateur) | 8 sites : ruches, moyennes de température, d'humidité et de poids, dernière mesure, inspections par état. **107 ms** pour tous les sites, **34 ms** pour un seul site (filtre placé en premier). C'est ce calcul que Redis gardera en cache au jour 3 |
| Niveau moyen de varroa par ruche | ruche la plus touchée : RU-0202 (niveau 8 sur 10) |

---

## 3. L'API d'inspections (jour 2)

Une API web devant MongoDB. **Démonstration en direct dans Swagger** : `http://127.0.0.1:3000/docs`.

| Ce qu'on envoie | Ce que répond l'API |
|---|---|
| Une inspection | **201** créée |
| **La même**, renvoyée après une coupure réseau | **200** : rien n'est dupliqué |
| Le même identifiant, mais un autre contenu | **409** : conflit détecté |
| Une valeur impossible (état « inconnu », varroa à 15) | **400** refusée |
| Une ruche qui n'existe pas | **404** |
| Une tentative d'injection `{"$ne": null}` | **400** refusée |

**Saisie hors connexion :** c'est l'application terrain qui fabrique l'identifiant de l'inspection. Elle peut donc renvoyer la même inspection autant de fois que nécessaire sans créer de doublon.

### Deux téléphones modifient la même inspection sans réseau

Cas réel : deux apiculteurs repartent avec la même inspection (version 1) et la modifient hors ligne. A la passe en **critique** (varroa niveau 6). B ajoute une note « frelons ». Puis les deux synchronisent **au même moment**.

| Ce qui se passe | Résultat |
|---|---|
| A arrive en premier | accepté, version 1 → **2** |
| B arrive ensuite, parti de la version 1 | **conflit détecté**, résolu par **fusion** → version **3** |
| État final | **critique** (le plus grave est toujours gardé), les observations de A **et** de B sont présentes, la fusion est notée dans le document |
| B renvoie sa modification (coupure réseau) | rien n'est réécrit (version toujours 3) |

**Pourquoi la fusion ?** « Dernière écriture gagne » aurait effacé sans bruit l'alerte varroa de A ; l'arbitrage manuel bloquerait la synchronisation en attendant qu'un humain tranche. La fusion ne perd **aucune saisie de terrain**.
**Preuve :** la simulation automatique de deux téléphones concurrents donne **14 vérifications OK, 0 échec**.
**Limite :** une observation supprimée par un téléphone peut réapparaître après la fusion. Nous préférons une observation en trop, que l'apiculteur peut trier, à une alerte perdue.

### Parcourir l'historique d'une ruche page par page

Méthode classique : « sauter les 8 980 premières inspections, puis en donner 20 ». Notre méthode : « donner les 20 inspections **qui suivent la dernière vue** » (un curseur). Mesuré sur 10 000 inspections par ruche et 50 000 au total :

| | Sauter les pages précédentes | **Curseur** |
|---|---:|---:|
| Entrées lues pour la page 450 d'une ruche | 9 000 | **20** |
| Entrées lues pour la page 2 000 du fil global | 40 000 (11 ms) | **20** (0 ms) |
| Une inspection arrive pendant la lecture | **doublon** affiché | aucun doublon, rien de sauté |

→ Avec le curseur, la dernière page coûte autant que la première.

---

## 4. Sécurité et qualité des données

| Ce que nous avons fait | Résultat |
|---|---|
| **Injection** : nous avons reproduit l'attaque qui permet de se connecter sans mot de passe | **Avant la correction : connecté sans mot de passe (200).** Après : refusé (400) |
| **Schéma dans MongoDB** : types obligatoires, humidité de 0 à 100 %, poids positif… | Les 115 210 mesures existantes étaient conformes ; **9 documents invalides refusés** (humidité à 150 %, poids négatif, date écrite en texte…), y compris une modification |
| **Sauvegarde puis restauration** dans une base de test | **115 633 documents avant, 115 633 après** (archive de 1,3 Mo) ; les index et les règles de validation sont aussi restaurés |
| **Traçabilité** : chaque inspection garde son auteur, son origine, sa date de création et de modification | « Qui a fait quoi, quand, d'où » est enregistré dans chaque document |
| **Journal des refus** : chaque saisie refusée est notée, avec son motif | **Sans** le contenu ni l'adresse IP (minimisation), effacé automatiquement après 90 jours ; un indicateur calcule le taux de rejet |

### Des données possibles, logiques et sans doublon

Même fictives, nos données doivent rester **vraisemblables**. Une valeur peut être bien écrite et pourtant impossible : -2 °C dans une ruche au Sénégal en décembre, c'est un nombre valide, mais cela n'arrive jamais.

| Ce qu'on envoie | Ce que répond l'API |
|---|---|
| -2 °C à Kolda (Sénégal) en décembre | **refusé** : « minimum plausible 9 °C ». Chaque site a son minimum, **mois par mois** (10 °C est possible à Kolda en janvier, pas en juillet) |
| 35 °C puis 22 °C un quart d'heure plus tard | **refusé** : saut impossible, capteur défaillant |
| Un varroa à 8 sur 10 avec une ruche déclarée « en bon état » | **refusé** : contradictoire |
| Une inspection datée de 2030 | **refusée** |
| La même mesure envoyée deux fois | enregistrée **une seule fois** |
| Une autre valeur pour la même ruche au même instant | **refusée** : doublon |
| La même inspection recopiée sous un autre identifiant | **refusée** : doublon |

- **Trois niveaux** : l'API explique le refus (« impossible à Kolda en décembre »). MongoDB refuse lui-même les doublons et les valeurs absurdes, même pour un script qui passerait à côté de l'API. Enfin, un audit relit **toute la base** à chaque démarrage.
- **Résultat de l'audit** : sur 115 210 mesures et 411 ruches, **0 doublon, 0 valeur impossible**. Il signale 2 données du jeu de départ datées du lendemain.
- **Choix assumé** : une ruche « hors service » peut encore être inspectée, car c'est une ruche **en maintenance**. La refuser aurait produit de fausses alertes.

---

## 5. Nos 3 décisions de gouvernance (jours 1 et 2)

1. **La donnée est vérifiée deux fois** : par l'API (message clair pour l'utilisateur) et par MongoDB (dernier rempart, même contre un script ou un import).
2. **Minimisation** : l'auteur est un identifiant pseudonyme (`u-1042`, jamais un nom ni un e-mail) ; le journal des refus ne recopie ni le contenu ni l'IP.
3. **La sauvegarde est testée, pas seulement faite** : une restauration réelle, avec un comptage avant et après.

## Limites assumées

- Notre MongoDB tourne sur **un seul serveur** : en cas de panne, on perd tout ce qui a été écrit depuis la dernière sauvegarde. En production, il faudrait 3 serveurs répliqués, avec une confirmation d'écriture par la majorité (`w: "majority"`).
- Pas encore de connexion des utilisateurs : l'auteur d'une saisie est déclaré par l'application. Les sessions arrivent au jour 3.

---

## Pour lancer la démonstration

```powershell
# Docker Desktop lancé, à la racine du projet : UNE seule commande
docker compose up -d --build
```

Puis ouvrir **http://127.0.0.1:3000/docs**. C'est tout : la base est préparée automatiquement (jeu volumineux, index, schémas) et l'API démarre ensuite.
Vérifier si besoin avec `docker compose ps -a` : `api` doit être `healthy` et `mongo-init` doit être `Exited (0)`, ce qui est normal (il prépare la base puis s'arrête).

**À montrer à l'oral (schéma du cahier des charges) :** le client ne parle **qu'à l'API**. C'est l'API qui valide et qui choisit la base : MongoDB pour les inspections et les mesures, Redis au jour 3. PostgreSQL reste hors du TP.

**Scénario de démonstration (1 minute)**, dans Swagger, route `POST /inspections` → **Try it out**. Dans la liste **Examples** :

1. `valide` → **Execute** → **201** : montrer `auteur`, `cree_le`, `version`.
2. `valide` → **Execute** une 2ᵉ fois → **200**, `"replayed": true` : pas de doublon.
3. `conflit` → **409**.
4. `injection` → **400**.
5. *(si le temps le permet)* route `PUT /inspections/{id}`, `id` = `5e4d8c64-cfcc-4c69-b4eb-3af50ae36dcb` :
   `telephone_A` → **200**, version 2, critique · puis `telephone_B` → **200**, `"fusion": true`, version 3, 5 observations.
6. **Cohérence**, route `POST /mesures` : `valide` → **201** · `moins_2_degres_kolda` → **422** « -2 °C est impossible… minimum plausible 9 °C » · `doublon` → **409**.

En secours, si la démonstration ne marche pas, montrer les captures d'écran de ces réponses.
Pour rejouer la démonstration depuis le début : `docker compose up -d` (l'inspection de démonstration est remise à zéro).

## Répartition de la parole (proposition)

| Partie | Qui |
|---|---|
| Phrase d'ouverture + qui stocke quoi | Architecte données (Membre 1) |
| Index et ordre des étapes : les chiffres | Architecte données (Membre 1) |
| API + démonstration Swagger + injection | Responsable API (Membre 2) |
| Hors connexion : deux téléphones, conflit, fusion ; pagination | Responsable Perfs & Sync (Membre 3) |
| Schéma, sauvegarde, traçabilité, 3 décisions | Responsable Gouvernance (Membre 4) |
| Redis (jour 3) | à compléter demain |

## Où trouver les preuves détaillées

| Sujet | Fichier |
|---|---|
| Choix de stockage, modèle | `docs/choix_architecture.md`, `docs/modele_documents.md` |
| Index | `docs/rapport_index.md` |
| Agrégations, ordre des étapes | `docs/preuve/j2-01_j2-02_pipelines.md` |
| Schéma | `docs/preuve/j2-03_validation_schemas.md` |
| Injection, API | `docs/preuve/j2-04_j2-05_injection_api.md` |
| Hors connexion, conflits | `docs/regle_conflits.md`, `docs/preuve/j2-06_hors_connexion.md` |
| Pagination par curseur | `docs/preuve/j2-07_pagination_curseur.md` |
| Sauvegarde | `docs/preuve/j2-08_sauvegarde.md` |
| Traçabilité, dictionnaire | `docs/preuve/j2-09_qualite_tracabilite.md`, `docs/dictionnaire.md` |
| Cohérence des données, doublons | `docs/controle_coherence.md` |

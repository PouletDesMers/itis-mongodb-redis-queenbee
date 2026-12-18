# SÉCURITÉ APPLICATIVE DE L'API (J3-04, J3-05, J3-06)

**Cas d'usage :** UC-T01 (authentification, blocage après 5 tentatives)
**Fichiers :** `api/src/auth.js`, `api/src/rateLimit.js`, `api/test/auth.test.js`,
`api/demo/creer_utilisateurs.js`

## Répartition MongoDB / Redis

MongoDB garde ce qui doit durer (les comptes), Redis garde ce qui est rapide et temporaire
(sessions, compteurs) : lecture en mémoire à chaque requête, expiration native (TTL),
compteurs atomiques (`INCR`).

| Clé Redis | Type | Durée de vie | Rôle |
|---|---|---|---|
| `session:<jti>` | chaîne (JSON login + rôle) | 900 s | Session ouverte (J3-04) |
| `echecs:login:<login>` | compteur | 900 s | Échecs d'un compte (J3-05) |
| `echecs:ip:<ip>` | compteur | 900 s | Échecs d'une adresse IP (J3-05) |
| `debit:<ip>:<minute>` | compteur | 60 s | Requêtes d'une IP dans la minute (J3-06) |

Comptes : collection `users` (`login` unique, `mot_de_passe` = `sel:hachage` scrypt, `role`).
Aucun mot de passe en clair ni dans la base ni dans le dépôt : le script de démo lit
`DEMO_PASSWORD`, les tests tirent un mot de passe aléatoire.

## J3-04 : sessions et révocation

- `POST /auth/login` : identifiants corrects → jeton = UUID aléatoire, qui est le **jti**.
- Redis : `SET session:<jti> … EX 900`. La clé **est** la durée de vie du jeton :
  elle expire au même moment, jamais après.
- `GET /auth/me` avec `Authorization: Bearer <jeton>` → 200, ou 401 si expirée ou révoquée.
- `POST /auth/logout` → `DEL session:<jti>` : révocation immédiate (204), puis 401.
- Un jeton mal formé est refusé avant d'interroger Redis (`isValidUuid`).

## J3-05 : blocage après cinq échecs

- Échec : script Lua (`INCR`, puis `EXPIRE` si le compteur vient d'être créé) sur chaque compteur.
- À 5 échecs pour un login (ou 20 pour une IP) : **429** sans vérifier le mot de passe.
- Succès : remise à zéro du compteur du login.

**Note de conception**

1. **Atomicité.** `INCR` puis `EXPIRE` en deux appels séparés : si l'API s'arrête entre les
   deux, le compteur n'expire jamais et le compte reste bloqué pour toujours. Le script Lua
   est exécuté par Redis d'un seul bloc : rien ne peut s'intercaler, et l'expiration n'est
   posée qu'à la création du compteur (un nouvel échec ne relance pas les 15 minutes).
   `MULTI`/`EXEC` aurait aussi été atomique, mais l'utilisateur ACL de l'API (J3-07,
   moindre privilège) n'autorise que `EVAL` : le Lua respecte cette contrainte.
2. **Blocage abusif.** N'importe qui peut bloquer un compte en tapant 5 faux mots de passe.
   Parades : blocage temporaire (15 min) ; seuil IP plus haut (20) pour ne pas bloquer
   un réseau partagé ; même message 401 pour login inconnu et mot de passe faux
   (pas de découverte des logins).
3. **Remise à zéro du login seulement.** Effacer aussi le compteur IP permettrait à un
   attaquant possédant un vrai compte de remettre son compteur à zéro entre deux attaques.
4. **Pendant le blocage, réponse 429 même avec le bon mot de passe** : sinon l'attaquant
   saurait quand il a trouvé.
5. **Sans Redis, `/auth` répond 503** (*fail-closed*) : on refuse plutôt que d'ouvrir sans protection.

## J3-06 : limitation de débit

- Middleware placé avant `express.json` et toutes les routes : une requête en trop est
  rejetée au plus tôt, et `/auth/login` reçoit une deuxième barrière contre la force brute.
- Fenêtre fixe : compteur Lua sur `debit:<ip>:<numéro de minute>`, au-delà de 60 → **429**
  avec `Retry-After`. En-têtes `X-RateLimit-Limit` et `X-RateLimit-Remaining`.
- Si Redis est en panne : on laisse passer (*fail-open*). Une API sans limite vaut mieux
  qu'une API en panne (même choix que le mode `BYPASS` du cache J3-02).

**Fenêtre glissante.** La fenêtre fixe laisse passer 60 requêtes à 12:00:59 puis 60 à
12:01:00, soit 120 en 2 secondes. Une fenêtre glissante compte les 60 dernières secondes
exactes : ensemble trié `ZADD` (horodatage de chaque requête),
`ZREMRANGEBYSCORE` (retirer ce qui a plus d'une minute), `ZCARD` (compter).
Plus précis, mais une entrée par requête au lieu d'un seul compteur.

## Preuves

### Tests automatiques (`cd api; npm test`) : 27 réussis, 0 échec

```
▶ Securite API : sessions, blocage, debit (J3-04/05/06)
  ✔ J3-04 : ouvre une session, la cle expire au plus tard avec le jeton
  ✔ J3-04 : revoque la session par jti, le jeton ne marche plus
  ✔ J3-04 : la session expire avec son TTL
  ✔ J3-05 : six tentatives -> 5 x 401 puis 429 meme avec le bon mot de passe
  ✔ J3-05 : un succes remet a zero le compteur du login, pas celui de l'IP
  ✔ J3-05 : refuse un objet a la place du mot de passe (400, injection J2-04)
  ✔ J3-06 : 429 au-dela de la limite, avec Retry-After
```

### Test des six tentatives sur l'API réelle (J3-05)

```
tentative 1 : 401
tentative 2 : 401
tentative 3 : 401
tentative 4 : 401
tentative 5 : 401
tentative 6 : 429   <- avec le bon mot de passe
```

### Boucle de 70 requêtes sur `/health` (J3-06)

```
Name Count
---- -----
200     60
429     10
1er 429 a la requete : 61
```

### Mode sécurisé (ACL J3-07, `docker compose up -d --build`)

L'utilisateur Redis de l'API n'a pas le droit à `MULTI`, mais a droit à `EVAL` :

```
> docker exec queenbee-redis sh /redis/cli.sh api MULTI
NOPERM User queenbee-api has no permissions to run the 'multi' command
> docker exec queenbee-redis sh /redis/cli.sh api EVAL "return redis.call('INCR', KEYS[1])" 1 debit:preuve
1
```

Sur l'API sécurisée (conteneur `queenbee-api`) : six tentatives → 401 ×5 puis 429 ;
boucle de 70 requêtes → 60 × 200 puis 10 × 429 (1er 429 à la 61e requête).
Avec `MULTI`, le login aurait répondu 500 et la limitation aurait laissé tout passer.

## Reproduire

Depuis `api/`, MongoDB et Redis démarrés :

```powershell
$env:DEMO_PASSWORD="<mot de passe de démo>"; npm run demo:users   # comptes de démo
npm start                                                          # terminal 1
npm test                                                           # 27 tests
```

## Limites

- Jeton opaque : chaque requête authentifiée lit Redis (un JWT éviterait cette lecture,
  mais sa révocation demande une liste noire).
- Un login inconnu répond un peu plus vite (pas de `scrypt`) : différence de temps mesurable.
- Derrière un proxy, `req.ip` serait l'IP du proxy : il faudrait configurer `trust proxy`.
- Les routes métier (inspections, mesures) ne sont pas encore protégées par session : il faudrait
  un middleware qui lit `session:<jti>` (piste, pour ne pas casser les tests existants).
# API d'inspections QueenBee — image de production (sans les dépendances de test)
FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts : aucun script d'installation tiers n'est exécuté
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY openapi.yaml ./
COPY src ./src
COPY demo ./demo

# Dans le conteneur l'API écoute sur toutes les interfaces ; c'est docker compose
# qui limite l'accès à la machine locale (port publié sur 127.0.0.1 seulement).
ENV HOST=0.0.0.0 PORT=3000
EXPOSE 3000
USER node

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health >/dev/null || exit 1

CMD ["node", "src/server.js"]

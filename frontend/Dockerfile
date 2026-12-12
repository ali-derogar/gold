ARG DOCKER_MIRROR=docker.abrha.net
FROM ${DOCKER_MIRROR}/library/node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
ARG NPM_REGISTRY=https://mirror-npm.runflare.com
RUN npm ci --registry=${NPM_REGISTRY} --replace-registry-host=always
FROM deps AS build
COPY . .
ARG API_INTERNAL_URL=http://127.0.0.1:8000
ENV API_INTERNAL_URL=$API_INTERNAL_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build
FROM ${DOCKER_MIRROR}/library/node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]

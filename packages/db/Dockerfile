# Aplica las migraciones como app_owner y termina (servicio "migrate" de docker-compose).
FROM node:24-alpine AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile --filter "@sisrep/db..."
COPY packages/db packages/db
RUN pnpm --filter "@sisrep/db..." build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/packages/db
CMD ["node", "dist/cli/migrate.js"]

# syntax=docker/dockerfile:1
# Aplica las migraciones como app_owner y termina (servicio "migrate" de docker-compose).
# Mismo esquema de capas que apps/api/Dockerfile: dependencias de producción en su propia etapa,
# dist/ y las migraciones al final, sin --chown.
FROM node:24-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/db/package.json packages/db/

FROM base AS prod-deps
RUN --mount=type=cache,id=sisrep-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --prod --filter "@sisrep/db..."

FROM base AS build
RUN --mount=type=cache,id=sisrep-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "@sisrep/db..."
COPY packages/db packages/db
RUN pnpm --filter "@sisrep/db..." build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app /app
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/db/migrations packages/db/migrations
USER node
WORKDIR /app/packages/db
CMD ["node", "dist/cli/migrate.js"]

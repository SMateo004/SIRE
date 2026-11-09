# Imagen de desarrollo. La imagen de producción (sin dependencias de desarrollo) llega en la Fase 5.
FROM node:24-alpine AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile --filter "@sisrep/api..."
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter "@sisrep/api..." build

FROM node:24-alpine
ENV NODE_ENV=production
# Hilos de libuv: argon2id corre ahí (R-03). Fijo para que el límite de verificaciones de 0B.9 se
# calcule sobre un valor conocido.
ENV UV_THREADPOOL_SIZE=4
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/main.js"]

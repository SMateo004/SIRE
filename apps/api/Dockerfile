# syntax=docker/dockerfile:1
# Imagen de la API para desarrollo y demostración. La de producción llega en la Fase 5.
#
# Capas (docs/informes/post-demo.md §1): las dependencias de producción se instalan en su propia
# etapa, que solo se rehace si cambian el lockfile o un package.json. La imagen final copia esas
# dependencias y los dist/ compilados, sin --chown: los archivos quedan de root y legibles, y la API
# corre como node sin escribir en /app. Antes se copiaba /app entero (con las dependencias de
# desarrollo) con --chown, y en una PC lenta esa capa tardaba 33 minutos.
#
# El almacén de pnpm vive en una caché de BuildKit compartida por las etapas y por las dos imágenes
# (id sisrep-pnpm-store): cada paquete se descarga una vez, y cambiar el lockfile solo baja lo nuevo.
# --no-cache no la borra; `docker builder prune` sí.
FROM node:24-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/

# Solo dependencias de producción: lo que la imagen final lleva.
FROM base AS prod-deps
RUN --mount=type=cache,id=sisrep-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --prod --filter "@sisrep/api..."

# Todas las dependencias, para compilar.
FROM base AS build
RUN --mount=type=cache,id=sisrep-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "@sisrep/api..."
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter "@sisrep/api..." build

FROM node:24-alpine
ENV NODE_ENV=production
# Hilos de libuv: argon2id corre ahí (R-03). Fijo para que el límite de verificaciones de 0B.9 se
# calcule sobre un valor conocido.
ENV UV_THREADPOOL_SIZE=4
WORKDIR /app
# Primero lo que cambia poco (dependencias), después lo que cambia en cada build (dist/).
COPY --from=prod-deps /app /app
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/apps/api/dist apps/api/dist
USER node
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/main.js"]

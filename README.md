# SIS REP

Sistema de gestión para una tienda de repuestos de autos con varias sucursales (Santa Cruz de la Sierra). El contexto está en `CLAUDE.md`, las fases en `PLAN.md` y las decisiones en `docs/adr/`.

## Requisitos

- Node.js 24 (`.nvmrc`)
- pnpm 12, a través de Corepack: `corepack enable` (una sola vez)
- Docker Desktop

## Levantar todo

```bash
docker compose up -d --build
```

- Web: http://localhost:8080 (Caddy sirve la SPA y hace de proxy a la API)
- API: http://localhost:3000. Rutas de negocio bajo `/api/v1`; fuera del prefijo, `/health/live`, `/health/ready` (verifica la base) y `/api/docs` (OpenAPI 3.1, solo fuera de producción)
- PostgreSQL: `127.0.0.1:5432`. Si el puerto está ocupado: `DB_PORT=5434 docker compose up -d`. El servicio `migrate` aplica las migraciones antes de que arranque la API.

La API valida su configuración al arrancar (`apps/api/src/infra/config`) y no levanta si falta una variable obligatoria, como `DATABASE_URL`. Todos los errores salen con este formato, sin trazas ni detalles internos:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Datos inválidos", "requestId": "…", "issues": [] } }
```

Cada respuesta lleva `X-Request-Id`, el mismo que aparece en los logs (JSON, con credenciales redactadas).

Los valores por defecto de `docker-compose.yml` son solo para desarrollo; para cambiarlos, copia `.env.example` a `.env`.

## Desarrollo

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test        # unitarios
pnpm test:int    # integración con PostgreSQL real (requiere Docker)
```

El hook `pre-push` revisa secretos con gitleaks: `pnpm setup:gitleaks` instala una vez el binario, y así no depende de Docker.

Ese hook también rechaza el push directo a `main`. Es un freno local contra errores, no una protección: `--no-verify` lo salta, una copia sin el hook no lo tiene y no afecta lo que se fusiona desde GitHub.

El CI (`.github/workflows/ci.yml`) corre lo mismo en cada PR, más gitleaks, `pnpm audit` y osv-scanner. Las vulnerabilidades aceptadas temporalmente están en `osv-scanner.toml`, con motivo y fecha de vencimiento.

Con recarga automática, fuera de Docker (la base del compose tiene que estar arriba; `DATABASE_URL` va en `.env`):

```bash
pnpm build:packages
pnpm --filter @sisrep/api dev
pnpm --filter @sisrep/web dev
```

## Datos iniciales

**Desarrollo:** `pnpm db:seed -- --yes-dev-seed` (requiere `DATABASE_URL` en `.env`, conectado como `app_rw`, y `NODE_ENV=development`).
- Carga "Repuestos Demo" con el almacén central y 3 sucursales, los roles Admin, Vendedor y Almacenista, y un usuario por rol: `admin`, `vendedor1` y `almacen1`.
- La contraseña sale de `SEED_DEV_PASSWORD`; si no está, se genera una y se muestra una sola vez.
- Es idempotente.
- Se niega a correr si `NODE_ENV` no es `development` o `test`, si falta la confirmación explícita (`--yes-dev-seed` o `ALLOW_DEV_SEED=true`) o si la base tiene otra organización.

**Producción (primera vez):** crea el primer administrador.

```bash
pnpm create-admin -- --org "Nombre de la tienda" --username dueno --full-name "Nombre Apellido"
```

- Muestra una contraseña temporal una sola vez y obliga a cambiarla en el primer ingreso.
- Se niega a correr si ya hay un admin activo.
- Dentro de Docker: `docker compose run --rm api node dist/cli/create-admin.js --org …`

## Estructura

```
apps/api         NestJS + Fastify, un módulo por carpeta (ADR-001)
apps/web         React + Vite
packages/shared  Código compartido entre API y web
packages/db      Esquema y migraciones (Drizzle)
infra/           Scripts de PostgreSQL y, más adelante, despliegue y backups
docs/            Auditoría, inventario, alcance, arranque y ADR
```

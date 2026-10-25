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
- API: http://localhost:3000/health/live
- PostgreSQL: `127.0.0.1:5432`. Si el puerto está ocupado: `DB_PORT=5434 docker compose up -d`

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

El CI (`.github/workflows/ci.yml`) corre lo mismo en cada PR, más gitleaks, `pnpm audit` y osv-scanner. Las vulnerabilidades aceptadas temporalmente están en `osv-scanner.toml`, con motivo y fecha de vencimiento.

Web con recarga en caliente (la API tiene que estar corriendo en el puerto 3000):

```bash
pnpm --filter @sisrep/web dev
```

## Estructura

```
apps/api         NestJS + Fastify, un módulo por carpeta (ADR-001)
apps/web         React + Vite
packages/shared  Código compartido entre API y web
packages/db      Esquema y migraciones (Drizzle)
infra/           Scripts de PostgreSQL y, más adelante, despliegue y backups
docs/            Auditoría, inventario, alcance, arranque y ADR
```

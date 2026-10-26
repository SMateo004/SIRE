# ADR-002: Stack y herramientas

- **Estado**: Aceptado (2026-10-25), aprobado por el responsable técnico. `ESTADO.md` lo registraba como propuesta.
- **Relacionado**: `CLAUDE.md` §5; ADR-001, ADR-004, ADR-010

## Contexto

`CLAUDE.md` §5 propone TypeScript, NestJS o Fastify, PostgreSQL, Prisma o Drizzle y React. El sistema necesita SQL explícito en varios puntos críticos:

- `SELECT … FOR UPDATE` ordenado para el stock (ADR-003),
- triggers y `REVOKE` para las tablas inmutables (ADR-007),
- `CHECK`, índices `pg_trgm`/GIN y una función `immutable_unaccent` para la búsqueda,
- RLS en v1.1.

Además, el dinero no puede pasar por `float` (ADR-004).

## Decisión

| Capa | Elección | Motivo principal |
|---|---|---|
| Runtime | **Node.js 24 LTS** | Versión LTS vigente [probable]; se fija en `.nvmrc` y en `engines` |
| Paquetes | **pnpm** (workspaces) | Monorepo y lockfile estricto |
| API | **NestJS + `@nestjs/platform-fastify`** | Guards e interceptors globales para el RBAC que deniega por defecto (ADR-006); módulos con DI que siguen ADR-001; Fastify por rendimiento |
| Validación | **zod** en `packages/shared`, usado por la API (pipe global) y por la web (formularios) | Un solo esquema por contrato |
| OpenAPI | Generado desde los esquemas zod | El contrato no se escribe dos veces; la librería exacta se elige en 0A.4 con un criterio: tiene que generar las variantes de respuesta según el permiso |
| BD | **PostgreSQL 17** (imagen oficial) con `pg_trgm`, `unaccent` y `pgcrypto` | Estable y con todas las extensiones necesarias; pasar a 18 se evalúa en v1.1 |
| ORM y migraciones | **Drizzle ORM + drizzle-kit**, driver `pg` | SQL explícito y tipado; `numeric` llega como `string` (no se pierde precisión); las migraciones son SQL revisable y se editan a mano para triggers, `REVOKE` y funciones |
| Decimales | `decimal.js` | ADR-004 |
| Logs | pino (incluido con Fastify), con redacción | SEC-10 |
| Web | **React + Vite**, TanStack Router, TanStack Query, primitivas Radix | SPA rápida para navegador de PC; sin PWA en el MVP (revisión 2026-10-25). El estilo y los tokens se deciden en ADR-010 |
| Tests | Vitest (unit e integración), **Testcontainers** con PostgreSQL real, Playwright (e2e + axe), fast-check (property-based), k6 (carga) | `CLAUDE.md` §8: tests de kardex, permisos y búsqueda contra una base real |
| Calidad | ESLint (flat config) + `eslint-plugin-boundaries`, Prettier, TypeScript `strict` | ADR-001 |
| Seguridad en CI | gitleaks, `pnpm audit` + osv-scanner, Trivy | SEC-14, SEC-15 |
| Local | Docker Compose | `docker compose up` levanta todo (PLAN F0) |

Las versiones exactas se fijan en el lockfile durante 0A.1, con la última versión estable de cada paquete que tenga al menos 2 semanas de publicada.

## Alternativas descartadas

- **Prisma**: muy buena experiencia de desarrollo, pero los bloqueos ordenados, los triggers, la RLS y las consultas `pg_trgm` terminarían casi todos en `$queryRaw`, sin tipos. Drizzle cubre esos casos de forma más directa.
- **Fastify solo, sin NestJS**: más liviano, pero habría que construir a mano el guard global que deniega por defecto, la inyección de dependencias y la estructura de módulos.
- **Next.js**: no hace falta SSR (la app es interna, detrás de login), y agregaría un servidor más que asegurar.
- **Redis**: fuera del MVP (`CLAUDE.md` §5). El rate limiting en memoria alcanza mientras haya una sola instancia.

## Consecuencias

- Hay que mantener a mano las piezas SQL avanzadas en las migraciones. Se aceptan y se revisan en cada PR.
- NestJS suma algo de boilerplate; a cambio, el RBAC se aplica en un solo lugar.
- Si algún día se pasa a varias instancias de la API, el rate limiting y la invalidación de permisos necesitarán un almacén compartido (Redis), y hará falta un ADR nuevo.

## Verificación

- 0A.1: `docker compose up` en una máquina limpia.
- 0A.3: una migración con trigger y `REVOKE` se aplica y se prueba con Testcontainers.
- 0A.4: un `numeric` leído con Drizzle llega como `string` y no como `number` (test).

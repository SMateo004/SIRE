# Arranque: ADRs y plan de la Fase 0

> **Revisión 2026-10-25.** Cambios aplicados en `CLAUDE.md`, `PLAN.md`, `FLUJOS.md` y `ESTADO.md`, que mandan sobre este documento:
> - El MVP es web para navegador de PC. PWA, Capacitor, escáner por cámara y layouts móviles quedan fuera del MVP; lo que este documento diga sobre eso pasa a "después del MVP".
> - Resueltos: A-01 (precedencia), A-02/B-06 (una sola máquina de transferencia), A-05 (ubicación en el kardex), A-08 (`compra.recepcionar` / `compra.registrar_costo`) y C-01 (stock inicial con costo unitario).
> - E-01/E-02: margen adoptado como [SUPUESTO]; falta confirmarlo con el dueño.
>
> En el plan de 0B.5 ya no van el manifest PWA ni el service worker.
>
> El resto del documento no se reescribió.

Fecha: 2026-10-25. **No se escribe código hasta que confirmes este documento.**

## 1. Antes de empezar: la Fase 0 no son 3 días

`PLAN.md` asigna los días 1 a 3. Con el nivel de seguridad que se exige, la Fase 0 recortada son **11 a 18 días-persona** (`docs/alcance-realista.md`, G1) [probable]. Hay dos opciones:

- **(a)** Mantener la Fase 0 completa (recomendado: la seguridad de fundación no se agrega después de forma barata).
- **(b)** Dividirla: 0A, que habilita el desarrollo (días 1–4), y 0B, el endurecimiento (en paralelo con la Fase 1).

Propongo **(b)**: se gana tiempo calendario sin bajar la vara, y cada parte tiene su propio criterio de salida.

La Fase 0 es la **única** que puede avanzar sin respuestas del dueño. Las excepciones son E-24 (mostrador compartido), que afecta solo al paso 0B.3, y E-25 (offline), mitigada con IDEM-02.

## 2. Orden de los ADR

Formato: una página por ADR en `docs/adr/NNN-titulo.md` (contexto → decisión → alternativas descartadas → consecuencias → cómo se verifica).

| # | ADR | Cuándo | Por qué en este orden | Decide |
|---|---|---|---|---|
| 001 | **Monolito modular y límites entre módulos** (estructura del monorepo, regla de lint de límites, `UnitOfWork` para transacciones que cruzan módulos) | Antes del paso 0A.1 | Todo lo demás se acomoda dentro de esta estructura | Equipo técnico |
| 002 | **Stack y herramientas**: Node 24 LTS, pnpm, NestJS con Fastify, **Drizzle** (frente a Prisma: SQL explícito para `FOR UPDATE`, triggers, `CHECK`, RLS futura y `pg_trgm`) [probable], zod compartido + OpenAPI generado, React + Vite, TanStack Router/Query, Radix, Vitest, Testcontainers, Playwright, k6, PostgreSQL 17 o 18 | Antes del paso 0A.1 | Fija con qué se construye; el dueño no tiene que decidirlo, pero `ESTADO.md` lo marca como propuesta | Equipo técnico |
| 003 | **Stock por kardex**: movimientos inmutables **con ubicación**, saldos derivados en la misma transacción, `StockService` único, bloqueos ordenados, EN_TRÁNSITO virtual y verificación nocturna | En la Fase 0 (se implementa en la Fase 2) | Corrige el hallazgo bloqueante A-05 antes de que exista cualquier tabla de stock | Equipo + E-06 / E-07 para los detalles |
| 004 | **Dinero y moneda**: `numeric`, BOB como base, USD con tipo de cambio guardado por documento, redondeo y prorrateo por el método del mayor resto, dinero como `string`/decimal en TypeScript | Antes del paso 0A.2 | Afecta los tipos de toda la API y de `packages/shared` | Equipo + E-01, E-02 para el margen |
| 005 | **Autenticación y sesiones**: argon2id (parámetros), JWT corto con `kid`, refresh opaco rotativo en familias, cookie en web / almacenamiento seguro en nativo, 2FA TOTP y recuperación, PIN y elevación de un solo uso, modo de mostrador compartido | Antes del paso 0B.1 | Es lo más caro de cambiar después y condiciona Capacitor | Equipo + E-23, E-24 |
| 006 | **Autorización**: RBAC que deniega por defecto (guard global + meta-test), alcance por sucursal, filtrado de campos en los serializadores, filtro de organización en el repositorio base, **RLS diferida a v1.1** (con su razón) | Antes del paso 0B.2 | Define cómo se escribe cada endpoint de aquí en adelante | Equipo |
| 007 | **Auditoría inmutable**: misma transacción, REVOKE + trigger, qué se guarda y qué nunca (secretos), hash encadenado en v2 | Antes del paso 0A.3 | La tabla se crea en la Fase 0 | Equipo |
| 008 | **Idempotencia e identificadores**: `Idempotency-Key` obligatoria en las mutaciones críticas, UUIDv7, semántica 409/422 | Antes del paso 0B.4 | Deja la puerta abierta a offline sin construirlo | Equipo |
| 009 | **Estrategia PWA/offline**: PWA instalable en el MVP; el SW solo cachea el shell, nunca la API; offline queda condicionado a E-25; lista de cambios para Capacitor | En la Fase 0, provisional; definitivo con E-25 | Resuelve A-10 | **Dueño (E-25)** + equipo |
| 010 | **Sistema de diseño y presupuesto de rendimiento**: tokens (CSS variables), temas claro/oscuro, primitivas accesibles, presupuesto de animación (≤ 200 ms en mostrador, reduced-motion, modo "mostrador rápido"), presupuestos de JS, LCP e INP, nivel AA | Antes del paso 0B.5 (shell web) | El shell de la Fase 0 ya usa los tokens | Equipo (y el gusto del dueño, más adelante) |
| 011 | **Atributos configurables en JSONB** con catálogo validado (frente a EAV) | Antes de la Fase 1 | Lo exige `CLAUDE.md` §5 | Equipo |
| 012 | **Búsqueda en PostgreSQL**: normalización, `pg_trgm` + `unaccent` + FTS, ranking y **umbral para migrar** a Meilisearch o Typesense (p95 > 300 ms sostenido con índices correctos) | Antes de la Fase 1 | — | Equipo |
| 013 | **Despliegue, entornos y backups**: VPS + Compose + Caddy, región elegida midiendo la latencia, pg_dump + WAL, cifrado con `age`, copia fuera del servidor, restauración semanal automática | Fase 0 (dev) / antes de la Fase 5 (prod) | — | Equipo + presupuesto (E-38) |

`PLAN.md` pide los ADR 001 a 003 en la Fase 0. Esta lista cambia la numeración: el ADR de atributos JSONB pasa del 002 al 011, porque recién se usa en la Fase 1. Si prefieres conservar la numeración de PLAN, la reordeno.

## 3. Plan detallado de la Fase 0

### Fase 0A: habilitar el desarrollo

| Paso | Entrega | Criterio de aceptación | Tests |
|---|---|---|---|
| 0A.0 | `git init` en `E:\SIS REP`; copiar `CLAUDE.md`, `PLAN.md`, `FLUJOS.md` y `ESTADO.md` a la raíz; crear `docs/adr/` con 001, 002, 004 y 007 | El repo tiene la estructura de ADR-001 | — |
| 0A.1 | Monorepo pnpm: `apps/api`, `apps/web`, `packages/shared`, `packages/db`, `infra/`. TS estricto, ESLint (con regla de límites entre módulos), Prettier, `.editorconfig`, `.env.example`, `docker-compose.yml` (PostgreSQL con `pg_trgm` y `unaccent`, API, web) | **`docker compose up` en una máquina limpia levanta todo** [PLAN F0]; `pnpm lint` y `pnpm typecheck` en verde | arranque en CI |
| 0A.2 | CI (GitHub Actions, si el repo va a GitHub): lint → typecheck → unit → integración (servicio PostgreSQL) → build; `gitleaks`; `pnpm audit` / `osv-scanner` | Un PR con un secreto de prueba falla; un PR limpio pasa | CI |
| 0A.3 | Migraciones 0001 a 0007: extensiones, `immutable_unaccent`, roles `app_owner` y `app_rw`, organización, sucursal, configuración, usuario, MFA, PIN, refresh token, intentos, permisos, roles, `usuario_rol_sucursal`, auditoría (con trigger), `idempotency_key`, notificación | `pnpm db:reset` crea todo desde cero; UPDATE o DELETE en `auditoria` con `app_rw` → error | integración |
| 0A.4 | `apps/api` base: NestJS + Fastify, configuración validada con zod al arrancar (falla si falta una variable), pino con redacción, `request_id`, manejo de errores sin filtrar datos internos, `/health/live` y `/health/ready`, OpenAPI en `/api/docs` (solo en dev) | Con una variable faltante la API no arranca; un error 500 no muestra la traza | integración |
| 0A.5 | Seed SEED-01 (organización, 3 sucursales, roles por defecto **marcados como provisionales** hasta E-28, un usuario por rol) + comando `create-admin` | `pnpm db:seed` es idempotente | integración |

**Salida de 0A**: cualquiera clona el repo, ejecuta `docker compose up` y tiene la API sana con la base migrada y sembrada.

### Fase 0B: seguridad de fundación y shell

| Paso | Entrega | Criterio de aceptación | Tests |
|---|---|---|---|
| 0B.1 | AUTH-01..06, 08, 09, 11 (ADR-005): login argon2id, bloqueo progresivo, JWT con `kid`, refresh rotativo con detección de reutilización, cookie, sesiones, cierre por inactividad, sucursal activa, `/me`, cambio y reseteo de contraseña | Reutilizar un refresh viejo revoca la familia; ningún token en `localStorage`; un permiso quitado se aplica en el siguiente request | integración + unit con tokens manipulados |
| 0B.2 | RBAC-01..05 (ADR-006): catálogo de permisos en `shared`, guard global que deniega por defecto, alcance por sucursal, serializadores por permiso, USR-01..03 | **Meta-test**: toda ruta declara permiso o `@Public`. **Fuga de costo**: endpoint de prueba con campos de costo → un vendedor no los recibe. IDOR: un recurso de otra sucursal devuelve 404. No se puede desactivar al último admin | integración + meta-test |
| 0B.3 | AUTH-07 (2FA TOTP + recuperación) y la base de AUTH-10 (PIN con hash + rate limit; la elevación completa llega en la Fase 4). Variante de mostrador compartido **solo si E-24 está respondida** | Un admin sin 2FA no puede operar; cada código de recuperación sirve una vez; 5 PIN fallidos bloquean | integración |
| 0B.4 | IDEM-01/02 (ADR-008), AUD-02 (auditoría en la misma transacción), SEC-07 (rate limiting), SEC-08 (cabeceras y CSP), SEC-09 (validación zod + límites) | Misma clave → misma respuesta; clave con otro cuerpo → 422; las cabeceras están en todas las rutas; ruta inexistente o cuerpo inválido → 404/422, nunca 500 | integración |
| 0B.5 | `apps/web` shell (ADR-009, ADR-010): tokens, temas claro/oscuro, unos 8 componentes base (Button, Input, Dialog, Toast, Skeleton, EmptyState, ErrorState, Kbd), login, 2FA (verificación y enrolamiento), cambio de contraseña obligatorio, selector de sucursal, layout, refresco silencioso del token, manifest PWA + SW solo para el shell, `LocalStore` que se borra al cerrar sesión | E2E: login → 2FA → sucursal → logout sin datos en `CacheStorage` ni IndexedDB; axe sin violaciones serias; `size-limit` configurado | e2e Playwright + axe |
| 0B.6 | Documentos: ADR 003, 005, 006, 008, 009 y 010; `docs/seguridad/modelo-amenazas.md` v0 (STRIDE: activos, actores, fronteras, amenaza → control → test); `README` con el arranque | Cada amenaza alta tiene un control y un test enlazados | revisión |
| 0B.7 | Backup diario cifrado en dev/staging (script `infra/backup.sh` + `restore.sh`) y primera restauración manual probada | Restaurar en un contenedor limpio y verificar los conteos | script |

**Salida de 0B** (reemplaza los criterios de PLAN F0, ver A-18):

1. `docker compose up` desde cero ✔.
2. El meta-test de permisos y el barrido de fuga de costo pasan sobre las rutas existentes. Se vuelven a correr en la Fase 1, cuando haya productos.
3. Tests de refresh reutilizado, último admin, IDOR e idempotencia en verde.
4. ADR 001 a 010 escritos; STRIDE v0.
5. CI en verde con auditoría de dependencias y `gitleaks`.
6. Backup cifrado restaurado al menos una vez.

### Qué no entra en la Fase 0 (y por qué)

- Tablas de catálogo y seed de 5.000 productos: van a la **Fase 1**, cuando exista el esquema (A-18).
- RLS: v1.1 (ADR-006).
- Elevación completa con PIN ligada a la venta: Fase 4 (necesita la venta).
- Producción, WAL y monitoreo: Fase 5.

## 4. Lo que necesito de ti para empezar

1. **Confirmar este plan**, en particular: la división 0A/0B, la numeración de los ADR y RLS diferida.
2. **Stack** (ADR-002): ¿aceptas NestJS + Drizzle + React/Vite, o prefieres Prisma o Next.js?
3. **Repositorio**: ¿va a GitHub (para usar GitHub Actions) o a otro lado?
4. **E-38**: quién programa, cuántas horas por semana y si hay una segunda persona. Con eso fijo el calendario de `docs/alcance-realista.md`.
5. **Semana 0 en paralelo**: llevar al dueño las preguntas de `docs/auditoria-flujos.md` §E. Las que más mueven la fecha son E-25, E-35, E-05, E-06 y E-24.

Además, `CLAUDE.md` §8 pide registrar las preguntas abiertas en `PLAN.md`. No modifiqué los documentos originales (están en `D:\...`). Cuando estén en el repo (paso 0A.0), propongo un PR que: agregue a `PLAN.md` §1 las preguntas E-xx nuevas, corrija A-01 (precedencia), A-04 (redacción de la regla de transferencias) y A-10 (PWA en el MVP), y añada `ubicacion_id` y `motivo` al modelo de `CLAUDE.md` §6 (A-05, A-06).

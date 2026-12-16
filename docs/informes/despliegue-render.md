# Informe: despliegue en Render y desarrollo sin Docker

Fecha: 2026-11-28. Rama `feat/render-sin-docker` (worktree `C:\w14`), desde `4e7e597`. Sin push, sin cuentas, sin desplegar, sin `--no-verify`.

**En esta PC no se usó Docker, Compose, Testcontainers ni WSL.** Lo que los necesita quedó escrito y figura en «Pendiente de CI». En local corrieron solo typecheck, lint, formato y unitarios.

## Resultado en una línea

- **`render.yaml`:** un servicio web (la API, desde `apps/api/Dockerfile`), una instancia, healthcheck en `/health/ready`, pre-despliegue con bootstrap de roles y migraciones (`--confirm-host`) y PostgreSQL 17 administrada. Sin secretos en el archivo.
- **Un solo origen:** la API sirve también la web compilada (`WEB_ROOT`), así que la cookie `__Secure-sisrep_rt` y el CSRF de `/auth` funcionan sin CORS ni proxy. En docker-compose no cambia nada.
- **`docs/despliegue.md`:** el orden del primer despliegue (migrar, primer ADMIN, llaves del 2FA fijas), las copias, la restauración y la vuelta atrás.
- **Desarrollo sin Docker:**
  - `pnpm db:bootstrap` prepara una PostgreSQL remota o local;
  - las suites de Testcontainers se omiten sin fallar, con un mensaje;
  - el README lo explica.
- **CI:** integración en serie en cuatro partes, el E2E de siempre, un E2E con la API sirviendo la web en producción, y un job que construye la imagen de Render. Todos con tope de tiempo. No se ejecutó.
- **Local:** typecheck, lint, formato, `check:lint-ignores`, `verify:dist` y unitarios en verde (web 399, API 446, db 5). gitleaks, sin hallazgos.

## Guía de lectura por riesgo

### 1. Riesgo alto: `TRUST_PROXY=hops:N` (PD-17) — afloja una regla de seguridad escrita

- **Qué cambió** (`infra/config/config.ts`, `app.ts`): además de `false` y las IP exactas, `TRUST_PROXY` acepta `hops:1` a `hops:3`. La API confía en los N proxies más cercanos sin mirar su IP. `true`, rangos, nombres y un número suelto siguen rechazados.
- **Por qué:** `ESTADO.md` decía «la IP exacta del proxy, nunca `true` ni rangos». Render no publica la IP de su balanceador, así que no hay IP exacta que poner. `ESTADO.md` anota ahora la excepción: solo donde todo el tráfico de la API pasa por ese proxy.
- **Qué revisar:**
  - que en Render todo el tráfico de un servicio web pase por el balanceador. Es lo que dice su documentación, pero no se probó;
  - el valor de N en el primer despliegue (`docs/despliegue.md`, «Después del primer despliegue»). Con N equivocado, todas las peticiones comparten una IP y el rate limit del login alcanza a todos.
- **Pruebas:** la configuración rechaza y acepta lo que debe; `trust-hops.test.ts` prueba con Fastify la cadena de `X-Forwarded-For`, incluido un valor inventado por el cliente.

### 2. Riesgo alto: la API sirve la web (PD-19)

- **Qué cambió:**
  - `infra/web/serve-web.ts` registra `@fastify/static` **10.1.11**, la versión que pide `@nestjs/platform-fastify` 12; la 8.x dejaba un peer sin cumplir.
  - Con `wildcard: false`, solo los archivos que existen al arrancar tienen ruta.
  - El resto de los GET devuelven `index.html`, salvo `/api` y `/health`, que siguen en el 404 en JSON de la API.
  - Caché: `assets/` un año (inmutable); `index.html` y el resto, `no-cache`.
  - Sin `index.html` en `WEB_ROOT`, la API no arranca.
- **Qué revisar:**
  - que una ruta futura de la API con GET no quede tapada: no puede, porque las rutas específicas ganan sobre `/*`;
  - que no haya cabeceras de seguridad (CSP, HSTS). Tampoco las había con Caddy: siguen pendientes de 0B.4 (SEC-08), ahora también para Render.
- **Pruebas:**
  - `serve-web.test.ts` (6): SPA, caché, `/api` y `/health` fuera, sin salir de la carpeta, solo GET y HEAD, sin `index.html`;
  - `app.test.ts`: con la aplicación Nest real;
  - el flujo completo en producción, pendiente de CI.

### 3. Riesgo alto: roles y migraciones en una base administrada (PD-18)

- **Qué cambió:**
  - `pnpm db:bootstrap` (`packages/db/src/bootstrap.ts`) crea o actualiza `app_owner` y `app_rw` con un usuario que solo puede crear roles y es dueño de la base. Hace lo mismo que `infra/postgres/init/10-roles.sh`.
  - Sin `MIGRATION_DATABASE_URL`, las migraciones entran con `DATABASE_ADMIN_URL` y pasan a `app_owner` (`options=-c role=app_owner`).
  - Sin `DATABASE_URL`, la API arma la de `app_rw` con `DATABASE_ADMIN_URL` y `APP_RW_PASSWORD`.
- **Riesgo aceptado:** en Render, el entorno de la API tiene la URL del administrador de la base, porque el pre-despliegue la necesita y comparte las variables del servicio. Quien lea el entorno del proceso tiene la base entera.
- **No confirmado:** que el usuario que crea Render pueda crear roles. Su documentación no lo dice. Si no puede, el pre-despliegue falla y no arranca nada.
- **Pruebas:** `bootstrap.int.test.ts` simula esa base (un usuario sin superusuario, con permiso para crear roles, dueño de su base): crear los roles, migrar como `app_owner`, que `app_rw` no pueda crear tablas, idempotencia y cambio de contraseña. **Pendiente de CI.**

### 4. Riesgo medio: la imagen de Render (`apps/api/Dockerfile`)

- **Qué cambió:** una etapa `web` compila la web. La imagen final lleva `apps/web/dist` y `packages/db/migrations`, además de lo que ya llevaba. No se fija `WEB_ROOT`, así Compose no cambia.
- **No construida aquí.** El job `api-image` del CI la construye y revisa que estén la web, las migraciones y el bootstrap, y que no corra como root.
- **Qué revisar:** que el builder de Render admita `RUN --mount=type=cache` (BuildKit). Si no, ese despliegue falla en la construcción. **Pendiente del primer despliegue.**

### 5. Riesgo medio: suites omitidas sin Docker (PD-21)

- **Qué cambió:** sin Docker, las configuraciones de integración (API y base) y de rendimiento no incluyen ningún archivo, salen con 0 y avisan.
  - Hay Docker con `SISREP_DOCKER=on`, en el CI (`CI=true`) o con `DOCKER_HOST`.
  - En Linux y Mac, también si existe su socket.
  - En Windows, solo con `SISREP_DOCKER=on`: la detección no abre la tubería, porque abrirla ya es conectarse a Docker.
- **Las mutaciones** de esas suites quedan «OMITIDA (sin Docker)», sin aplicar el cambio, en lugar de «sobrevive».
- **Qué revisar:** el riesgo es que una suite se omita sin querer en el CI. Ahí `CI=true` la incluye siempre.
- **Probado aquí, sin Docker:** `pnpm test:int` y `test:perf` omiten con el mensaje y salen con 0; DB-01 se juzga normal y C-M24 queda omitida. Test unitario: `docker-status.test.ts`.

### 6. Riesgo bajo

- `render.yaml`: planes, región y `postgresMajorVersion: '17'`, sin validar contra una cuenta.
- El CI repartido en partes (PD-20).
- README, `docs/despliegue.md`, `.env.example`.

## Commits

| Commit | Bloque |
|---|---|
| `dad816a` | `TRUST_PROXY=hops:N` y `DATABASE_URL` armada desde la URL del administrador (traído de `644ecc9`, de la rama de ayer) |
| `27d65f8` | La API sirve la web con `WEB_ROOT` |
| `c087e02` | Bootstrap de roles, migrar como `app_owner` y suites omitidas sin Docker |
| `c55e59f` | `render.yaml`, la imagen con la web y el E2E de un solo origen |
| `f92de0b` | Workflow del CI, solo |
| (siguiente) | `docs/despliegue.md`, README, `ESTADO.md`, supuestos PD-17 a PD-21 y este informe |

## Pendiente de CI

Escrito y sin ejecutar en esta PC:

| # | Qué | Job o lugar |
|---|---|---|
| 1 | Construir `apps/api/Dockerfile` con la web, las migraciones y el bootstrap, y que no corra como root | `api-image` |
| 2 | Todos los E2E con la API en `NODE_ENV=production` sirviendo la web en un solo origen, con llaves fijas | `e2e-single-origin` |
| 3 | `single-origin.spec.ts`: cookie `__Secure-sisrep_rt` (dominio, `Secure`, `HttpOnly`, `SameSite=Strict`, ruta `/api/v1/auth`), sesión que sobrevive a recargar, ruta de la web abierta directo, salida y vuelta con 2FA, 403 de otro origen en `/auth/refresh`, 404 en JSON de una ruta de la API inexistente, y `no-cache` en las páginas | `e2e-single-origin` |
| 4 | `bootstrap.int.test.ts` (base administrada simulada, migrar como `app_owner`, idempotencia) | `integration`, parte «base de datos» |
| 5 | La integración completa en serie, en cuatro partes | `integration` |
| 6 | Los E2E de siempre | `e2e` |
| 7 | El rendimiento del buscador | `search-performance` |
| 8 | Las mutaciones de integración: en esta PC quedan «OMITIDA (sin Docker)». **No corren en ningún job del CI** | A mano, con Docker, o en un job nocturno (propuesto en `docs/informes/preparacion-demo.md` §5) |
| 9 | Que Render acepte el Blueprint (planes, versión 17), que su builder admita `RUN --mount=type=cache`, que su usuario de base pueda crear roles, y el valor correcto de `hops:N` | Validador del Blueprint y primer despliegue (`docs/despliegue.md`) |

## Qué NO se verificó

- Ninguna corrida del CI: no hubo push.
- Render: ni el Blueprint, ni la construcción, ni el pre-despliegue, ni la IP del cliente detrás de su balanceador, ni el Shell para crear el primer ADMIN.
- El flujo completo de un solo origen en un navegador: el E2E está escrito y su archivo carga (`playwright test --list`), pero no corrió.

## Estado de la PC

- **Docker Desktop:** lo arranqué ayer (27/11) para correr un test de integración, antes de la regla de no usar Docker. Su motor nunca llegó a responder («no connected VM»), y hoy no lo toqué, ni para cerrarlo.
- **`C:\w13`**, rama `feat/despliegue-render`: trabajo de ayer con otra topología (Caddy público y la API como servicio privado). Tiene un commit (`644ecc9`, traído aquí como `dad816a`) y cambios sin commitear. No se borró. Lo que sirvió se trajo a esta rama; el resto quedó superado por este diseño.

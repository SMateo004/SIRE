# SIS REP

Sistema de gestión para una tienda de repuestos de autos con varias sucursales (Santa Cruz de la Sierra). El contexto está en `CLAUDE.md`, las fases en `PLAN.md` y las decisiones en `docs/adr/`.

## Requisitos

| Para | Necesitas |
|---|---|
| Ver el piloto funcionando (demostración) | Git y Docker Desktop (o Docker Engine con Compose v2). No hace falta Node. |
| Desarrollar y correr los tests | Además: Node.js 24 (`.nvmrc`) y pnpm 12 por Corepack (`corepack enable`, una sola vez) |

Una PC con 8 GB de RAM alcanza para la demostración. Los tests de integración levantan PostgreSQL en contenedores: con menos de 4 GB libres pueden tardar más que sus esperas (ver «Tests»).

## Arranque rápido con Docker (demostración)

Desde una carpeta vacía. Los datos son de demostración y los valores, de desarrollo: esto no es una instalación de producción.

**1. Clonar.**

```bash
git clone <url-del-repositorio> sisrep
cd sisrep
```

**2. Construir las imágenes y fijar las llaves.** Sin llaves en `.env`, la API de desarrollo genera llaves nuevas en cada arranque: si la API se reinicia (un corte de luz, un `docker compose restart`), el admin ya no puede entrar con su 2FA. Para la demostración, fíjalas una vez:

```bash
docker compose build
docker compose run --rm --no-deps api node dist/cli/gen-mfa-keys.js >> .env
docker compose run --rm --no-deps api node dist/cli/gen-jwt-key.js >> .env
```

- La primera vez el build tarda: en una PC lenta (8 GB, disco mecánico) unos 15 minutos, casi todo en instalar las dependencias. Después de cambiar solo código, unos 2 minutos. pnpm guarda los paquetes en una caché de BuildKit (`sisrep-pnpm-store`): `docker builder prune` la borra.
- En **PowerShell**, `>>` escribe el archivo en UTF-16 y Compose no lo lee. Usa `| Out-File -Append -Encoding ascii .env` en lugar de `>> .env`, o corre estos comandos en Git Bash.
- `.env` no se sube al repositorio (`.gitignore`). Las llaves son secretas: no las copies a otro lado.

**3. Levantar** la base, las migraciones, la API y la web:

```bash
docker compose up -d
```

- El servicio `migrate` aplica las migraciones antes de que arranque la API. No hay que correrlas a mano.
- Está lista cuando `docker compose ps` muestra `api` como `healthy` y `web` como `running`. La base tiene hasta 5 minutos para su primer arranque.
- **Si un puerto está ocupado** (por ejemplo, ya hay un PostgreSQL en el 5432): `DB_PORT=5434 docker compose up -d`. Lo mismo con `API_PORT` y `WEB_PORT`. También puedes escribir `DB_PORT=5434` en `.env`.
- **Si ya usas este compose para otra copia del proyecto**, las dos comparten nombre de proyecto y base. Para que esta copia tenga la suya: `docker compose -p sisrep-demo up -d` (y el mismo `-p` en todos los comandos de esta sección).

**4. Cargar los datos de demostración:**

```bash
docker compose exec api node dist/cli/seed-demo.js --yes-dev-seed
```

Carga la tienda «Repuestos Demo (piloto)», con:
- una sola sucursal, la «Casa central»;
- 40 repuestos con código interno, OEM y de proveedor, precio aprobado, stock y ubicación;
- equivalencias entre algunos: cuatro no tienen stock, pero sí un equivalente que lo tiene;
- margen mínimo global (20 %) y por categoría (pastillas de freno 25 %, amortiguadores 18 %);
- impuestos: IVA 13 % e IT 3 % (D-04).

Correrlo otra vez no duplica nada. Se niega si la base ya tiene otra organización, por ejemplo la del seed de desarrollo.

**5. Entrar** en http://localhost:8080 con uno de estos usuarios. El seed muestra **una sola vez** la contraseña temporal de los dos: anótala.

| Usuario | Rol | Al entrar la primera vez |
|---|---|---|
| `admin` | Admin: todo, incluida la configuración, los costos y los márgenes | Pide cambiar la contraseña temporal y enrolar el 2FA con una app de autenticación (Google Authenticator, Microsoft Authenticator u otra), y muestra los códigos de recuperación |
| `vendedor` | Vendedor de la Casa central: busca, vende y cotiza; no ve costos | Pide cambiar la contraseña temporal |

Para fijar la contraseña temporal en vez de que se genere, define `SEED_DEMO_PASSWORD` al correr el seed: `docker compose exec -e SEED_DEMO_PASSWORD=… api node dist/cli/seed-demo.js --yes-dev-seed`.

El recorrido para mostrarle al dueño está en `docs/demo-dueno.md`.

**6. Direcciones.**

| Qué | Dónde |
|---|---|
| Web | http://localhost:8080. Caddy sirve la SPA y hace de proxy a la API |
| API | http://localhost:3000. Rutas de negocio bajo `/api/v1`; fuera del prefijo, `/health/live`, `/health/ready` (verifica la base) y `/api/docs` (OpenAPI 3.1, solo fuera de producción) |
| PostgreSQL | `127.0.0.1:5432` (o el `DB_PORT` elegido), solo desde esta PC |

**7. Si algo se traba:**

- **El admin no puede entrar con su 2FA** («No se pudo verificar el código»): la API se reinició sin llaves en `.env` (paso 2). Fija las llaves, recrea la API con `docker compose up -d`, y después quita el 2FA y da una contraseña temporal al admin. Hacen falta los dos comandos: el 2FA solo se enrola en la sesión que cambia la contraseña temporal.

  ```bash
  docker compose exec api node dist/cli/reset-mfa.js --username admin --confirm-host
  docker compose exec api node dist/cli/reset-password.js --username admin --confirm-host
  ```

- **Contraseña olvidada:** este comando muestra una temporal, que se cambia al entrar.

  ```bash
  docker compose exec api node dist/cli/reset-password.js --username vendedor --confirm-host
  ```

  `--confirm-host` hace falta porque, dentro de Docker, el host de la base (`db`) cuenta como no local.

**8. Apagar:**

- `docker compose down` apaga y conserva los datos.
- `docker compose down -v` **borra la base**. Después hay que volver a cargar el seed.

### Con el seed de desarrollo y el importador

El seed de desarrollo trae el almacén central y 3 sucursales, sin productos: sirve para probar el importador desde cero. No se puede cargar en la misma base que el de demostración.

```bash
docker compose exec api node dist/cli/seed.js --yes-dev-seed
```

Sus usuarios son `admin`, `vendedor1` (Sucursal 1) y `almacen1` (Almacén central), con la contraseña que muestra el comando, y no traen margen mínimo ni impuestos: sin margen mínimo no se puede vender. Para cargar productos, sube `docs/demo/repuestos-demo.csv` en Importación.

## Variables de entorno

Los valores por defecto de `docker-compose.yml` son solo para desarrollo, y alcanzan para la demostración. Para cambiarlos, copia `.env.example` a `.env`: el archivo de ejemplo no trae secretos, solo nombres y marcadores `CAMBIAR`. `.env` nunca se sube al repositorio.

| Variable | Para qué |
|---|---|
| `DB_PORT`, `API_PORT`, `WEB_PORT` | Puertos publicados en `127.0.0.1` |
| `POSTGRES_SUPERUSER_PASSWORD`, `APP_OWNER_PASSWORD`, `APP_RW_PASSWORD` | Contraseñas de la base: superusuario, dueño del esquema (migraciones) y rol de la aplicación |
| `DATABASE_URL` | La API fuera de Docker, como `app_rw` |
| `MIGRATION_DATABASE_URL` | `pnpm db:migrate` fuera de Docker, como `app_owner` |
| `JWT_KEY_ID`, `JWT_PRIVATE_KEY` | Llave de las sesiones. Sin ella, en desarrollo se genera una en cada arranque: `pnpm --filter @sisrep/api gen:jwt-key` |
| `MFA_*` | Llaves del 2FA. Sin ellas, en desarrollo se generan en cada arranque: `pnpm --filter @sisrep/api gen:mfa-keys` |
| `AUTH_ALLOWED_ORIGINS` | Orígenes de la web que pueden llamar a `/api/v1/auth` (ver abajo) |
| `SEED_DEV_PASSWORD`, `SEED_DEMO_PASSWORD` | Contraseña de los usuarios de cada seed. Vacía: se genera una |

La API valida su configuración al arrancar (`apps/api/src/infra/config`) y no levanta si falta una variable obligatoria, como `DATABASE_URL`. Todos los errores salen con este formato, sin trazas ni detalles internos:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Datos inválidos", "requestId": "…", "issues": [] } }
```

Cada respuesta lleva `X-Request-Id`, el mismo que aparece en los logs (JSON, con credenciales redactadas).

## Desarrollo con Node

**1. Instalar y compilar**, desde la raíz del clon:

```bash
corepack enable
pnpm install
pnpm build
```

`pnpm install` también activa el hook `pre-push` (`core.hooksPath`).

**2. La base.** Levanta solo PostgreSQL del compose y copia el ejemplo de variables:

```bash
docker compose up -d db
cp .env.example .env
```

En `.env`, reemplaza los `CAMBIAR` de `DATABASE_URL` y `MIGRATION_DATABASE_URL` por las contraseñas de la base. Sin `.env` al levantar el compose, son `dev_only_rw` y `dev_only_owner`; si definiste `APP_RW_PASSWORD` y `APP_OWNER_PASSWORD`, usa esas. Si cambiaste `DB_PORT`, cambia también el puerto de las dos URL y la línea `DB_PORT` del ejemplo, que trae 5432: el compose la lee.

**Si ya tienes un `.env`** del arranque rápido, con las llaves del paso 2, no lo pises con `cp`: agrega al final las líneas que le falten del ejemplo (`DATABASE_URL`, `MIGRATION_DATABASE_URL`, `NODE_ENV`). Si pierdes las llaves del 2FA, el admin tiene que enrolarse de nuevo (ver «Si algo se traba»).

**3. Migraciones y datos:**

```bash
pnpm db:migrate
pnpm db:seed:demo -- --yes-dev-seed
```

`pnpm db:seed:demo` es el mismo seed de demostración del arranque rápido. Para el de desarrollo, `pnpm db:seed -- --yes-dev-seed` («Datos iniciales»).

**4. Con recarga automática**, en dos terminales:

```bash
pnpm --filter @sisrep/api dev
pnpm --filter @sisrep/web dev
```

La web queda en http://localhost:5173 y la API, en http://localhost:3000.

## Desarrollo sin Docker

Con una **PostgreSQL 17 remota de desarrollo** (por ejemplo, una base de prueba en Render u otro proveedor) o instalada en la PC. Hace falta:
- un usuario que pueda crear roles y sea dueño de la base: el que da el proveedor o, en una PC, el superusuario `postgres`;
- las extensiones `pg_trgm`, `unaccent` y `pgcrypto` (los proveedores administrados las traen; en una PC vienen con PostgreSQL o con `postgresql-contrib`).

**Nunca uses la base de producción para desarrollar:** el seed se niega si hay otra organización, pero las migraciones y el bootstrap no.

**1. Variables.** En `.env`, con la URL que da el proveedor (con `?sslmode=require` si es remota):

```bash
NODE_ENV=development
DATABASE_ADMIN_URL=postgres://USUARIO:CLAVE@HOST:5432/BASE?sslmode=require
APP_RW_PASSWORD=una-clave-para-app_rw
```

Con eso alcanza (PD-18):
- las migraciones entran con `DATABASE_ADMIN_URL` y pasan a `app_owner`;
- la API y los comandos arman la URL de `app_rw` con `APP_RW_PASSWORD`;
- no hacen falta `DATABASE_URL` ni `MIGRATION_DATABASE_URL`. Si las escribes, mandan ellas.

**2. Roles, migraciones y datos.** `--confirm-host` hace falta porque el host no es local:

```bash
pnpm db:bootstrap -- --confirm-host
pnpm db:migrate -- --confirm-host
pnpm db:seed:demo -- --yes-dev-seed
```

- `db:bootstrap` crea los roles `app_owner` y `app_rw`, como hace el compose con `infra/postgres/init`. Se puede correr otra vez: no duplica nada y vuelve a fijar la contraseña de `app_rw`.
- **Con una base en la PC:** las mismas variables con `localhost`, sin `sslmode` y sin `--confirm-host`. Si quieres que `app_owner` también pueda entrar directo, agrega `APP_OWNER_PASSWORD`.

**3. Servidores:** el paso 4 de «Desarrollo con Node».

**Qué tests necesitan Docker.** Los de integración y los de rendimiento levantan PostgreSQL con Testcontainers. **Sin Docker se omiten, sin fallar**, con un mensaje que dice qué se omitió y por qué. Corren en el CI. **Con `DATABASE_URL` apuntando a un PostgreSQL de esta PC corren contra él, sin Docker**: ver «Verificación local sin Docker».
- Con `DATABASE_URL`, siempre corren contra ese servidor (aunque `SISREP_DOCKER=off`). Un host que no es local se rechaza.
- Hay Docker si `SISREP_DOCKER=on`, en el CI (`CI=true`), con `DOCKER_HOST` o, en Linux o Mac, si existe el socket de Docker.
- En Windows, solo con `SISREP_DOCKER=on`: la detección no abre la tubería de Docker.
- `SISREP_DOCKER=off` las omite siempre.

| Comando | Archivos | ¿Docker? |
|---|---|---|
| `pnpm test` | `*.test.ts` de la web, la API, `packages/db` y `packages/shared` | No |
| `pnpm test:int` | `*.int.test.ts` de la API y de `packages/db` (Testcontainers) | Sí |
| `pnpm test:perf` | `packages/db/src/testing/*.perf.test.ts` (Testcontainers) | Sí |
| `pnpm --filter @sisrep/web e2e` | `apps/web/e2e/*.spec.ts`: levantan la API y la web; la base es la de `DATABASE_URL` | No, con una base propia (abajo) |
| `scripts/e2e-db.sh` | Prepara la base de los E2E en un contenedor | Sí |
| `node scripts/mutations.mjs` | Las mutaciones de las suites `int-*` usan Testcontainers; sin Docker quedan «OMITIDA (sin Docker)» y no se aplican | Según la suite |

**E2E sin Docker:** en una base aparte (el seed de desarrollo no convive con el de demostración), `pnpm db:bootstrap`, `pnpm db:migrate` y `pnpm db:seed -- --yes-dev-seed`, con `DATABASE_URL` apuntando a esa base. Después, `pnpm --filter @sisrep/web e2e`.

## Tests

Son los mismos comandos que corre el CI (`.github/workflows/ci.yml`), en el mismo orden:

```bash
pnpm install --frozen-lockfile
pnpm build:packages
pnpm format:check
pnpm check:lint-ignores   # el mismo `eslint .` de pnpm lint
pnpm typecheck
pnpm test                 # unitarios
pnpm build
pnpm verify:dist          # ningún build lleva helpers de test
pnpm test:int             # integración con PostgreSQL real: requiere Docker
```

El CI corre la integración en serie, como la regresión local, repartida en cuatro jobs (PD-20):

```bash
pnpm --filter @sisrep/db exec vitest run --no-file-parallelism
pnpm --filter @sisrep/api exec vitest run --config vitest.int.config.ts --no-file-parallelism --shard=1/3   # y 2/3, 3/3
```

- **E2E con la web servida desde la API**, como en Render (`docs/despliegue.md`): la API en producción sirve `apps/web/dist` en un solo origen. Corre en el CI (job `e2e-single-origin`); a mano, con la base de los E2E lista:

  ```bash
  pnpm --filter @sisrep/api... build && pnpm --filter @sisrep/web build
  E2E_SINGLE_ORIGIN=1 pnpm --filter @sisrep/web e2e
  ```

- **E2E** (Playwright contra la API real, con una base desechable):

  ```bash
  pnpm --filter @sisrep/api... build
  scripts/e2e-db.sh .env.e2e
  set -a && . ./.env.e2e && set +a
  pnpm --filter @sisrep/web exec playwright install chromium
  pnpm --filter @sisrep/web e2e
  docker rm -f sisrep-e2e-db && rm .env.e2e
  ```

  `scripts/e2e-db.sh` es de bash: en Windows, córrelo en Git Bash.

- **Rendimiento del buscador** (50.000 productos): `PERF_PRODUCT_COUNT=50000 PERF_RUNS=3 pnpm test:perf`.
- **En una PC lenta o con poca memoria,** el contenedor de PostgreSQL de cada archivo de integración puede tardar más de lo que esperan los tests (120 s para arrancar y 180 s por hook). Para alargar las dos esperas:

  ```bash
  SISREP_TEST_DB_STARTUP_MS=540000 pnpm --filter @sisrep/api exec vitest run --config vitest.int.config.ts --no-file-parallelism --hookTimeout=700000
  ```

  `--no-file-parallelism` corre un archivo a la vez: más lento, pero con un solo contenedor por vez.

- **Mutaciones:** desde `apps/api`, `node scripts/mutations.mjs [IDs]`. Comprueba que cada regla tenga un test que falle si se rompe. No corre en el CI.

## Secretos y hook `pre-push`

El hook `pre-push` revisa secretos con gitleaks 8.30.1, la misma versión que CI. Busca el binario en este orden:

1. la variable `GITLEAKS_BIN`;
2. `.tools/` de este checkout, que llena `pnpm setup:gitleaks`;
3. un gitleaks de esa versión en el `PATH`;
4. la imagen de Docker ya descargada, si Docker responde.

Si no encuentra ninguno, el push falla: sin revisión no se empuja. `.tools/` es de cada checkout, así que un worktree nuevo no lo tiene. Para no instalarlo en cada uno, apunta `GITLEAKS_BIN` a un binario ya instalado:

```bash
GITLEAKS_BIN=/ruta/al/checkout/.tools/gitleaks-8.30.1/gitleaks git push
```

El hook no comprueba la versión de lo que indica `GITLEAKS_BIN`: tiene que ser la 8.30.1. En Windows, el binario termina en `.exe`.

Ese hook también rechaza el push directo a `main`. Es un freno local contra errores, no una protección: `--no-verify` lo salta, una copia sin el hook no lo tiene y no afecta lo que se fusiona desde GitHub.

El CI (`.github/workflows/ci.yml`) corre lo mismo en cada PR, más gitleaks, `pnpm audit` y osv-scanner. Las vulnerabilidades aceptadas temporalmente están en `osv-scanner.toml`, con motivo y fecha de vencimiento.

## Orígenes permitidos (`AUTH_ALLOWED_ORIGINS`)

Esta variable lista los orígenes de la web que pueden llamar a `/api/v1/auth`. **Los valores `http://localhost` de esta sección son solo para desarrollo en localhost.**

- **API con `pnpm --filter @sisrep/api dev`:** sin la variable, acepta `http://localhost:8080` y `http://localhost:5173`. El `.env.example` trae los mismos dos.
- **API de Docker Compose:** sin `.env`, acepta solo `http://localhost:8080`, y Vite recibe 403. Para usar Vite con esa API, define en `.env` `AUTH_ALLOWED_ORIGINS=http://localhost:8080,http://localhost:5173`.
- **Abre Vite por `http://localhost:5173`.** Por `http://127.0.0.1:5173` la API responde 403.

La cookie de refresh usa el prefijo `__Secure-` y funciona sobre `http://localhost` sin HTTPS local. El detalle y los navegadores probados están en `docs/web/w-01-cookie-secure-localhost.md`.

**En producción** la variable es obligatoria y debe llevar únicamente el origen HTTPS real de la web. La API exige que exista y que tenga formato válido, pero no rechaza un valor `localhost`: cuidarlo es parte del despliegue.

## Verificación local sin Docker

Sirve para correr la integración, las pruebas de carrera, el E2E y el rendimiento contra un PostgreSQL instalado en Windows, sin Docker, WSL ni Testcontainers. Cada archivo de pruebas crea su propia base temporal `sisrep_test_<aleatorio>` y la borra al terminar (`packages/db/src/testing/local-postgres.ts`). Sin `DATABASE_URL`, las pruebas usan Testcontainers, como en CI.

Requisitos:

- PostgreSQL 16 o más nuevo escuchando en esta máquina (`localhost`, `127.0.0.1` o `::1`), con `pg_trgm`, `unaccent` y `pgcrypto` disponibles. El instalador de Windows ya los trae.
- Una cuenta con `CREATEDB` y `CREATEROLE`, o un superusuario, como `postgres`.
- La URL de esa cuenta en **un archivo fuera del repo**, en una sola línea, por ejemplo `C:\secretos\sisrep-db-url.txt` con `postgres://postgres:<clave>@localhost:5432/postgres`. Si la clave tiene `@`, `:`, `/`, `#` o `%`, va codificada (`@` → `%40`). No la pegues en la terminal ni en el repo.

Antes de empezar, prueba la clave y la versión (pide la clave sin dejarla en el historial):

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -h localhost -p 5432 -U postgres -c "show server_version"
```

La primera corrida crea los roles `app_owner` y `app_rw` en el servidor, con una clave derivada de la URL. Si ya existen con otra clave, las pruebas fallan al conectar. En ese caso, define `SISREP_TEST_ROLE_PASSWORD` con la clave que tienen.

Comandos en PowerShell, desde la raíz del repo y **de a uno**: cada paso crea y borra bases en el mismo servidor.

```powershell
pnpm install
pnpm build
$env:DATABASE_URL = (Get-Content C:\secretos\sisrep-db-url.txt -Raw).Trim()
```

1. Integración de la base y de la API, incluidas las carreras de H1. Tarda unos 5 minutos:

   ```powershell
   pnpm --filter @sisrep/db exec vitest run --no-file-parallelism
   ```

   ```powershell
   pnpm --filter @sisrep/api exec vitest run --config vitest.int.config.ts --no-file-parallelism
   ```

2. Mutaciones, por ejemplo las de los cerrojos (A-M22 a A-M24). Primero corren las pruebas con el código intacto y después cada mutación; el script restaura el archivo siempre:

   ```powershell
   pnpm --filter @sisrep/api exec node scripts/mutations.mjs A-M22 A-M23 A-M24
   ```

3. Rendimiento del buscador con 50.000 productos, como en CI, y los de importación y stock de la API:

   ```powershell
   $env:PERF_PRODUCT_COUNT = '50000'; pnpm test:perf; Remove-Item Env:PERF_PRODUCT_COUNT
   ```

   ```powershell
   $env:SISREP_PERF = '1'; pnpm --filter @sisrep/api exec vitest run --config vitest.int.config.ts --no-file-parallelism src/modules/catalog-import/import-performance.int.test.ts src/modules/inventory/stock-performance.int.test.ts; Remove-Item Env:SISREP_PERF
   ```

4. E2E de la web (Playwright), el equivalente local de `scripts/e2e-db.sh`. El script lee la URL del archivo, crea una base temporal, la migra, carga el seed ficticio, corre Playwright y borra la base aunque algo falle. Necesita `pnpm build` y el Chromium de Playwright (`pnpm --filter @sisrep/web exec playwright install chromium`, una vez). Tarda unos 7 minutos:

   ```powershell
   node scripts/e2e-local.mjs C:\secretos\sisrep-db-url.txt
   ```

5. Al terminar, quita la URL de la sesión y busca bases que hayan quedado de una corrida cortada:

   ```powershell
   Remove-Item Env:DATABASE_URL
   ```

   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -h localhost -U postgres -c "select datname from pg_database where datname like 'sisrep\_test\_%'"
   ```

   Bórralas con `drop database "<nombre>" with (force);`. Los roles `app_owner` y `app_rw` quedan en el servidor para las corridas siguientes. Si quieres quitarlos: `drop role app_rw; drop role app_owner;`.

Diferencias con CI: el servidor local puede ser de otra versión (CI usa PostgreSQL 17). Además, cada base se crea con `lc_messages = 'C'`, porque un PostgreSQL de Windows en español responde los errores en español y las pruebas comparan el texto en inglés.

## Datos iniciales

**Demostración:** `pnpm db:seed:demo -- --yes-dev-seed` («Arranque rápido», paso 4). Tiene las mismas guardias que el de desarrollo, y su contraseña sale de `SEED_DEMO_PASSWORD`.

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
- Dentro de Docker: `docker compose run --rm api node dist/cli/create-admin.js --confirm-host --org …`. Un host de servicio cuenta como no local (`docs/runbooks/admin-bloqueado.md` §4.5).

## Estructura

```
apps/api         NestJS + Fastify, un módulo por carpeta (ADR-001)
apps/web         React + Vite
packages/shared  Código compartido entre API y web
packages/db      Esquema y migraciones (Drizzle)
infra/           Scripts de PostgreSQL y, más adelante, despliegue y backups
docs/            Auditoría, inventario, alcance, arranque y ADR
```

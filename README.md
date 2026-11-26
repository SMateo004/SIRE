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

## Ver el piloto funcionando (demostración)

Para verlo en una PC con Docker Desktop, sin instalar Node. Los datos son ficticios y los valores, de desarrollo: esto no es una instalación de producción.

**1. Levantar.**

```bash
docker compose up -d --build
```

- La primera vez tarda varios minutos: construye las imágenes.
- Si la PC ya tiene PostgreSQL en el puerto 5432, usa otro: `DB_PORT=5434 docker compose up -d --build`.
- En una PC lenta, la base puede tardar en su primer arranque más de lo que espera el compose, y la API queda sin arrancar. En ese caso, repite `docker compose up -d` cuando `docker compose ps` muestre `db` como `healthy`.
- Está lista cuando `docker compose ps` muestra `api` como `healthy`.

**2. Cargar los datos de demostración.** Son la tienda «Repuestos Demo», con el almacén central y 3 sucursales, los roles y un usuario por rol:

```bash
docker compose exec api node dist/cli/seed.js --yes-dev-seed
```

El comando muestra **una sola vez** la contraseña generada para los tres usuarios: anótala.

| Usuario | Rol | Dónde | Al entrar la primera vez |
|---|---|---|---|
| `admin` | Admin: todo, incluida la configuración, los costos y los márgenes | Toda la organización | Pide enrolar el 2FA con una app de autenticación (Google Authenticator, Microsoft Authenticator u otra) y muestra los códigos de recuperación |
| `vendedor1` | Vendedor: busca, vende y cotiza; no ve costos | Sucursal 1 | Entra directo |
| `almacen1` | Almacenista | Almacén central | Entra directo |

**3. Entrar.** Abre http://localhost:8080.

**4. Recorrido sugerido**, como `admin`:

1. **Configuración:** define el margen mínimo global y las cargas tributarias (IVA e IT). Sin margen mínimo no se puede vender: son decisiones del dueño, y el seed no las trae.
2. **Importación:** sube `docs/demo/repuestos-demo.csv`, que trae 24 repuestos ficticios con costo y ubicación, y elige la sucursal.
   - Revisa el reporte por fila.
   - Acepta las ubicaciones, marcas y categorías nuevas, y aplica. La pantalla muestra el progreso.
3. **Productos:** los importados quedan con precio pendiente. Aprueba el precio de algunos para poder venderlos.
4. **Búsqueda y venta:** busca por código, OEM o nombre, mira el stock por sucursal y la ubicación, y vende. Para ver la pantalla del vendedor, sal y entra como `vendedor1`, que no ve costos.
5. **Revertir el lote** (solo `admin`), si quieres empezar de nuevo. Se puede mientras ningún producto del lote se haya vendido ni movido.

**Si algo se traba:**

- **Las sesiones se cierran y el 2FA hay que enrolarlo de nuevo cada vez que se reinicia la API.** Sin llaves en `.env`, la API de desarrollo genera llaves nuevas en cada arranque. Para quitar el 2FA del admin:

  ```bash
  docker compose exec api node dist/cli/reset-mfa.js --username admin --confirm-host
  ```

- **Contraseña olvidada:** este comando muestra una temporal, que se cambia al entrar.

  ```bash
  docker compose exec api node dist/cli/reset-password.js --username vendedor1 --confirm-host
  ```

  `--confirm-host` hace falta porque, dentro de Docker, el host de la base (`db`) cuenta como no local.

**Apagar:**

- `docker compose down` apaga y conserva los datos.
- `docker compose down -v` **borra la base**. Después hay que volver a cargar el seed.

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

Con recarga automática, fuera de Docker (la base del compose tiene que estar arriba; `DATABASE_URL` va en `.env`):

```bash
pnpm build:packages
pnpm --filter @sisrep/api dev
pnpm --filter @sisrep/web dev
```

### Orígenes permitidos (`AUTH_ALLOWED_ORIGINS`)

Esta variable lista los orígenes de la web que pueden llamar a `/api/v1/auth`. **Los valores `http://localhost` de esta sección son solo para desarrollo en localhost.**

- **API con `pnpm --filter @sisrep/api dev`:** sin la variable, acepta `http://localhost:8080` y `http://localhost:5173`. El `.env.example` trae los mismos dos.
- **API de Docker Compose:** sin `.env`, acepta solo `http://localhost:8080`, y Vite recibe 403. Para usar Vite con esa API, define en `.env` `AUTH_ALLOWED_ORIGINS=http://localhost:8080,http://localhost:5173`.
- **Abre Vite por `http://localhost:5173`.** Por `http://127.0.0.1:5173` la API responde 403.

La cookie de refresh usa el prefijo `__Secure-` y funciona sobre `http://localhost` sin HTTPS local. El detalle y los navegadores probados están en `docs/web/w-01-cookie-secure-localhost.md`.

**En producción** la variable es obligatoria y debe llevar únicamente el origen HTTPS real de la web. La API exige que exista y que tenga formato válido, pero no rechaza un valor `localhost`: cuidarlo es parte del despliegue.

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

# Despliegue en Render

Cómo poner el piloto en Render con `render.yaml`: el orden del primer despliegue, el primer ADMIN, las llaves del 2FA, las copias de la base, la restauración y la vuelta atrás.

> **No se probó contra Render ni con Docker.** No se crearon cuentas ni se desplegó, y en la PC de desarrollo nunca se corrió Docker: la imagen la construye Render, y el CI la verifica (job `api-image`). Al final hay dos tablas separadas: **«Lo que sí se verificó en la PC de desarrollo»** (sin Docker y sin Render) y **«Lo que no se pudo verificar»**, con el comando exacto de cada cosa. Lo que depende de Render y su documentación no confirma está marcado **[VERIFICAR]**. Decisión de diseño: `docs/adr/013-despliegue-entornos-y-respaldos.md`.

## Topología: un solo origen (PD-19)

```
navegador ──https──> balanceador de Render ──> sisrep (la API, servicio web)
                                                 ├─ /api, /health → NestJS
                                                 └─ todo lo demás → la web compilada (WEB_ROOT)
                                                           │
                                                           └──> sisrep-db (PostgreSQL 17, solo red interna)
```

- **La API sirve también la web.** La imagen de `apps/api/Dockerfile` lleva la web compilada en `/app/apps/web/dist`. Con `WEB_ROOT`, la API la sirve:
  - las rutas de la web devuelven `index.html`;
  - los archivos de `assets/` se guardan un año en caché;
  - `/api` y `/health` nunca caen en la web.
- **Un solo origen.** La web y la API comparten `https://<servicio>.onrender.com`, así que:
  - la cookie de sesión `__Secure-sisrep_rt` (`Secure`, `HttpOnly`, `SameSite=Strict`, ruta `/api/v1/auth`) viaja sin CORS;
  - el chequeo de origen de `/auth` compara contra ese único origen (`AUTH_ALLOWED_ORIGINS`).
- **En docker-compose no cambia nada.** No se fija `WEB_ROOT`, y Caddy sigue sirviendo la web y haciendo de proxy.
- **La IP del cliente (PD-17).** Entre el navegador y la API está solo el balanceador de Render, que no publica su IP. La API confía en un salto (`TRUST_PROXY=hops:1`) en lugar de una IP exacta. Si el valor es incorrecto, todas las peticiones comparten una IP y el rate limit del login alcanza a todos a la vez. Confirmarlo en «Después del primer despliegue».
- **La base** solo acepta conexiones internas (`ipAllowList: []`).

### Por qué así

| Opción | Por qué no |
|---|---|
| Caddy como servicio web y la API como servicio privado | Es la misma topología que Compose, pero son dos servicios y dos saltos de proxy sin IP conocida. El pedido era la API como servicio web |
| Sitio estático de Render con *rewrite* de `/api/*` a la API | La API queda con su propia URL pública. No está documentado qué cabeceras y qué IP pasan por el *rewrite*, y las cookies dependerían de que Render las reenvíe |
| Dos orígenes (web y API) con CORS | La cookie `SameSite=Strict` no viaja entre sitios, y el chequeo de origen se vuelve más débil |

## Planes [VERIFICAR precios y nombres]

- **El plan gratis no sirve:**
  - no admite el comando de pre-despliegue;
  - apaga el servicio a los 15 minutos sin tráfico;
  - la base gratis vence a los 30 días y no tiene copias.
- `render.yaml` usa el menor plan pago de cada recurso: el servicio en `0.5c-512mb` y la base en `0.1c-256mb`.
- **Los nombres de planes salen de la documentación y no se validaron contra una cuenta.** Pasar el archivo por el validador del Blueprint antes de crearlo.

## Orden del primer despliegue

1. **Llave de los tokens**, en una PC con el repositorio:

   ```bash
   pnpm --filter @sisrep/api build && pnpm --filter @sisrep/api gen:jwt-key
   ```

   Anotar `JWT_KEY_ID` y `JWT_PRIVATE_KEY`. No van al repositorio.
2. **Crear el Blueprint** desde el repositorio (New → Blueprint, archivo `render.yaml`). Render pide los valores con `sync: false`:
   - `AUTH_ALLOWED_ORIGINS`: el origen del servicio, exacto y sin barra final, por ejemplo `https://sisrep.onrender.com`. Si el nombre está tomado, Render agrega un sufijo: corregir el valor después del primer despliegue y volver a desplegar.
   - `JWT_KEY_ID` y `JWT_PRIVATE_KEY`: los del paso 1.
3. **Migrar.** Render crea la base y construye la imagen. Antes de arrancar la API, el pre-despliegue:
   - crea `app_owner` y `app_rw` y les da la base y el esquema (`bootstrap.js`, idempotente; si el usuario no tiene CREATEDB la base sigue siendo suya y `app_owner` recibe CREATE en ella);
   - aplica las migraciones como `app_owner` (`migrate.js --confirm-host`).

   Si algo falla, el despliegue se cancela y no arranca nada.
   - **[VERIFICAR]** que el usuario que crea Render pueda crear roles. Su documentación no lo dice. Si no puede, el pre-despliegue falla con «permission denied to create role». Entonces hay que consultar al soporte de Render o usar otra base administrada.
4. **Llaves del 2FA fijas.**
   - Render genera `MFA_ENCRYPTION_KEY` y `MFA_RECOVERY_HMAC_KEY` (`generateValue`) en la primera creación y no las cambia en las siguientes sincronizaciones.
   - **Nunca borrarlas ni regenerarlas.** Con otras llaves, ningún usuario puede entrar con su 2FA, y hay que enrolar a todos de nuevo (`reset-mfa` y `reset-password` por usuario).
   - Copiarlas a un gestor de contraseñas apenas existan: el panel no las recupera si se borran.
5. **Primer ADMIN**, desde el Shell del servicio en el panel [VERIFICAR: Render ofrece Shell en servicios pagos]:

   ```bash
   cd /app/apps/api && node dist/cli/create-admin.js --username admin --full-name "Nombre Apellido" --org "Nombre de la tienda" --confirm-host
   ```

   - Muestra **una sola vez** la contraseña temporal. El ADMIN la cambia al entrar y enrola su 2FA.
   - Usa `DATABASE_ADMIN_URL` y `APP_RW_PASSWORD` del servicio para conectarse como `app_rw`.
   - **Sin Shell**, desde una PC con el repositorio compilado:
     1. Agregar la IP propia al `ipAllowList` de la base.
     2. Correr el mismo comando con `DATABASE_ADMIN_URL` (la URL **externa** de la base, con `?sslmode=require`) y `APP_RW_PASSWORD` copiadas del panel.
     3. Quitar la IP al terminar.
   **Si el sistema se alquila a varias tiendas** (ADR-039), en lugar de `create-admin` se crea el admin de plataforma y las tiendas se dan de alta desde su pantalla:

   ```bash
   cd /app/apps/api && node dist/cli/create-platform-admin.js --username supremo --full-name "Nombre Apellido" --confirm-host
   ```

   Muestra la contraseña temporal una sola vez. Se ingresa sin código de tienda, se cambia y se activa el 2FA. Si se pierde el acceso: el mismo comando con `--reset`.
6. **Configuración inicial** desde la web, con el ADMIN: impuestos (IVA 13 %, IT 3 %), margen mínimo, sucursales, usuarios e importación del catálogo.

### Después del primer despliegue

- **IP del cliente:**
  1. Entrar con un usuario.
  2. En la base, `select ip from login_attempt order by occurred_at desc limit 5;` debe mostrar la IP pública de quien entró, no una interna de Render.
  3. Si no, probar `TRUST_PROXY=hops:2`.
  4. Anotar el valor que funciona en PD-17 (`docs/decisiones-piloto.md`).
- **Cookie:** en las herramientas del navegador, `__Secure-sisrep_rt` debe ser del dominio del servicio, `Secure`, `HttpOnly`, `SameSite=Strict`.
- **Salud:** `https://<servicio>/health/ready` responde `{"status":"ok","checks":{"database":"up"}}`.

## Cada despliegue

- Con `autoDeployTrigger: checksPass`, un *push* a la rama conectada despliega cuando el CI pasa.
- El pre-despliegue vuelve a correr:
  - el bootstrap no cambia nada si los roles existen, salvo volver a fijar la contraseña de `app_rw`;
  - las migraciones aplicadas no se repiten.
- El tráfico pasa a la versión nueva cuando `/health/ready` responde.
- **Las migraciones deben ser compatibles con la versión anterior**, porque durante el cambio la versión vieja atiende con el esquema ya migrado:
  - agregar columnas y tablas, sí;
  - renombrar o borrar, en dos despliegues: primero se deja de usar, después se borra.
- `numInstances: 1`: los trabajos del importador corren en el proceso (MW-20, MW-21). Escalar pide antes moverlos a una cola.

## «Estado del sistema»: `BACKUP_DIR` y `LOG_DIR`

Dos variables opcionales de la API que alimentan el panel de Inicio (solo ADMIN). La respuesta no trae rutas, nombres de archivo ni texto de los logs.

| Variable | Qué es | Sin ella |
|---|---|---|
| `BACKUP_DIR` | Carpeta de las copias (`*-AAAAMMDD-HHMMSS.dump`) y de `verificacion.log`. La API solo lee. Es la misma que `SISREP_BACKUP_DIR` de los scripts (en las tareas programadas, `D:\sisrep-respaldos`) | El panel avisa que no puede vigilar los respaldos |
| `LOG_DIR` | Carpeta de logs de la API (`api-AAAA-MM-DD.log`); la API escribe ahí | El log va solo a la consola y el panel dice «Sin configurar» en errores |

El panel avisa: respaldo de más de 36 horas o ninguno; última verificación semanal fallida; verificación correcta pero de más de 8 días; `BACKUP_DIR` sin definir.

En Render las copias las gestiona la base administrada y la API no las ve: allí no se define `BACKUP_DIR`, y el aviso de «falta BACKUP_DIR» queda siempre visible. Las copias se revisan en el panel de Render.

## Copias de la base

- **Render, en las bases pagas** [según su documentación]:
  - **recuperación a un momento dado (PITR)**: 3 días en el plan Hobby del espacio de trabajo, 7 en Pro;
  - **exportaciones lógicas** diarias, guardadas 7 días.
- **Además, una copia propia semanal fuera de Render.** Las de Render viven en la misma cuenta: si la cuenta se suspende o se borra, se pierden.

  ```bash
  pg_dump --format=custom --no-owner --file=sisrep-$(date +%F).dump "URL_EXTERNA?sslmode=require"
  ```

  Mientras dura, la IP propia en el `ipAllowList`. El archivo tiene datos de clientes y ventas: guardarlo cifrado.

## Restauración

1. **Siempre a una base nueva:**
   - **con PITR:** Panel → `sisrep-db` → Recovery → «Restore database», con un momento de al menos 10 minutos atrás. Render crea la base nueva;
   - **con una copia propia:** crear una base vacía en Render, correr el bootstrap en ella (`pnpm db:bootstrap -- --confirm-host`, con su `DATABASE_ADMIN_URL` y el mismo `APP_RW_PASSWORD`) y después:

     ```bash
     pg_restore --no-owner --role=app_owner --dbname "URL_EXTERNA_NUEVA?sslmode=require" sisrep-FECHA.dump
     ```

2. **Revisar** la base nueva: las ventas del último día, `select count(*) from stock_balance`.
3. **Apuntar el servicio a la base nueva:** `DATABASE_ADMIN_URL` con la URL interna de la nueva (o el `name` de `fromDatabase` en el Blueprint), y desplegar.
4. **Suspender la vieja.** Borrarla recién cuando la nueva lleve unos días funcionando.

**Nunca** restaurar sobre la base en uso: `pg_restore --clean` borra lo que hay.

## Volver atrás (rollback)

- **La aplicación:** Panel → `sisrep` → Deploys → «Rollback» en un despliegue anterior.
  - Vuelven la imagen, el comando y las variables de ese despliegue: la API y la web juntas, porque van en la misma imagen.
  - El rollback desde el panel desactiva los despliegues automáticos hasta reactivarlos.
- **El esquema no vuelve atrás.** Las migraciones son solo hacia adelante. El rollback funciona si la migración nueva era compatible con la versión anterior («Cada despliegue»).
- **Si una migración rompió datos:**
  1. Restaurar la base a un momento anterior a ese despliegue.
  2. Apuntar el servicio a esa base.
  3. Hacer rollback de la aplicación.

  Se pierde lo registrado entre ese momento y la restauración: antes, anotar las ventas de ese lapso para volver a cargarlas.
- **Las llaves no se tocan en un rollback.** Las del 2FA son siempre las mismas (paso 4). La llave JWT se rota en dos pasos, con `JWT_PREVIOUS_PUBLIC_KEY` (ver `.env.example`).

## Requisitos del esquema y de PostgreSQL (migraciones 0000 a 0032)

Hay 33 archivos `.sql` en `packages/db/migrations` (de `0000_foundation` a `0032_stock_list_indexes`). Revisado contra ese estado (2026-12-08). Lo que las migraciones piden del servidor:

| Migración | Qué pide | Cómo se revisó |
|---|---|---|
| 0027 (nombres sin distinguir mayúsculas) | La collation ICU `und-x-icu`: PostgreSQL con ICU. Si una base ya tiene «Ácido» y «ácido» como marcas distintas, la migración falla: unificarlas antes | En PostgreSQL 16.11 y 17.12 de Windows, con la base en collation `C` (el caso difícil), migró desde cero y desde 27 migraciones con el mismo esquema (`scripts/migraciones-versiones.mjs`). **Render y la imagen `postgres:17-alpine` no se probaron** (ver abajo) |
| 0018 (índices únicos con `lower(name)`) | Nada especial. Los reemplaza 0027 | Igual que arriba |
| 0029 y 0030 (`ALTER TYPE … ADD VALUE`) | PostgreSQL 12 o más: el valor nuevo se agrega y no se usa dentro de la misma migración | Igual que arriba: el enum `stock_movement_type` quedó con los 11 valores en 16 y en 17 |
| 0032 (índices de la lista de stock) | Índice `product (organization_id, name, id)` y un índice GIN de trigramas sobre `product_code.normalized_code`: pide `pg_trgm`, que ya piden 0013 y la búsqueda | Migró en PostgreSQL 16 en la PC de desarrollo; con 50.000 productos el índice se usa en las mediciones de la Oleada 5b |
| Todas | Se aplican como `app_owner` (PD-18); ninguna necesita superusuario | `bootstrap.int.test.ts` en CI |

- **Antes de desplegar una versión con migraciones nuevas sobre una base con datos**, en la base de Render: `select organization_id, lower(name collate "und-x-icu"), count(*) from brand group by 1, 2 having count(*) > 1;` (y lo mismo con `category`) debe devolver cero filas.
- **Variables**: las de `render.yaml` cubren todas las que lee `apps/api/src/infra/config/config.ts`. Opcionales que no se fijan en Render: `LOG_DIR` (el log va a la consola y Render lo guarda; ver `docs/monitoreo.md`), `JWT_PREVIOUS_*` y `MFA_PREVIOUS_*` (solo al rotar llaves).
- **Chequeo de salud**: `healthCheckPath: /health/ready` existe y responde 503 si la base no contesta. `/health/live` es solo el proceso.
- **`TRUST_PROXY=hops:1`** y **pre-despliegue** (`bootstrap.js` y `migrate.js` con `--confirm-host`): las rutas `/app/packages/db/dist/cli/*.js` salen de las copias del Dockerfile y existen en el `dist` compilado.

## Lo que sí se verificó en la PC de desarrollo

Sin Docker y sin Render, con PostgreSQL 16.11 de Windows (y 17.12 donde se indica). Fechas de los informes de `docs/informes/`.

| Qué | Resultado | Dónde consta |
|---|---|---|
| Migraciones desde cero y desde 27 archivos | Mismo esquema en PostgreSQL 16.11 y 17.12 (`scripts/migraciones-versiones.mjs`), con la base en collation `C` | Oleada 4 |
| Una copia real de la demo (27 migraciones, hecha en 16) restaurada en 17 | Migra a 32 sin perder datos. Con la 0032 (33 archivos) no se repitió en 17 | Oleada 4 |
| La web servida por la API en producción, en un solo origen | E2E completo con `E2E_SINGLE_ORIGIN=1`: **28 de 28** (1 omitida: el reinicio de la API, que busca la API de desarrollo) | Oleada 5b, 2026-12-06 |
| Integración de la API (523 pruebas) y de `packages/db` | Verde en PostgreSQL 16 (`bootstrap.int.test.ts` se omite sin Docker) | Oleada 5b |
| `pg_dump` y `pg_restore` de 555.503 filas | 11 a 38 s y 13 a 44 s en PostgreSQL 16 y 17 | Oleada 5 |
| Respaldo programado y verificación semanal | Las tareas corren desde el Programador de Windows; `backup:verify` compara 55 tablas, 0 distintas. No se esperó a que corrieran solas a las 21:00 | Oleada 4 |
| `GET /health/live` y `/health/ready` | Responden en las pruebas y en la demo local | Pruebas de integración |
| Las 33 migraciones se aplican como `app_owner` con `app_rw` sin permisos de cambio sobre las tablas inmutables | Pruebas de permisos de la base | `packages/db` |

## Lo que no se pudo verificar

Nada de esto se ejecutó en la PC de desarrollo (nunca se corrió Docker ni hay cuenta de Render). Cada fila lleva el comando exacto que lo verifica:

| Qué | Dónde corre | Comando |
|---|---|---|
| La imagen de `apps/api/Dockerfile` con la web, las migraciones y el bootstrap, sin correr como root | Job `api-image` (el CI revisa que existan `index.html`, `bootstrap.js`, `migrate.js`, algún `.sql` y que el usuario no sea root) | `docker build -f apps/api/Dockerfile -t sisrep-api .`, después `docker run --rm --entrypoint id sisrep-api -u` (distinto de 0) y `docker run --rm --entrypoint ls sisrep-api /app/packages/db/migrations` (33 `.sql` y `meta`) |
| El bootstrap de roles con un administrador que no es superusuario y las migraciones como `app_owner` | Job `integration` | `pnpm --filter @sisrep/db test:int` (incluye `bootstrap.int.test.ts`, omitido en la PC de desarrollo) |
| Integración completa sobre la imagen `postgres:17-alpine` (collation ICU, enum) | Job `integration` | `pnpm test:int`. En la PC se probó PostgreSQL 17 de Windows, no la imagen de Alpine |
| Los E2E con la API **de la imagen** sirviendo la web | Job `e2e-single-origin` | `E2E_SINGLE_ORIGIN=1 pnpm --filter @sisrep/web e2e`. En la PC corrió la API compilada, no la imagen |
| El job `search-performance` del CI con 50.000 productos | CI | `PERF_PRODUCT_COUNT=50000 PERF_RUNS=3 pnpm test:perf`. No se vio una corrida del CI posterior a la Oleada 5b; las excepciones conocidas están en ADR-038 |
| Que Render acepte `render.yaml` (planes, `postgresMajorVersion: '17'`) | Validador del Blueprint | `render blueprints validate render.yaml` (Render CLI) [VERIFICAR que el subcomando exista en su versión] |
| Que el builder de Render admita `RUN --mount=type=cache` | Primer despliegue | Ver el log del *build* del servicio `sisrep` en el panel |
| Que el usuario de la base de Render pueda crear roles (bootstrap) | Primer despliegue | El pre-despliegue debe terminar sin «permission denied to create role» |
| La collation ICU en la base de Render | Primer despliegue | `psql "URL_EXTERNA?sslmode=require" -c "select count(*) from pg_collation where collname = 'und-x-icu'"` (debe ser 1 o más) |
| Que la API quede sana tras el despliegue | Primer despliegue | `curl -fsS https://<servicio>/health/ready` devuelve `{"status":"ok","checks":{"database":"up"}}` |
| La IP real del cliente (`TRUST_PROXY=hops:1`) | Primer despliegue | La consulta de «Después del primer despliegue», arriba |
| Las copias y la restauración en Render (PITR, exportaciones, `pg_restore` a una base nueva) | Primer despliegue | Seguir «Copias de la base» y «Restauración» en una base de prueba antes de cargar datos reales |
| Que alguien reciba un aviso si falla un respaldo | Sin implementar | No hay alertas activas; se revisa `pnpm estado` (`docs/monitoreo.md`) |

## Limitaciones conocidas del despliegue

- **`idempotency_key` no se purga** (ADR-008): las claves vencen a las 24 horas pero nadie borra las filas.
- **Una sola instancia** (`numInstances: 1`): los trabajos del importador corren en el proceso.
- **Rendimiento del buscador:** dos casos extremos superan 300 ms de p95 con 50.000 productos (ADR-038); con el catálogo real, confirmarlo en el piloto.
- **Las tareas programadas de respaldo en Windows** apuntan al worktree de desarrollo; al fusionar hay que reinstalarlas desde la carpeta principal (`scripts\tareas\instalar.ps1 -Repo <carpeta>`, `docs/runbooks/respaldo-programado.md`).

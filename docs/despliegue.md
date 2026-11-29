# Despliegue en Render

Cómo poner el piloto en Render con `render.yaml`: el orden del primer despliegue, el primer ADMIN, las llaves del 2FA, las copias de la base, la restauración y la vuelta atrás.

> **No se probó contra Render.** No se crearon cuentas ni se desplegó, y en la PC de desarrollo no se usa Docker: la imagen la construye Render, y el CI la verifica (job `api-image`). Lo que depende de Render y su documentación no confirma está marcado **[VERIFICAR]**. Lo que solo corre en el CI está en «Pendiente de CI», al final.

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
   - crea `app_owner` y `app_rw` y les da la base y el esquema (`bootstrap.js`, idempotente);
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

## Pendiente de CI

Escrito, sin ejecutar en la PC de desarrollo (no se usa Docker en ella):

| Qué | Dónde corre |
|---|---|
| La imagen de `apps/api/Dockerfile` con la web, las migraciones y el bootstrap adentro, y sin correr como root | Job `api-image` |
| Todos los E2E con la API en producción sirviendo la web en un solo origen, más `single-origin.spec.ts` (cookie `__Secure-`, recarga, salida y vuelta con 2FA, CSRF de otro origen, 404 de la API en JSON) | Job `e2e-single-origin` |
| El bootstrap de roles en una base cuyo administrador no es superusuario, y las migraciones como `app_owner` (`bootstrap.int.test.ts`) | Job `integration`, parte «base de datos» |
| El resto de la integración y los E2E de siempre | Jobs `integration` y `e2e` |
| Que Render acepte `render.yaml` (planes, `postgresMajorVersion: '17'`) y que su builder admita `RUN --mount=type=cache` | Validador del Blueprint y primer despliegue |

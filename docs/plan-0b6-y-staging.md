# Plan: 0B.6 recortado y mínimo para un staging expuesto

> Borrador para aprobación. **No hay código de 0B.6 escrito.** Esfuerzo en días-persona (dp), con rango.

## 1. 0B.6 recortado a lo indispensable

### Punto de partida (lo que ya existe)

- `AuthGuard` global: token válido, sesión activa, misma organización, `perm_version` vigente y alcance de token (`full` por defecto). **No mira permisos**: hoy una ruta nueva sin comprobación explícita queda abierta para cualquier sesión `full`.
- `PermissionService.has(subject, key, branchId?)`: permisos efectivos de ADR-006 §3. Lo usan solo el reset de contraseña y el `mfa-reset`, con llamadas sueltas.
- Rutas con `:id` de otro recurso: `POST /users/:id/password-reset`, `POST /users/:id/mfa-reset` y `POST /auth/active-branch`. No hay todavía productos, stock ni ventas, así que **no existe ningún campo de costo o margen**.

### Qué entra

| # | Pieza | Detalle | Esfuerzo |
|---|---|---|---|
| 1 | **Guard de permisos que deniega por defecto** (ADR-006 §4) | `PermissionGuard` global, después de `AuthGuard`. Cada ruta declara exactamente uno de estos: `@Public()` (login y refresh), `@Self()` (rutas sobre la cuenta propia: contraseña, sesiones, `me`, 2FA), o `@RequirePermission('clave')`. **`@Self()` no reemplaza a `@AllowScopes`:** exige sesión, no exige permiso, y el alcance de token se sigue comprobando igual (`full` si la ruta no declara otro). **Si una ruta no declara nada, la API no arranca** (se comprueba al iniciar), y además un meta-test lo hace fallar en CI. **Cada handler `@Self()` declara un esquema estricto** (`z.strictObject`) de body y de query, aunque esté vacío, así que un campo desconocido da 422. **Otro meta-test recorre esos handlers** y falla si: la ruta tiene cualquier parámetro de ruta; falta el esquema o no es estricto; el esquema tiene, a cualquier profundidad, un campo UUID o un campo cuyo nombre incluya una de las palabras `id`, `user`, `session`, `account`, `target` u `owner` (partido por palabras, para no marcar `valid`). Esos handlers solo actúan sobre la identidad que sale del token. Sin lista de excepciones: una ruta que necesite un id ajeno lleva `@RequirePermission`. El alcance O/S de cada clave sale del catálogo de `packages/shared` (se le agrega la columna de alcance de ADR-006 §5). | 1,25 – 1,5 |
| 2 | **`PermissionService` completo** | Permisos efectivos cargados una vez por request (no una consulta por chequeo), con la sucursal activa de la sesión. Helper `requireInBranch(auth, clave, branchIdDelRecurso)`: **404** si el usuario no tiene el permiso en esa sucursal (ADR-006 §4), y **403** para permisos de organización. Test de que ADMIN tiene todo el catálogo (si no existe ya). | 0,5 – 0,75 |
| 3 | **Migrar las rutas existentes** | `password-reset` y `mfa-reset` pasan a `@RequirePermission('usuario.gestionar')`; se mantienen la regla "a un ADMIN solo lo resetea otro ADMIN" y el paso reciente. **`POST /auth/active-branch` cambia su body de `branchId` a `branchCode`** (decidido el 2026-11-08): el servicio busca el código entre las sucursales asignadas al usuario y responde **404** si no la tiene asignada, igual que si no existe. Así la ruta queda como `@Self()` sin excepciones. | 0,25 – 0,5 |
| 4 | **Barrido de campos `cost*` y `margin*`** | Hoy no hay campos sensibles; el barrido es la red que tiene que existir **antes del primer campo de costo** (HITO 4). Tres partes: (a) **estático**: genera el OpenAPI y falla si una propiedad de respuesta coincide con `/cost\|margin\|costo\|margen/i` en una ruta que no declara `@SensitiveFields('producto.ver_costo' \| 'margen.ver', [...campos])`; (b) **interceptor** que, sin el permiso, **quita** esos campos de la respuesta (no los manda nulos); (c) **dinámico**: un empleado sin `producto.ver_costo` ni `margen.ver` llama a todas las rutas GET con datos sembrados y el test recorre el JSON buscando esas claves. | 0,75 – 1 |
| 5 | **Tests IDOR** | Con una **segunda organización y una segunda sucursal** sembradas en el test: reset de contraseña y de 2FA de un usuario de otra organización → 404, igual que un id inexistente; `active-branch` a una sucursal no asignada → 404; un controlador **solo de test** con `@RequirePermission('stock.ver')` y `:branchId` comprueba el 404 entre sucursales para un vendedor de SC1 que pide SC2, y el 200 para ADMIN; ruta sin declaración → la API no arranca. **Intento de actuar sobre otra cuenta:** un usuario llama a cada ruta `@Self()` con su token, agregando `userId`, `targetId` o `sessionId` de otra cuenta en el body o la query: da 422, y la contraseña, las sesiones y el 2FA de la otra cuenta no cambian. | 0,75 – 1 |
| 6 | **Comando provisional `create-user`** (decidido el 2026-11-08) | `pnpm create-user -- --username <u> --full-name <n> --role <rol> [--branch <sucursal>] [--org <slug>] [--confirm]`. Solo desde el servidor. Asigna **un rol existente**: con alcance de sucursal exige `--branch`, y con alcance de organización la prohíbe. El usuario queda en `PENDING_PASSWORD_CHANGE` con **contraseña temporal de 72 h** (`temporaryPasswordHours`), que se imprime una sola vez por la salida estándar, como `reset-password`, y se **entrega en persona o por un canal cifrado, nunca por chat en claro**. Auditoría con el sistema como actor y `request_id = cli:create-user`: `user.created` y `role.assigned`. **Segundo ADMIN:** `--role ADMIN --confirm`. El rol se reconoce por `system_key`, no por el nombre, así que renombrarlo no esquiva la confirmación. Sin `--confirm` el comando falla sin escribir nada. Con una base sin ADMIN activo también falla y remite a `create-admin`. Deja además `user.admin_created`, acción nueva de categoría `security` (amplía ADR-021). El 2FA es obligatorio sin código nuevo: `scopeFor` da `password_change` y después `mfa_enroll`, y un ADMIN no llega a `full` sin enrolar. `create-admin` no cambia y sigue negándose si hay un ADMIN no deshabilitado; solo se corrige su mensaje, que hoy dice que los siguientes se crean "desde la aplicación". Lo reemplaza la API de usuarios del HITO 3. Tests: crea y audita; la temporal vence; rechaza un rol inexistente, una sucursal ajena o un alcance inválido; **sin `--confirm` no asigna ADMIN, tampoco con el rol renombrado**; sin ADMIN previo remite a `create-admin`; el ADMIN nuevo pasa por cambio de contraseña y enrolamiento antes de `full`. | 0,75 – 1 |
| 7 | **Roles Vendedor y Almacenista por migración** (decidido el 2026-11-08) | Hoy existen solo en el seed de desarrollo. Una migración los crea, con alcance de sucursal, para cada organización existente, y `create-admin` los crea al crear una organización nueva. Se marcan **provisionales hasta E-28** con una columna `role.provisional` (ver decisión 3). Permisos mínimos para el piloto en una sola ubicación, que el admin puede editar después: **Vendedor**: `producto.ver`, `stock.ver`, `venta.crear`. **Almacenista**: `producto.ver`, `stock.ver`, `stock.reubicar`, `compra.recepcionar`. Quedan fuera los de transferencias (pospuestas) y `stock.ver_otras_sucursales` (una sola sucursal); se agregan cuando vuelvan esas funciones. Test: ADMIN conserva todo el catálogo y ninguno de los dos roles tiene `producto.ver_costo`, `margen.ver` ni `compra.registrar_costo`. | 0,5 |
| 8 | Nota en ADR-006 y `ESTADO.md` | Qué quedó, qué se movió y los dos roles provisionales. | 0,25 |
| | **Total** | | **5 – 6,5** |

La ruta urgente estimaba 0B.6 en 1,5–2,5 dp y 0B.7 en 1–1,5 dp, en total 2,5–4. Este recorte junta el guard de 0B.6 con el barrido de 0B.7, agrega `create-user` y los dos roles, y saca la API de usuarios y roles: queda en 5–6,5 dp, unos 2,5 dp más que la estimación, por los puntos nuevos.

**Cuándo empieza:** no se escribe código de 0B.6 hasta que el #15, 0B.4 y 0B.5 estén fusionados en `main` y el plan esté aprobado.

### Qué sale (y a dónde va)

| Sale | Va a | Qué se rompe mientras tanto |
|---|---|---|
| API de usuarios y roles (`/users`, `/roles`, asignaciones, invariante del último ADMIN) | HITO 3 (decidido el 2026-11-08) | Los empleados se crean con `create-user` (punto 6), solo desde el servidor. Cambiar el rol de un empleado o desactivarlo tampoco tiene API hasta el HITO 3: hasta entonces, `reset-password` para cortarle el acceso y un comando nuevo si hiciera falta, nunca editando la base a mano |
| `GET /audit-events` | HITO 3 (visor de auditoría) | La auditoría se lee con SQL (como dice el runbook de ADMIN bloqueado) |
| Filtrado real de campos en serializadores de productos, compras y ventas | HITOS 4–6, cada uno con su ruta | Nada: no hay campos todavía. El barrido (punto 4) obliga a hacerlo al agregarlos |

### Decisiones de 0B.6 (cerradas el 2026-11-08)

No queda ninguna abierta.

1. **Usuarios y roles:** API al HITO 3; `create-user` provisional y roles por migración (puntos 6 y 7).
2. **Ruta que no declara permiso:** la API **no arranca** y dice qué ruta es; además, un meta-test lo hace fallar en CI.
3. **Rutas sobre la cuenta propia:** `@Self()`, con esquema estricto y meta-test, sin excepciones (punto 1).
4. **Roles provisionales:** columna `role.provisional`, por migración, hasta E-28.
5. **`POST /auth/active-branch`:** recibe `branchCode`; 404 si el usuario no tiene asignada esa sucursal (punto 3).

### Alcance congelado del HITO 2 (2026-11-08)

Desde ahora, a 0B.6, 0B.9 y 0B.10 solo entra lo que cierre una **vulnerabilidad concreta**. Lo demás va a la lista "después del piloto" de `ESTADO.md`.

## 2. Mínimo de 0B.9 y 0B.10 para un staging expuesto

> **2026-11-08:** a pedido tuyo, la condición de `ESTADO.md` se enmienda en dos niveles: staging privado y exposición pública o con datos reales (ver el resumen al final). TLS pasó al nivel 1. El análisis de abajo es el que llevó a la enmienda.

### Lo que la condición de `ESTADO.md` exige, al pie de la letra

La condición tiene cuatro puntos:

1. #15 fusionado.
2. 0B.4 fusionado.
3. 0B.5 fusionado.
4. R-02 revisado con el 2FA en `main`, y las llaves del 2FA respaldadas aparte de la base, con el respaldo verificado.

**De 0B.9 no exige nada.** De 0B.10 exige solo una parte del punto 4: el respaldo verificado de las llaves.

| Pieza | Detalle | Esfuerzo |
|---|---|---|
| Respaldo de `MFA_ENCRYPTION_KEY` y `MFA_RECOVERY_HMAC_KEY` del staging, aparte de la base | Dónde se guarda, quién lo tiene y cómo se recupera, por escrito en `docs/runbooks/` | 0,25 |
| Verificación del respaldo | Un comando que, con las llaves restauradas, descifra el secreto de una cuenta de prueba y verifica un código de recuperación conocido. Se corre una vez y el resultado se anota en `ESTADO.md` | 0,25 – 0,5 |
| **Total exigido** | | **0,5 – 0,75** |

### Lo que recomiendo agregar a la condición (es una enmienda: necesita tu aprobación)

Al pie de la letra, la condición deja exponer un staging **sin HTTPS, sin CORS cerrado y con dependencias de desarrollo en la imagen**. Para un staging alcanzable desde internet, aunque tenga datos de prueba, propongo exigir además:

| Pieza | Por qué | Esfuerzo |
|---|---|---|
| **HSTS** (el TLS pasó al nivel 1) | Una cabecera en el proxy; va en el nivel 2 porque con un certificado interno de staging sería contraproducente | incluido en cabeceras |
| **Cabeceras básicas**: `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`; la **CSP completa** se puede dejar para cuando haya frontend real | Barato, y cierra el encuadre de la página | 0,25 |
| **CORS** limitado a `AUTH_ALLOWED_ORIGINS` | La variable ya existe y es obligatoria en producción (la usa el refresh), pero la API todavía no configura CORS con ella | 0,25 |
| **Imagen de la API sin dependencias de desarrollo** (multietapa). El usuario no root ya está (`USER node`) | Menos superficie si alguien entra al contenedor (F-3) | 0,25 – 0,5 |
| **Semáforo de verificación de contraseñas** (R-03) | Sin él, unos cientos de logins en paralelo agotan el pool de hilos con argon2 y tiran la API | 0,5 |
| `TRUST_PROXY` con la IP exacta del proxy del staging | Ya es obligatorio en `ESTADO.md`; solo hay que verificarlo al desplegar | — |
| **Total recomendado** | | **1,25 – 1,5** |

**Lo que no hace falta para un staging con datos de prueba:**

- **Backup de la base con restauración probada:** sí hace falta antes del piloto con datos reales (0B.10 completo).
- **Purga de `login_attempt` y `mfa_attempt` a 90 días:** no hace falta en el nivel 1; es condición del nivel 2, antes de cargar datos reales.
- **Rate limit global y `FSTWRN004`:** el rate limit de ráfagas del login ya existe.

### TLS en el staging privado: cómo se obtienen los certificados

El motivo de pasarlo al nivel 1 es funcional: `auth.controller.ts` emite la cookie de refresh con `secure: true` y prefijo `__Secure-`. Fuera de `localhost` el navegador la descarta sobre HTTP, y la sesión muere con el access token a los 10 minutos.

Un staging privado no puede usar la validación HTTP de Let's Encrypt, porque esta entra desde internet por los puertos 80 o 443 y sus IP no se publican para una lista permitida. Quedan tres caminos:

| Opción | Cómo | Necesita | Esfuerzo |
|---|---|---|---|
| **A. Let's Encrypt con desafío DNS-01** (recomendada) | Caddy pide el certificado de `staging.<dominio>` creando un registro TXT por la API del DNS. El registro A puede apuntar a una IP privada. Renovación automática y ningún puerto abierto | Un dominio y un DNS con API. **Token del DNS con alcance mínimo** (solo registros TXT de esa zona), fuera del repositorio. **Imagen de Caddy con el módulo DNS fijada por versión**, de Caddy y del módulo, ambas publicadas hace al menos 14 días | 0,5 – 0,75 |
| **B. CA interna de Caddy** (`tls internal`) | Caddy emite sus propios certificados; su raíz se instala en cada PC de prueba | Instalar y luego retirar la raíz en cada PC. Sin dominio | 0,25 – 0,5, más la instalación por PC |
| **C. Certificado de la VPN** | Si la VPN es Tailscale, `tailscale cert` entrega un certificado válido para el nombre `*.ts.net` | Haber elegido Tailscale como VPN | 0,25 – 0,5 |

**Recomiendo A** si el dominio está definido a tiempo: es igual a producción y no toca las PC. El dominio y el hosting son una decisión pendiente del dueño. **B y C siguen como alternativas:** si el dominio no llega, B permite avanzar, y C sirve si la VPN elegida es Tailscale. El proxy necesita además un Caddyfile propio para staging, porque el actual escucha en `:80`. El esfuerzo de la tabla lo incluye.

### Escaneo dinámico y prueba de penetración (nivel 2)

- **ZAP baseline** contra el entorno: 0,5 – 0,75 dp entre configurarlo, correrlo y revisar el resultado, más lo que haya que corregir. Es un escaneo pasivo: encuentra cabeceras y configuración, no fallos de permisos, y por eso no reemplaza a la prueba externa. La ruta urgente ya lo tenía en el HITO 7; aquí pasa a ser condición.
- **Fecha tope de la prueba externa:** 60 días corridos desde el primer día del piloto [SUPUESTO] y siempre antes de abrir otra sucursal. El acta del dueño se firma el primer día del piloto y escribe ese día la fecha tope de calendario.
- **Tests IDOR de 0B.6:** corren en el CI antes de abrir el piloto (condición del nivel 2).

### 0B.10: rol de base de datos de solo lectura

Un rol nuevo, junto a `app_owner` y `app_rw`, con solo `SELECT` sobre `audit_event` y sus credenciales aparte. Las consultas de los runbooks pasan a usarlo; hasta entonces van en una transacción `read only`. Esfuerzo: 0,25 dp, incluido en la fila de respaldos.

### Resumen de esfuerzo

Con la condición en dos niveles:

| Paquete | dp |
|---|---|
| 0B.6 recortado, con `create-user` (también para el segundo ADMIN), los dos roles y los meta-tests de `@Self()` | 5 – 6,5 |
| Respaldo verificado de las llaves del 2FA | 0,5 – 0,75 |
| TLS en el staging privado (opción A) | 0,5 – 0,75 |
| Prueba con lector de pantalla del login y el enrolamiento (W-36 del plan detallado). Quien hace la prueba: pendiente de asignar | 0,5 |
| **Nivel 1, staging privado (VPN o lista de IP, solo datos de prueba)** | **6,5 – 8,5** |
| HSTS, cabeceras, CORS, imagen multietapa, límite de R-03 | 1,25 – 1,5 |
| Respaldos de la base con restauración probada (0B.10 sin la purga) y rol de solo lectura | 1,25 – 2,25 |
| Purga de `login_attempt` y `mfa_attempt` a 90 días, con test | 0,25 – 0,5 |
| ZAP baseline | 0,5 – 0,75, más las correcciones |
| Prueba de penetración externa | La hace un tercero; el trabajo interno es preparar el entorno y corregir lo que encuentre, sin estimar hasta ver el alcance |
| **Nivel 2, exposición pública o datos reales, además del nivel 1** | **3,25 – 5**, más las correcciones y la prueba externa |

**Requisito explícito del nivel 1 (2026-11-11):** antes de exponer el staging privado, el login y el enrolamiento del 2FA se prueban con un lector de pantalla real (W-36 de `docs/plan-detallado-0b6-y-cascaron.md`). Lo que lee el lector en cada paso queda anotado. Cada fallo se corrige o queda como defecto con su tarea. **Quien hace la prueba: pendiente de asignar.**

Además, ningún entorno se puede exponer hasta que se fusionen el #15 y la rama `fase-0/0b-4`, que dependen de tu decisión. Este plan no toca ninguno de los dos.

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
| 1 | **Guard de permisos que deniega por defecto** (ADR-006 §4) | `PermissionGuard` global, después de `AuthGuard`. Cada ruta declara exactamente uno de estos: `@Public()`, `@Self()` (rutas sobre la cuenta propia: login, refresh, contraseña, sesiones, `me`, 2FA), o `@RequirePermission('clave')`. **Si una ruta no declara nada, la API no arranca** (se comprueba al iniciar), y además un meta-test lo hace fallar en CI. El alcance O/S de cada clave sale del catálogo de `packages/shared` (se le agrega la columna de alcance de ADR-006 §5). | 0,75 – 1 |
| 2 | **`PermissionService` completo** | Permisos efectivos cargados una vez por request (no una consulta por chequeo), con la sucursal activa de la sesión. Helper `requireInBranch(auth, clave, branchIdDelRecurso)`: **404** si el usuario no tiene el permiso en esa sucursal (ADR-006 §4), y **403** para permisos de organización. Test de que ADMIN tiene todo el catálogo (si no existe ya). | 0,5 – 0,75 |
| 3 | **Migrar las rutas existentes** | `password-reset` y `mfa-reset` pasan a `@RequirePermission('usuario.gestionar')`; se mantienen la regla "a un ADMIN solo lo resetea otro ADMIN" y el paso reciente. `active-branch` valida que la sucursal sea una asignada al usuario (404 si no). | 0,25 |
| 4 | **Barrido de campos `cost*` y `margin*`** | Hoy no hay campos sensibles; el barrido es la red que tiene que existir **antes del primer campo de costo** (HITO 4). Tres partes: (a) **estático**: genera el OpenAPI y falla si una propiedad de respuesta coincide con `/cost\|margin\|costo\|margen/i` en una ruta que no declara `@SensitiveFields('producto.ver_costo' \| 'margen.ver', [...campos])`; (b) **interceptor** que, sin el permiso, **quita** esos campos de la respuesta (no los manda nulos); (c) **dinámico**: un empleado sin `producto.ver_costo` ni `margen.ver` llama a todas las rutas GET con datos sembrados y el test recorre el JSON buscando esas claves. | 0,75 – 1 |
| 5 | **Tests IDOR** | Con una **segunda organización y una segunda sucursal** sembradas en el test: reset de contraseña y de 2FA de un usuario de otra organización → 404, igual que un id inexistente; `active-branch` a una sucursal no asignada → 404; un controlador **solo de test** con `@RequirePermission('stock.ver')` y `:branchId` comprueba el 404 entre sucursales para un vendedor de SC1 que pide SC2, y el 200 para ADMIN; ruta sin declaración → la API no arranca. | 0,5 – 0,75 |
| 6 | **Comando provisional `create-user`** (decidido el 2026-11-08) | `pnpm create-user -- --username <u> --full-name <n> --role <rol> [--branch <sucursal>] [--org <slug>]`. Asigna **un rol existente**: con alcance de sucursal exige `--branch`, y con alcance de organización la prohíbe. El usuario queda en `PENDING_PASSWORD_CHANGE` con **contraseña temporal con vencimiento** (`temporaryPasswordHours`, 72 h), que se imprime una sola vez por la salida estándar, como `reset-password`. Deja `user.created` en la auditoría, con el sistema como actor y `request_id = cli:create-user`. No asigna ADMIN: para eso está `create-admin`. Lo reemplaza la API de usuarios del HITO 3. Tests: crea y audita; la temporal vence; rechaza un rol inexistente, una sucursal ajena o una combinación de alcance inválida; el usuario entra y solo puede cambiar la contraseña. | 0,5 – 0,75 |
| 7 | **Roles Vendedor y Almacenista por migración** (decidido el 2026-11-08) | Hoy existen solo en el seed de desarrollo. Una migración los crea, con alcance de sucursal, para cada organización existente, y `create-admin` los crea al crear una organización nueva. Se marcan **provisionales hasta E-28** con una columna `role.provisional` (ver decisión 3). Permisos mínimos para el piloto en una sola ubicación, que el admin puede editar después: **Vendedor**: `producto.ver`, `stock.ver`, `venta.crear`. **Almacenista**: `producto.ver`, `stock.ver`, `stock.reubicar`, `compra.recepcionar`. Quedan fuera los de transferencias (pospuestas) y `stock.ver_otras_sucursales` (una sola sucursal); se agregan cuando vuelvan esas funciones. Test: ADMIN conserva todo el catálogo y ninguno de los dos roles tiene `producto.ver_costo`, `margen.ver` ni `compra.registrar_costo`. | 0,5 |
| 8 | Nota en ADR-006 y `ESTADO.md` | Qué quedó, qué se movió y los dos roles provisionales. | 0,25 |
| | **Total** | | **4 – 5,25** |

La ruta urgente estimaba 0B.6 en 1,5–2,5 dp y 0B.7 en 1–1,5 dp, en total 2,5–4. Este recorte junta el guard de 0B.6 con el barrido de 0B.7, agrega `create-user` y los dos roles, y saca la API de usuarios y roles: queda en 4–5,25 dp, unos 1–1,5 dp más que la estimación, por los dos puntos nuevos.

**Cuándo empieza:** no se escribe código de 0B.6 hasta que el #15, 0B.4 y 0B.5 estén fusionados en `main` y el plan esté aprobado.

### Qué sale (y a dónde va)

| Sale | Va a | Qué se rompe mientras tanto |
|---|---|---|
| API de usuarios y roles (`/users`, `/roles`, asignaciones, invariante del último ADMIN) | HITO 3 (decidido el 2026-11-08) | Los empleados se crean con `create-user` (punto 6), solo desde el servidor. Cambiar el rol de un empleado o desactivarlo tampoco tiene API hasta el HITO 3: hasta entonces, `reset-password` para cortarle el acceso y un comando nuevo si hiciera falta, nunca editando la base a mano |
| `GET /audit-events` | HITO 3 (visor de auditoría) | La auditoría se lee con SQL (como dice el runbook de ADMIN bloqueado) |
| Filtrado real de campos en serializadores de productos, compras y ventas | HITOS 4–6, cada uno con su ruta | Nada: no hay campos todavía. El barrido (punto 4) obliga a hacerlo al agregarlos |

### Decisiones abiertas para 0B.6

La de usuarios y roles ya está tomada (puntos 6 y 7). Quedan dos de las que mencioné, más una que trae el punto 7:

1. **Qué pasa con una ruta que no declara permiso.**
   - Opción A: la API **no arranca** y dice qué ruta es; además, un meta-test lo hace fallar en CI.
   - Opción B: la ruta responde 403 y se registra un error.
   - **Recomiendo A.** Con B, una ruta olvidada se descubre en producción, y un 403 es fácil de confundir con un permiso mal asignado. Con A, el error aparece antes de desplegar.
2. **Cómo se marcan las rutas sobre la cuenta propia** (login, refresh, contraseña, sesiones, `me`, 2FA).
   - Opción A: un decorador propio, `@Self()`, que exige sesión y no exige permiso.
   - Opción B: un permiso más en el catálogo (por ejemplo `cuenta.propia`) que tienen todos los roles.
   - **Recomiendo A.** Con B, quitarle ese permiso a un rol por error deja a sus usuarios sin poder cambiar la contraseña ni cerrar sesión, y el catálogo de ADR-006 suma una clave que no protege nada.
3. **Cómo se marca "provisional hasta E-28"** en Vendedor y Almacenista.
   - Opción A: una columna `role.provisional` (booleana, por migración), que la UI del HITO 3 muestra.
   - Opción B: solo la descripción del rol.
   - **Recomiendo A.** La descripción se puede editar y se pierde; la columna se puede consultar y quitar cuando E-28 se cierre.

## 2. Mínimo de 0B.9 y 0B.10 para un staging expuesto

> **2026-11-08:** a pedido tuyo, la condición de `ESTADO.md` se enmienda en dos niveles: staging privado y exposición pública o con datos reales (ver el resumen al final). El análisis de abajo es el que llevó a la enmienda.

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
| **HTTPS en el proxy** con redirección y **HSTS** | El Caddyfile actual escucha en `:80`, sin TLS ni cabeceras (su comentario dice que llegaban en 0B.4 y no llegaron); sin HTTPS, la contraseña y los tokens viajan en claro | 0,25 |
| **Cabeceras básicas**: `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`; la **CSP completa** se puede dejar para cuando haya frontend real | Barato, y cierra el encuadre de la página | 0,25 |
| **CORS** limitado a `AUTH_ALLOWED_ORIGINS` | La variable ya existe y es obligatoria en producción (la usa el refresh), pero la API todavía no configura CORS con ella | 0,25 |
| **Imagen de la API sin dependencias de desarrollo** (multietapa). El usuario no root ya está (`USER node`) | Menos superficie si alguien entra al contenedor (F-3) | 0,25 – 0,5 |
| **Semáforo de verificación de contraseñas** (R-03) | Sin él, unos cientos de logins en paralelo agotan el pool de hilos con argon2 y tiran la API | 0,5 |
| `TRUST_PROXY` con la IP exacta del proxy del staging | Ya es obligatorio en `ESTADO.md`; solo hay que verificarlo al desplegar | — |
| **Total recomendado** | | **1,5 – 1,75** |

**Lo que no hace falta para un staging con datos de prueba:**

- **Backup de la base con restauración probada:** sí hace falta antes del piloto con datos reales (0B.10 completo).
- **Purga de `login_attempt` y `mfa_attempt` a 90 días:** un staging de pocas semanas no llega a ese volumen.
- **Rate limit global y `FSTWRN004`:** el rate limit de ráfagas del login ya existe.

### Resumen de esfuerzo

Con la condición en dos niveles:

| Paquete | dp |
|---|---|
| 0B.6 recortado, con `create-user` y los dos roles | 4 – 5,25 |
| Respaldo verificado de las llaves del 2FA | 0,5 – 0,75 |
| **Nivel 1, staging privado (VPN o lista de IP, solo datos de prueba)** | **4,5 – 6** |
| HTTPS con HSTS, cabeceras, CORS, imagen multietapa, límite de R-03 | 1,5 – 1,75 |
| Respaldos de la base con restauración probada (0B.10 sin la purga) | 1 – 2 |
| Prueba de penetración | La hace un tercero; el trabajo interno es preparar el entorno y corregir lo que encuentre, sin estimar hasta ver el alcance |
| **Nivel 2, exposición pública o datos reales, además del nivel 1** | **2,5 – 3,75**, más la prueba de penetración |

Además, el staging no se puede exponer hasta que se fusionen el #15 y la rama `fase-0/0b-4`, que dependen de tu decisión. Este plan no toca ninguno de los dos.

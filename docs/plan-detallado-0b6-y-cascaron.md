# Plan detallado: 0B.6 y cascarón web

Sin código. Detalla `docs/plan-0b6-y-staging.md` §1 y `docs/plan-cascaron-web.md`, sin agregar alcance. Cada tarea cabe en **medio día o menos** (0,5 días-persona, dp) y termina en algo que se puede comprobar.

**Condición para empezar:** 0B.5 fusionado en `main` y este plan aprobado.

**Regla de trabajo:** una tarea, un commit, con sus tests en verde. Una tarea que supere el tope se parte antes de seguir. A 0B.6 solo entra lo que cierre una vulnerabilidad concreta (alcance congelado del HITO 2).

## 1. 0B.6

### Guard de permisos

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-01 | Columna de alcance organización o sucursal en el catálogo de permisos de `packages/shared` | Un test falla si una clave no declara alcance | — | 0,25 |
| B6-02 | Decoradores `@Public()`, `@Self()` y `@RequirePermission('clave')` | Una ruta con dos declaraciones falla al leer sus metadatos | B6-01 | 0,25 |
| B6-03 | `PermissionGuard` global después de `AuthGuard` | Deniega sin permiso; `@Self()` exige sesión, no permiso, y `@AllowScopes` se sigue comprobando | B6-02 | 0,5 |
| B6-04 | Comprobación al iniciar | Una ruta sin declaración impide arrancar la API y el error dice cuál es | B6-03 | 0,25 |
| B6-05 | Declarar todas las rutas existentes | La API arranca y la lista de rutas queda en la descripción del commit | B6-04 | 0,25 |
| B6-06 | Esquema estricto de body y query en cada handler `@Self()` | Un campo desconocido da 422 en todos | B6-05 | 0,25 |
| B6-07 | Meta-test de `@Self()` | Falla con parámetro de ruta, esquema ausente o no estricto, campo UUID, o nombre con `id`, `user`, `session`, `account`, `target` u `owner`, por palabras y a cualquier profundidad; `valid` no se marca | B6-06 | 0,5 |

### `PermissionService`

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-08 | Permisos efectivos cargados una vez por request, con la sucursal activa | Un test cuenta una sola consulta con varios chequeos | B6-03 | 0,5 |
| B6-09 | `requireInBranch(auth, clave, branchIdDelRecurso)` | 404 sin el permiso en esa sucursal, 403 en permisos de organización; ADMIN tiene todo el catálogo | B6-08 | 0,25 |

### Migrar rutas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-10 | `password-reset` y `mfa-reset` con `@RequirePermission('usuario.gestionar')` | Siguen valiendo "a un ADMIN solo lo resetea otro ADMIN" y el paso reciente | B6-09 | 0,25 |
| B6-11 | `POST /auth/active-branch` recibe `branchCode` | 404 igual para sucursal no asignada e inexistente; OpenAPI actualizado | B6-06 | 0,25 |

### Barrido de costos y márgenes

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-12 | `@SensitiveFields` e interceptor | Sin el permiso, los campos no se envían; no llegan nulos | B6-09 | 0,5 |
| B6-13 | Barrido estático sobre el OpenAPI | Falla con `cost`, `margin`, `costo` o `margen` en una ruta sin `@SensitiveFields`, probado con una ruta solo de test | B6-12 | 0,25 |
| B6-14 | Barrido dinámico de rutas GET | Un empleado sin `producto.ver_costo` ni `margen.ver` no recibe esas claves; probado con una ruta solo de test, porque aún no hay campos reales | B6-12 | 0,25 |

### Tests IDOR

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-15 | Datos con segunda organización y segunda sucursal; controlador solo de test con `stock.ver` y `:branchId` | El controlador no existe fuera de los tests | B6-09 | 0,25 |
| B6-16 | Reset de otra organización, sucursal no asignada, vendedor de SC1 pidiendo SC2 | 404 igual que un id inexistente; 200 para ADMIN | B6-10, B6-11, B6-15 | 0,5 |
| B6-17 | Cada ruta `@Self()` con `userId`, `targetId` o `sessionId` ajenos | 422, y la contraseña, las sesiones y el 2FA de la otra cuenta no cambian | B6-07, B6-15 | 0,25 |

### `create-user` y roles

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-18 | Comando: argumentos, alcance del rol, temporal de 72 h y auditoría | Crea en `PENDING_PASSWORD_CHANGE`, imprime la temporal una vez y deja `user.created` y `role.assigned` | B6-01 | 0,5 |
| B6-19 | Segundo ADMIN con `--confirm`, por `system_key`; `user.admin_created` (amplía ADR-021); corregir el mensaje de `create-admin` | Sin `--confirm` no escribe nada, tampoco con el rol renombrado | B6-18 | 0,25 |
| B6-20 | Casos restantes | Temporal vencida; rol, sucursal o alcance inválidos; sin ADMIN previo remite a `create-admin`; el ADMIN nuevo pasa por cambio y enrolamiento | B6-19 | 0,25 |
| B6-21 | Migración: `role.provisional`, Vendedor y Almacenista por organización | Ninguno de los dos tiene `producto.ver_costo`, `margen.ver` ni `compra.registrar_costo` | B6-01 | 0,25 |
| B6-22 | `create-admin` crea los dos roles en una organización nueva | Test con organización nueva | B6-21 | 0,25 |

### Cierre

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| B6-23 | Nota en ADR-006 y `ESTADO.md` | Dice qué quedó, qué se movió y qué roles son provisionales | Todas | 0,25 |

**Suma de topes: 7,25 dp.** La estimación vigente es 5 – 6,5 dp. El exceso viene de redondear cada tarea hacia arriba; no ajusté ninguna de las dos cifras.

## 2. Cascarón web

### Preparación

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-01 | Comprobar la cookie `__Secure-` en `http://localhost` y `AUTH_ALLOWED_ORIGINS` con el origen de Vite | Resultado anotado; si falla, se define HTTPS local | — | 0,25 |
| W-02 | Decidir librería de QR y fijar router, cliente de datos y validación | Versiones exactas y publicadas hace al menos 14 días | — | 0,25 |
| W-03 | Estructura de carpetas y tests de `apps/web` | Un test de ejemplo corre en CI | W-02 | 0,25 |

### Sistema de diseño

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-04 | Tokens de color semántico y tipografía | Contraste AA comprobado | W-03 | 0,5 |
| W-05 | Tokens de espacio, radio y movimiento | 200 ms o menos; respeta `prefers-reduced-motion` | W-03 | 0,25 |
| W-06 | CSS base, foco visible, es-BO | El foco se ve en todo elemento interactivo | W-04 | 0,25 |
| W-07 | Botón y campo con error | El error se anuncia a lectores de pantalla | W-06 | 0,5 |
| W-08 | Formulario y aviso | Envío por teclado | W-07 | 0,25 |
| W-09 | Tarjeta y diálogo | El foco queda dentro del diálogo y vuelve al cerrar | W-06 | 0,5 |
| W-10 | Cuenta regresiva | Test con tiempo simulado | W-06 | 0,25 |

### Cliente y sesión

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-11 | Cliente de API y errores normalizados | 401, 422 y 429 con `Retry-After` llegan con forma única | W-03 | 0,5 |
| W-12 | Access token solo en memoria | Ningún dato de sesión en almacenamiento persistente | W-11 | 0,25 |
| W-13 | Selección de pantalla por `scope` | Test de los cuatro alcances | W-12 | 0,25 |
| W-14 | Rutas y guardias | Cada alcance solo entra a su pantalla | W-13 | 0,5 |
| W-15 | Refresh al abrir o recargar | La sesión se recupera tras recargar | W-12 | 0,25 |
| W-16 | Ante 401, un refresh y un reintento | Si falla, vuelve al login | W-15 | 0,25 |
| W-17 | Errores `MFA_FAILED` y `MFA_ATTEMPTS_EXCEEDED` | El segundo vuelve al login | W-14 | 0,25 |

### Refresh entre pestañas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-18 | Web Locks, con comprobación dentro del lock de si otra pestaña ya renovó | Un solo refresh a la vez | W-16 | 0,5 |
| W-19 | BroadcastChannel para token y cierre de sesión | Salir en una pestaña cierra la otra | W-18 | 0,25 |
| W-20 | Sin Web Locks: no refresca en paralelo y pide volver a entrar; test de dos pestañas | Dos pestañas con el token vencido hacen un solo refresh | W-19 | 0,25 |

### Pantallas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-21 | Login | Entra y dirige según `scope` | W-08, W-14 | 0,25 |
| W-22 | Login: 401 genérico y 429 con cuenta regresiva | No revela si la cuenta existe | W-10, W-21 | 0,25 |
| W-23 | Cambio de contraseña | Avanza al siguiente alcance | W-08, W-14 | 0,25 |
| W-24 | Cambio de contraseña: 422 con sus motivos | Muestra cada motivo | W-23 | 0,25 |
| W-25 | Enrolamiento: QR y clave | La clave no se guarda ni se registra | W-02, W-09, W-14 | 0,5 |
| W-26 | Confirmación y códigos mostrados una sola vez | Al volver no se pueden ver | W-25 | 0,25 |
| W-27 | Verificación con TOTP o código de recuperación | Los dos entran; los errores se muestran | W-17 | 0,5 |
| W-28 | Inicio vacío con `me` y salir | Salir revoca la sesión | W-14 | 0,25 |

### Pruebas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-29 | E2E contra la API real: preparación | Corre en CI | W-28 | 0,5 |
| W-30 | E2E: login, cambio, enrolamiento y entrada | Pasa completo | W-22, W-24, W-26, W-29 | 0,5 |
| W-31 | E2E: 2FA incorrecto, 429, códigos, salir entre pestañas | Pasa completo | W-20, W-27, W-29 | 0,5 |
| W-32 | axe y recorrido por teclado | Sin fallos AA | W-30 | 0,25 |
| W-33 | Test de que no hay tokens en almacenamiento persistente | Falla si aparece uno | W-30 | 0,25 |

**Suma de topes: 11 dp**, el extremo alto de la estimación vigente de 7 – 11 dp. Las estimaciones no están medidas.

## 3. Orden y decisiones

0B.6 y el cascarón no dependen entre sí: el cascarón usa rutas de 0B.4 y 0B.5, y `active-branch`, la única que 0B.6 cambia de contrato, no está en su alcance. Pueden avanzar en paralelo si quien revisa puede con los dos.

**Falta decidir:** la librería de QR (W-02). Recomiendo usar una, porque escribir la clave a mano en el mostrador es propenso a errores.

**Corrección a `docs/plan-cascaron-web.md`:** ya no es cierto que `main` tenga el prototipo; lo quitó el #21.

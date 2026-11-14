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
| W-38 | Corregir `broadcast()` en `tab-sync.ts`: un solo canal reutilizado, y distinguir el eco propio del aviso de otra pestaña | La pestaña que avisa no adopta su propio aviso y sí adopta el de otra. Un test unitario que falla con el código de hoy. Con la corrección, el E2E de W-30 protege los dos `setAccessToken`: quitar el del enrolamiento o el del cambio de contraseña lo hace fallar, comprobado con esas dos mutaciones. Va antes del bloque 11 | W-19, W-30 | 0,25 |

### Pantallas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-21 | Login | Entra y dirige según `scope`. Si el navegador no tiene Web Locks, explica que por eso se pide iniciar sesión cada vez que se abre o recarga la página, o vence el token (W-20) | W-08, W-14 | 0,25 |
| W-22 | Login: 401 genérico y 429 con cuenta regresiva | No revela si la cuenta existe | W-10, W-21 | 0,25 |
| W-23 | Cambio de contraseña | Avanza al siguiente alcance | W-08, W-14 | 0,25 |
| W-24 | Cambio de contraseña: 422 con sus motivos | Muestra cada motivo | W-23 | 0,25 |
| W-25 | Enrolamiento: QR y clave | La clave no se guarda ni se registra. Usa el diálogo, y su foco se prueba en un navegador real: mientras está abierto ningún control de la página lo recibe, y al cerrar vuelve al botón que lo abrió. Con `<dialog>` nativo, Tab desde el último control saca el foco al navegador; eso se acepta (ADR-030). **Escaneo con un teléfono real (2026-11-14):** una app autenticadora leyó el QR de `/enrolar-2fa` en `http://localhost:5173`, con el admin ficticio del seed y la API real. Resultado informado por quien revisa: “Lo leyó bien”. **Sin observar:** si el código de 6 dígitos de la app fue aceptado al activar y si se vieron los códigos de recuperación. El enrolamiento lo terminó quien revisa en su navegador, y el entorno se desmontó sin revisar el registro de la API. [PENDIENTE: lo completa quien probó.] | W-02, W-09, W-14 | 0,5 |
| W-26 | Confirmación y códigos mostrados una sola vez | Al volver no se pueden ver | W-25 | 0,25 |
| W-27 | Verificación con TOTP o código de recuperación | Los dos entran; los errores se muestran | W-17 | 0,5 |
| W-28 | Inicio vacío con `me` y salir | Salir revoca la sesión | W-14 | 0,25 |

### Pruebas

| ID | Tarea | Hecho cuando | Depende de | Tope (dp) |
|---|---|---|---|---|
| W-29 | E2E contra la API real: preparación | Corre en CI | W-28 | 0,5 |
| W-30 | E2E: login, cambio, enrolamiento y entrada | Pasa completo | W-22, W-24, W-26, W-29 | 0,5 |
| W-31 | E2E: 2FA incorrecto, 429, códigos, salir entre pestañas | Pasa completo | W-20, W-27, W-29 | 0,5 |
| W-32 | axe y recorrido por teclado | Sin fallos AA. El foco del diálogo se prueba en un navegador real, en CI: con el diálogo abierto ningún control de la página lo recibe, aunque salga al navegador (ADR-030), y vuelve al cerrar. W-25 usa el diálogo, así que no hace falta una prueba aparte | W-30 | 0,25 |
| W-33 | Test de que no hay tokens en almacenamiento persistente | Falla si aparece uno | W-30 | 0,25 |
| W-34 | Bloquear el desplazamiento de la página de fondo con el diálogo abierto | Con el diálogo abierto, ni la rueda ni Av Pág mueven la página, comprobado en un navegador real en CI | W-09, W-29 | 0,25 |
| W-35 | Atrás después de iniciar sesión se queda en Inicio | Decidido por quien revisa (2026-11-11): tras iniciar sesión, Atrás no vuelve a `/entrar` ni sale de la app; se queda en Inicio. Comprobado en un navegador real en CI. En ningún caso Atrás vuelve a mostrar la clave ni los códigos | W-14, W-29 | 0,25 |
| W-36 | Prueba con lector de pantalla del login y el enrolamiento | **Fuera de los bloques del cascarón: es requisito explícito de la puerta del staging de nivel 1** (`docs/plan-0b6-y-staging.md`). **Quien hace la prueba: pendiente de asignar.** Se hace con NVDA en Windows y el navegador del mostrador [SUPUESTO]. En el login, el lector lee cada campo con su etiqueta, anuncia el error del 401 y anuncia la cuenta regresiva del 429 sin repetirla cada segundo. En el enrolamiento, lee el título del QR, el botón "No puedo escanear el código", el diálogo con su título y la clave, la lista de códigos con su cantidad y "Ya los guardé". Lo que lee cada paso queda anotado. Cada fallo se corrige, o queda como defecto con su tarea, antes de exponer el staging | W-22, W-26 | 0,5 |
| W-37 | Completar el test de registros del enrolamiento | El test 16 de `apps/api/src/modules/auth/mfa.int.test.ts` ya captura los registros en nivel `debug`, que incluye `info`, durante el enrolamiento, la confirmación y las dos entradas. Ya falla si aparece la clave en hex, base64 o base32, o un código de recuperación. W-37 le agrega la URI `otpauth://` y la clave en grupos de 4, y comprueba con una mutación que falla si se registra el cuerpo de la respuesta del enrolamiento | API de enrolamiento (0B.5) | 0,25 |
| W-39 | Subir el informe y las trazas de Playwright como artefacto de CI | Con un E2E que falla, la corrida de CI deja descargables el informe HTML y la traza del test fallido. La acción de subida va fijada por SHA, como las demás. Las trazas se guardan solo al fallar y con retención corta, porque contienen lo que se escribió en los campos: la temporal, la clave y los códigos, ficticios y de una base desechable | W-29 | 0,25 |

**Suma de topes: 12,25 dp.** Son 11 dp originales más W-34, W-35, W-37, W-38 y W-39, y quedan 1,25 dp por encima del extremo alto de la estimación vigente de 7 – 11 dp. Esa estimación no se cambió. Las estimaciones no están medidas.

**Defecto pendiente (W-34):** el diálogo de W-09 usa `<dialog>` con `showModal()`, que no bloquea el desplazamiento de fondo. Comprobado en Chromium 152 sobre una página de 4.000 px con un `<dialog>` modal: la rueda sobre el fondo la movió 500 px y Av Pág 672 px. No afecta al foco, y solo se nota en páginas más altas que la ventana. Va en el bloque 11 porque ahí ya existe Playwright para comprobarlo en CI.

**Defecto pendiente (W-35):** en la prueba real del bloque 8 (PR #44), Atrás sacó de la app. Las redirecciones de la guardia entre `/entrar`, `/cambiar-contrasena`, `/enrolar-2fa` e Inicio reemplazan la entrada del historial en vez de añadir una. Después de enrolar, Atrás llevó a la página anterior a la app. No expuso la clave ni los códigos: al volver a `/enrolar-2fa` por la URL, dentro de la app y recargando, no se ven. Decisión de quien revisa (2026-11-11): tras iniciar sesión, Atrás no vuelve a `/entrar` ni sale de la app; se queda en Inicio. Va en el bloque 11, con Playwright.

**Defecto corregido (W-38, PR #47 y #49):** en el bloque 10 (PR #46), dos mutaciones no hicieron fallar el E2E de W-30: quitar `setAccessToken` en el enrolamiento y en el cambio de contraseña. `broadcast()` abre un `BroadcastChannel` nuevo para cada aviso, y la pestaña escucha con otra instancia. Un `BroadcastChannel` recibe los mensajes de cualquier otra instancia del mismo origen, también de la misma pestaña (comprobado en Node). Por eso la pestaña adopta su propio aviso de renovación, y ese eco reemplaza al `setAccessToken` quitado. Hoy no tiene efecto visible, porque el token es el mismo. Riesgo: si la pestaña obtiene un token más nuevo antes de procesar su eco, el eco lo pisa con el viejo. Se corrigió en el bloque 10b: cada pestaña usa un solo canal y cada aviso lleva su id. Con la corrección, las dos mutaciones de `setAccessToken` hacen fallar el E2E de W-30 (comprobado en local contra la API real, 2026-11-14), y un test con entrega diferida reproduce el eco del token viejo: fallaba con el código anterior y pasa ahora.

**Aviso entre pestañas de versiones distintas (desde W-38):** cada aviso lleva el campo `from` con el id de la pestaña, y una pestaña nueva descarta los avisos que no lo traen. Durante un despliegue, una pestaña abierta con la versión anterior y otra con la nueva no quedan sincronizadas en un sentido: la nueva ignora los avisos de la vieja, y la vieja sí acepta los de la nueva, porque su validación descarta el campo que no conoce. Se comprobó con zod 4.6.6 y los dos esquemas: el viejo acepta los avisos nuevos y el nuevo rechaza los viejos. Consecuencia esperada: si la pestaña vieja sale, la nueva no se cierra en el momento; recién al siguiente pedido recibe 401, el refresh falla y vuelve al login. Si la vieja renueva, la nueva no adopta el token y lo renueva por su cuenta cuando le hace falta. Se resuelve al recargar. El comportamiento con dos pestañas de versiones distintas no está probado, y no hay tarea: queda a decisión de quien revisa si se acepta así o se agrega una.

**Sin probar con lector de pantalla:** hasta el bloque 8, ninguna prueba usó un lector de pantalla real. Están sin comprobar el título del QR, el diálogo de la clave, la lista de códigos, los avisos de error y la cuenta regresiva. Los tests comprueban atributos, y axe (W-32) tampoco reemplaza esa prueba. Ninguna tarea la cubre todavía.

### Bloques y puertas de verificación

Cada bloque es un PR en borrador. Un bloque empieza cuando el anterior está fusionado en `main`. La división respeta las dependencias de las tablas anteriores. Las tareas agregadas después de definirla son W-34, W-35, W-37, W-38 y W-39. W-36 está en la tabla, pero es requisito del staging de nivel 1 y no entra en ningún bloque.

**Línea revisable:** cada línea añadida o quitada, con tests incluidos, sin contar `pnpm-lock.yaml` ni imágenes.

**Tope de 600 líneas:** antes de confirmar una tarea se suma el bloque hasta ese punto. Si con ella pasa de 600, esa tarea y las siguientes van a un bloque nuevo, con su parte de la puerta.

**PR en borrador desde la primera tarea:** el PR en borrador se abre con la primera tarea del bloque, para tener CI automático.

**Partir antes de sacarlo del borrador:** si el bloque supera 600 líneas revisables, se parte antes de sacarlo del borrador. Las últimas tareas pasan a un bloque nuevo, con su parte de la puerta.

**Puerta común a todos los bloques:**

- Cada tarea cumple su "Hecho cuando", en un commit propio con CI verde.
- Tests por tarea. Quien entrega comprueba que el test principal de la tarea falla al romper lo que protege.
- Solo datos ficticios y etiquetados, y nada de catálogo real.
- El PR trae tabla de grupos, capturas y lo que no se pudo verificar.
- Toda dependencia nueva llega con versión exacta, 14 días publicada y motivo.

**Cómo se ve lo que aún no tiene pantalla:** las capturas de componentes salen de una página temporal sin versionar, igual que la prueba de W-01.

**API real antes de W-29:** las comprobaciones contra la API hasta el bloque 9 se hacen a mano, en local, con una base desechable y los usuarios ficticios del seed. El resultado se anota en el PR. Pasan a CI en los bloques 10 y 11.

| Bloque | Tareas que lo cierran | Líneas | Se debe poder probar | Se debe poder ver |
|---|---|---|---|---|
| **1. Preparación** (PR #24) | W-01 a W-03 | 164 medidas | Test de ejemplo en CI; `--frozen-lockfile`, `pnpm audit` y osv-scanner con las versiones fijadas | Resultado de W-01 por navegador; pantalla provisional |
| **2. Tokens y controles** | W-04 a W-07 | ~320 → 513 medidas (PR #25) | Contraste AA calculado para cada par de tokens de texto y fondo; ninguna transición supera 200 ms y `prefers-reduced-motion` las anula; el error del campo se anuncia a lectores de pantalla | Botón en sus estados; campo con error; foco visible al recorrer con Tab |
| **3. Formulario, diálogo y cuenta regresiva** | W-08 a W-10 | ~340 → 541 medidas (PR #30) | Envío del formulario con teclado; el foco queda dentro del diálogo y vuelve al cerrar; cuenta regresiva con tiempo simulado hasta cero | Formulario con aviso; diálogo abierto; cuenta regresiva en curso |
| **4a. Cliente de API** | W-11, W-12 | ~392 | 401, 422 y 429 con `Retry-After` llegan con forma única; ningún dato de sesión en almacenamiento persistente | Sin pantalla nueva: almacenamiento del navegador en una página temporal |
| **4b. Alcances y rutas** | W-13, W-14 | ~392 | Test de los cuatro alcances; entrar por URL a la pantalla de otro alcance no la muestra | Pantalla de relleno por cada alcance y la redirección |
| **5. Sesión** | W-15 a W-17 | ~280 → ~448 | La sesión se recupera al recargar contra la API real; ante 401, un refresh y un reintento; si falla, vuelve al login; `MFA_FAILED` se muestra y `MFA_ATTEMPTS_EXCEEDED` vuelve al login | Registro de red: un solo `POST /refresh` al recargar |
| **6a. Un solo refresh** | W-18 | ~336 | Dos pestañas con el token vencido hacen un solo refresh y la sesión sigue activa | Registro de red de dos pestañas reales contra la API real |
| **6b. Avisos entre pestañas** | W-19, W-20 | ~336 | Salir en una cierra la otra; sin Web Locks no refresca en paralelo y pide volver a entrar | Registro de red de dos pestañas reales contra la API real |
| **7a. Login** | W-21, W-22 | ~440 | Entra y dirige según `scope`; sin Web Locks explica por qué se pide iniciar sesión; el mensaje es el mismo con usuario inexistente y con contraseña incorrecta; 429 con cuenta regresiva | Login, error, cuenta regresiva |
| **7b. Cambio de contraseña** | W-23, W-24 | ~440 | El cambio avanza al siguiente alcance; 422 muestra cada motivo | Cambio con sus motivos |
| **8. Enrolamiento del 2FA** | W-25 a W-26 | ~370 → 439 medidas (PR #44) | Una app autenticadora lee el QR y su código confirma el enrolamiento; la clave no aparece en almacenamiento, logs ni URL; dibujar el QR no hace peticiones de red; al volver, los códigos no se pueden ver; el foco del diálogo se prueba en un navegador real: con el diálogo abierto ningún control de la página lo recibe, y al cerrar vuelve al botón que lo abrió. Con `<dialog>` nativo, el foco sale al navegador (ADR-030). Lectura del QR con un teléfono real: hecha el 2026-11-14, “Lo leyó bien”. Falta anotar si el código confirmó el enrolamiento y si se vieron los códigos de recuperación (ver W-25) | QR, clave y códigos, **tapados en la captura** aunque sean ficticios |
| **9. Verificación e inicio** | W-27 a W-28 | ~340 → ~544 | Entra con TOTP y con código de recuperación; errores visibles; salir revoca la sesión y el refresh anterior da 401 | Verificación con error; inicio vacío con `me` |
| **10. E2E: camino completo** | W-29 a W-30 | ~300 → 245 medidas (PR #46) | Corre en CI contra la API real: login, cambio de contraseña, enrolamiento y entrada | Informe de la corrida de CI |
| **10b. Eco de avisos entre pestañas** | W-38 | ~40 → ~56 (techo ~64), con factor de corrección 3 serían ~120 → 128 medidas (102 en PR #47 y 26 en PR #49) | Un test unitario que hoy falla: la pestaña que avisa no adopta su propio aviso y sí el de otra. En CI, el E2E de W-30 falla al quitar cualquiera de los dos `setAccessToken` | Sin pantalla nueva: resultado de las dos mutaciones |
| **11. E2E y accesibilidad** (en vigilancia) | W-31 a W-35, W-37 y W-39 | ~375 → ~589 (techo ~656), con W-34 y W-35 como correcciones a factor 3; ver "Decisión de quien revisa (2026-11-14)" | En CI: 2FA incorrecto, 429, códigos y salir entre pestañas; axe sin fallos AA; recorrido por teclado; el foco del diálogo en un navegador real: ningún control de la página lo recibe y vuelve al cerrar; la página de fondo no se desplaza con el diálogo abierto; tras iniciar sesión, Atrás se queda en Inicio; el test de almacenamiento falla si se guarda un token; el test de registros falla si aparece la clave, la URI o un código (W-37); con un E2E que falla, el informe y la traza quedan como artefacto de CI (W-39) | Informe de axe y de la corrida de CI. **Cierra el cascarón** |

Están medidos los bloques 1 a 10b. La tabla anota la medida de 1, 2, 3, 8 y 10, y la de los demás está en su PR y en "Factor recalculado con los bloques medidos". Las líneas del bloque 11 son [estimación, sin medir]. El bloque 6 conviene revisarlo solo porque un error ahí cierra la sesión del usuario (ADR-005).

#### Recálculo de estimaciones (2026-11-09)

Los bloques 2 y 3 midieron 1,60 y 1,59 veces lo estimado. Primero se aplicó 1,5, y después quien revisa fijó 1,6. La columna "Antes" es la estimación original. **Desde el 2026-11-11 el factor central es 1,4 y 1,6 queda como techo** (ver "Factor recalculado con los bloques medidos"). Esta tabla es registro y no se recalculó.

| Bloque | Antes | ×1,5 | ×1,6 (vigente) | ¿Pasa de 600 con 1,6? |
|---|---|---|---|---|
| 4. Cliente y rutas | ~490 | ~735 | ~784 | **Sí** |
| 5. Sesión | ~280 | ~420 | ~448 | No |
| 6. Refresh entre pestañas | ~420 | ~630 | ~672 | **Sí** |
| 7. Login y cambio de contraseña | ~550 | ~825 | ~880 | **Sí** |
| 8. Enrolamiento del 2FA (en vigilancia) | ~370 | ~555 | ~592 | No, por 8 líneas |
| 9. Verificación e inicio | ~340 | ~510 | ~544 | No |
| 10. E2E: camino completo | ~300 | ~450 | ~480 | No |
| 11. E2E y accesibilidad | ~310 | ~465, y ~495 con W-34 | ~496, y ~528 con W-34 | No |
| **Total** | **~3.060** | **~4.590, y ~4.620 con W-34** | **~4.896, y ~4.928 con W-34** | 3 de 8 |

W-34 se estimó en ~20 líneas, que con el factor vigente son ~32. W-35 se estima igual, ~20 y ~32. La tabla de arriba no incluye W-35 a W-37.

#### Bloque 11 recalculado (2026-11-11)

Con factor 1,6. Primero se estimó W-37 como un test nuevo, de ~40 líneas (~64), y el bloque llegaba a ~624, así que se propuso partirlo en 11a/11b. Después se comprobó que el test 16 de `mfa.int.test.ts` ya captura los registros. W-37 queda en ~10 líneas (~16), y W-36 pasó a la puerta del staging de nivel 1. Todo es [estimación, sin medir].

| Tareas | Antes de W-36 y W-37 | Con W-37 nueva | Con W-37 reducida y sin W-36 (vigente) |
|---|---|---|---|
| W-31 a W-33 | ~496 | ~496 | ~496 |
| W-34 | ~32 | ~32 | ~32 |
| W-35 | ~32 | ~32 | ~32 |
| W-36 | — | ~0 | fuera del bloque |
| W-37 | — | ~64 | ~16 |
| **Bloque 11** | **~560** | **~624** | **~576** |

**Sin partición:** con ~576 no pasa de 600, así que la partición 11a/11b ya no hace falta. Queda **en vigilancia**, a ~24 líneas del tope. Si al medirlo pasa de 600, se parte antes de sacarlo del borrador: W-31, W-33, W-34 y W-35 en 11a, y W-32 y W-37 en 11b.

**Con W-39 (2026-11-11):** quien revisa pidió subir el informe y las trazas de Playwright en el 11a. W-39 se estima en ~15 líneas, ~24 con el factor 1,6, y el bloque 11 llega a **~600: justo en el tope y sin margen**. La regla parte el bloque solo si pasa de 600, así que todavía no obliga a partir. La partición prevista queda así, repartiendo W-31 a W-33 (~496) según su tope en dp:

| Parte | Tareas | Líneas con 1,6 (techo) | Líneas con 1,4 (central) |
|---|---|---|---|
| 11a | W-31, W-33, W-34, W-35 y W-39 | ~460 (248 + 124 + 32 + 32 + 24) | ~403 (217 + 109 + 28 + 28 + 21) |
| 11b | W-32 y W-37 | ~140 (124 + 16) | ~123 (109 + 14) |
| Bloque 11 entero | | ~600 | ~525 |

Con el factor central (ver "Factor recalculado con los bloques medidos"), el bloque 11 entero queda en ~525, ~75 líneas bajo el tope.

**Pendiente de quien revisa:** decidir si el bloque 11 se parte desde el principio o se sigue midiendo como un solo bloque.

**Partición aplicada (4a/4b, 6a/6b, 7a/7b):** aprobada por quien revisa y pasada a la tabla de bloques al fusionarse el PR #30. Las líneas de cada parte reparten el total del bloque (×1,6) según el tope en dp de sus tareas, así que son una estimación sobre otra.

Con la partición, los ocho bloques restantes pasan a once PR.

**Bloque 8:** estuvo en vigilancia por quedar a 8 líneas del tope. Midió 439, sin partirlo (PR #44).

#### Factor recalculado con los bloques medidos (2026-11-11)

Bloques que pidió quien revisa: 2, 3, 4a, 6b, 7b, 8 y 10. "Antes" es la estimación original, sin factor. En 4a, 6b y 7b, "Antes" sale de la estimación partida dividida por 1,6 (392/1,6, 336/1,6 y 440/1,6), así que es una estimación sobre otra.

| Bloque | Antes | Medido | Medido / Antes |
|---|---|---|---|
| 2. Tokens y controles (PR #25) | ~320 | 513 | 1,60 |
| 3. Formulario, diálogo y cuenta regresiva (PR #30) | ~340 | 541 | 1,59 |
| 4a. Cliente de API (PR #34) | ~245 | 385 | 1,57 |
| 6b. Avisos entre pestañas (PR #40) | ~210 | 237 | 1,13 |
| 7b. Cambio de contraseña (PR #43) | ~275 | 378 | 1,37 |
| 8. Enrolamiento del 2FA (PR #44) | ~370 | 439 | 1,19 |
| 10. E2E: camino completo (PR #46) | ~300 | 245 | 0,82 |
| **Total** | **~2.060** | **2.738** | **1,33** |

- **Factor agregado** (suma medida entre suma estimada): **1,33**. La mediana es 1,37 y el promedio de los cocientes, 1,32.
- **Dispersión alta:** van de 0,82 a 1,60. Los bloques 2 y 3, los primeros componentes, son los más altos. Los cuatro últimos de la lista promedian 1,13.
- **Con los otros cinco bloques medidos** (4b: 260, 5: 496, 6a: 254, 7a: 407, 9: 578), que no entraron en la lista pedida, el factor agregado de los doce es 1,39 (4.733 / 3.410).

**Decisión de quien revisa (2026-11-11): factor central 1,4 y techo 1,6.** La tabla de arriba es la justificación: 1,4 queda entre el agregado de los siete bloques pedidos (1,33) y el de los doce medidos (1,39), redondeado hacia arriba. 1,6 es lo que midieron los bloques 2, 3 y 4a, los más altos. Ningún bloque medido pasó de 1,60.

- **Central (×1,4):** la estimación esperada de cada bloque.
- **Techo (×1,6):** el tope de la estimación. [SUPUESTO, a confirmar por quien revisa] Si con el techo un bloque pasa de 600, queda en vigilancia. La regla de partir no cambia: se parte si la medida real pasa de 600.

Las estimaciones anteriores de esta sección, de las tablas de recálculo y de la partición de 4, 6 y 7 se hicieron con 1,6 y quedan como registro, sin recalcular. Lo que falta queda así:

| Bloque | Antes | Central (×1,4) | Techo (×1,6) | ¿Pasa de 600 con el techo? |
|---|---|---|---|---|
| 10b. Eco de avisos (W-38) | ~40 | ~56 | ~64 | No. Medido: 128 |
| 11. E2E y accesibilidad, con W-39 | ~375 | ~525 | ~600 | No, está justo en el tope: en vigilancia |

**Desvío de las tareas de corrección (2026-11-14):** el bloque 10b, una corrección, midió 128 líneas contra ~40 de estimación original: 3,2 veces, 2,3 veces el central y 2,0 veces el techo. Ningún bloque de funciones pasó de 1,60. La corrección en sí fue chica, pero el test que reproduce el defecto pidió cambiar el canal falso, para que entregue los mensajes a la misma pestaña y en diferido, y sumar seis tests. Además, el test del eco viejo quedó en un segundo PR (#49), porque #47 se fusionó antes. No se incluye en el factor central: es una sola medida, y de otro tipo de tarea. Queda a decisión de quien revisa si las tareas de corrección se estiman aparte.

**Decisión de quien revisa (2026-11-14): las tareas de corrección se estiman aparte, con factor 3.** Es para tareas que corrigen un defecto ya encontrado y traen un test que lo reproduce. No tienen techo aparte: 3 está apenas por debajo de lo que midió 10b (3,2). Las demás tareas siguen con 1,4 de central y 1,6 de techo.

Clasificación de las tareas pendientes [SUPUESTO, a confirmar por quien revisa]: W-34 (desplazamiento de fondo con el diálogo abierto) y W-35 (Atrás) son correcciones de defectos anotados arriba. W-31, W-32, W-33, W-37 y W-39 no lo son.

| Tareas del bloque 11 | Antes | Factor | Central | Techo |
|---|---|---|---|---|
| W-31 a W-33 | ~310 | 1,4 / 1,6 | ~434 | ~496 |
| W-37 | ~10 | 1,4 / 1,6 | ~14 | ~16 |
| W-39 | ~15 | 1,4 / 1,6 | ~21 | ~24 |
| W-34 (corrección) | ~20 | 3 | ~60 | ~60 |
| W-35 (corrección) | ~20 | 3 | ~60 | ~60 |
| **Bloque 11** | **~375** | | **~589** | **~656** |

Con el factor de corrección, el bloque 11 queda en ~589 de central, a 11 líneas del tope, y en ~656 con el techo, que pasa de 600. Por la regla supuesta de arriba queda **en vigilancia**. Con la partición prevista:

| Parte | Tareas | Central | Techo |
|---|---|---|---|
| 11a | W-31 (~217 / ~248), W-33 (~109 / ~124), W-34 (~60), W-35 (~60) y W-39 (~21 / ~24) | ~467 | ~516 |
| 11b | W-32 (~109 / ~124) y W-37 (~14 / ~16) | ~123 | ~140 |

Ninguna parte pasa de 600, ni siquiera con el techo. La decisión de partir el bloque 11 desde el principio sigue pendiente de quien revisa. Esta tabla reemplaza la fila del bloque 11 en "Lo que falta queda así".

**Dependencias previstas, a justificar en su bloque:** `jsdom` y Testing Library en W-07 (primer test de componente), primitivas Radix a evaluar en W-09 (ADR-002), Playwright en W-29 y axe en W-32 (ADR-002).

## 3. Orden y decisiones

0B.6 y el cascarón no dependen entre sí: el cascarón usa rutas de 0B.4 y 0B.5, y `active-branch`, la única que 0B.6 cambia de contrato, no está en su alcance. Pueden avanzar en paralelo si quien revisa puede con los dos.

**Librería de QR (W-02):** decidida en ADR-030, `qrcode.react` 4.2.0 (PR #24).

# ADR-024: Cambio y reset de contraseña, y rutas por alcance del token

- **Estado**: Aceptado (2026-11-06, 0B.4). **Complementa ADR-005 §1 y §6 sin modificarlos:** agrega normalización, lista de contraseñas comunes, contraseñas temporales con vencimiento, las reglas del reset (por el admin y por comando de servidor), la invariante de ADMIN y qué rutas acepta cada alcance.
- **Nota de estado (2026-11-08).** El acierto de una cuenta `PENDING_PASSWORD_CHANGE` es **parcial** (`PARTIAL` en `login_attempt`): no reinicia contadores ni hace conocida la IP. Lo hace el cambio exitoso, si la cuenta no tiene 2FA pendiente; con 2FA pendiente, el 2FA correcto.
- **Relacionado**: ADR-005, ADR-006, ADR-019, ADR-021, ADR-023, ADR-025; `docs/seguridad/modelo-amenazas.md` R-02

## Contexto

0B.3 emite tokens con alcance `password_change`, `mfa_enroll` o `mfa_verify`, pero todavía no existe ninguna ruta para salir de esos alcances. Además, `GET /auth/me` acepta hoy cualquier alcance, y eso contradice ADR-005 §1: `password_change` solo sirve para cambiar la contraseña y cerrar sesión. Falta también el reset de contraseña (ADR-005 §6).

## Decisión

### 1. Rutas permitidas por alcance

Toda ruta que no es pública acepta solo `full`, salvo estas excepciones. Cada alcance tiene su lista cerrada:

| Alcance | Rutas permitidas |
|---|---|
| `password_change` | `POST /auth/password`, `POST /auth/logout`, `POST /auth/logout-all` |
| `mfa_enroll` | `POST /auth/logout`, `POST /auth/logout-all`. En 0B.5 se suman `POST /auth/mfa/enroll` y `POST /auth/mfa/enroll/confirm` |
| `mfa_verify` | `POST /auth/logout`, `POST /auth/logout-all`. En 0B.5 se suma `POST /auth/mfa/verify` |

- `GET /auth/me` pasa a aceptar **solo `full`**.
- Las rutas `@Public()` (login, refresh, health y documentación) no usan el token y quedan fuera de esta tabla.
- Un meta-test recorre todas las rutas registradas y verifica la tabla para los tres alcances.

### 2. Política de contraseñas (amplía ADR-005 §6)

- **Normalización NFKC** antes de validar, hashear y verificar, en el login, el cambio y el reset. Así la misma contraseña escrita con otra forma Unicode (por ejemplo, compuesta o descompuesta) da el mismo hash.
  - No hay una ruta para hashes viejos sin normalizar. No hay cuentas reales todavía (D-01), y las contraseñas que ya existen (las del seed y las temporales) son ASCII, que NFKC no cambia.
- **Longitud**: entre 12 y 128 caracteres, contados después de normalizar. Sin reglas de composición (NIST SP 800-63B).
- **Prohibidas**:
  - la contraseña actual;
  - una que contenga el nombre de usuario, sin distinguir mayúsculas, **solo si el usuario tiene al menos 4 caracteres**. Con un usuario de 3 caracteres, la regla rechazaría demasiadas contraseñas válidas;
  - las de una **lista local de contraseñas comunes**, comparadas en minúsculas;
  - las que el **estimador de fuerza** puntúa por debajo de **3** (ver abajo).
- **La lista** es un archivo en el repositorio, `apps/api/src/modules/auth/internal/common-passwords.txt`.
  - **Fuente**: `xato-net-10-million-passwords-10000.txt` de SecLists: las 10.000 más comunes del conjunto que **Mark Burnett publicó en dominio público** (xato.net, febrero de 2015, "I am releasing to the public domain"). SecLists la redistribuye bajo licencia MIT. La cabecera del archivo lleva la atribución y el enlace a las dos fuentes.
  - No se usa `10k-most-common.txt`: la carpeta no documenta su origen.
  - Se suman palabras locales propias: el nombre de la tienda, "repuestos", "santacruz", "bolivia" y similares, con y sin números.
  - Se carga una vez al arrancar, sin red. Al ser un archivo local, no envía la contraseña a ningún servicio externo, a diferencia de una consulta a HIBP.
  - **Medido el 06/11/2026: solo 24 de sus 9.999 entradas (0,2 %) tienen 12 caracteres o más después de NFKC.** Con el mínimo de 12, la lista casi no rechaza nada por sí sola. Por eso se suma el estimador.
- **Estimador de fuerza: zxcvbn-ts**, con puntaje mínimo **3** de 4.
  - Paquetes con versión exacta y al menos 14 días: `@zxcvbn-ts/core` 4.2.0, `@zxcvbn-ts/language-common` 4.1.3, `@zxcvbn-ts/language-es-es` 4.1.2 y `@zxcvbn-ts/language-en` 4.1.1, todos con licencia MIT.
  - Recibe como palabras del usuario el nombre de usuario, el nombre completo, el nombre de la organización y las palabras locales de la lista. Así penaliza, por ejemplo, "Repuestos2026!".
  - Corre en el proceso, sin red. La lista local se mantiene porque cubre palabras propias que el estimador no conoce.
- **Límite del cuerpo**: un hook rechaza con 413 cualquier petición a `/api/v1/auth/*` y `/api/v1/users/*/password-reset` de más de **8 KB**, antes de parsear. El límite global sigue siendo 1 MB.

### 3. Contraseñas temporales con vencimiento

- La generan `create-admin`, el reset por el admin y el comando `reset-password`.
- **Vence a las 72 h** por defecto (`temporaryPasswordHours` en `auth_policy`, entre 1 y 720).
  - Se guarda en `app_user.password_expires_at` (migración nueva).
  - Solo tiene valor mientras la cuenta está en `PENDING_PASSWORD_CHANGE`; el cambio de contraseña lo deja nulo.
- **Un login con una temporal vencida** responde **el mismo 401 genérico** de ADR-005, así no revela que la contraseña era correcta. El intento se registra como `TEMP_EXPIRED` y cuenta como fallo en ADR-023. La salida es otro reset.
- **El vencimiento se evalúa después de verificar el hash**, nunca antes. Si se cortara antes, la respuesta sería más rápida que la de una contraseña incorrecta y el tiempo revelaría que la cuenta tiene una temporal vencida.

### 4. Cambio de contraseña: `POST /auth/password`

- Lo aceptan los alcances `password_change` y `full`.
- Cuerpo: `{ currentPassword, newPassword }`.
- Una **contraseña actual incorrecta** responde el 401 genérico y **cuenta en los contadores de ADR-023**: reserva su turno con `PENDING`, así que vale el "no antes de". Un access token robado no sirve para probar contraseñas.
- El hash nuevo se calcula fuera de la transacción, porque es lento. Después, en **una sola transacción**:
  - se actualizan el hash, el estado (`PENDING_PASSWORD_CHANGE` pasa a `ACTIVE`) y `password_expires_at` (queda nulo);
  - se revocan **todas** las sesiones del usuario;
  - se crea una sesión nueva, con su refresh;
  - se registra `auth.password_changed`.

  Si algo falla a mitad, no cambia nada: la contraseña sigue siendo la vieja y las sesiones siguen vigentes.
- **Concurrencia.** El `UPDATE` del hash es condicional al hash que se verificó (`WHERE password_hash = <el verificado>`). Si llegan dos cambios a la vez con la misma contraseña actual, gana uno. El otro encuentra el hash ya cambiado y responde el 401 genérico, como una contraseña actual incorrecta. Sobrevive solo la sesión nueva del que ganó.
- La respuesta trae un access token nuevo, con el alcance recalculado (`full`, o `mfa_enroll` si es un ADMIN sin 2FA), y la cookie del refresh nuevo.

### 5. Reset por el admin: `POST /users/{id}/password-reset`

- **Permiso**: `usuario.gestionar` (ADR-006), comprobado con **`PermissionService.has(account, key)`**. Es el mismo servicio que usará el guard global de 0B.6: no se duplica código de autorización.
- **Una cuenta ADMIN solo la resetea otro ADMIN** (rol con `system_key = 'ADMIN'`). Un rol personalizado con `usuario.gestionar` recibe **403** si el objetivo es ADMIN.
- **El actor confirma con su contraseña actual** (`{ actorPassword }`). Esa verificación **cuenta en los contadores de ADR-023** para la cuenta del actor: un token robado de un admin no permite resetear cuentas sin su contraseña.
- **Cuando exista 2FA (0B.5)**, el reset exige además un **TOTP reciente** del actor (paso reciente, ADR-025).
- Si el objetivo es de otra organización o no existe, responde **404**. Si el actor intenta resetearse a sí mismo, **409**: para eso está el cambio de contraseña.
- **Un objetivo que ya tiene un reset pendiente** se puede resetear otra vez. La temporal nueva reemplaza a la anterior, que deja de servir, y el vencimiento se vuelve a calcular.
- Efecto, en **una sola transacción**:
  - contraseña temporal nueva (`generateTemporaryPassword`, ADR-019), con su vencimiento;
  - estado `PENDING_PASSWORD_CHANGE`;
  - revocación de todas las sesiones del objetivo;
  - contador en cero;
  - `auth.password_reset`, con el admin como actor y sin la contraseña temporal.
- La contraseña temporal va **solo en el cuerpo de la respuesta, una vez**, con **`Cache-Control: no-store`**.

### 6. Comando de servidor `reset-password`

- `pnpm reset-password -- --username <usuario> [--org <slug>]`, como `unlock-user` y `create-admin`.
- Es el camino de recuperación cuando no hay otro admin disponible, por ejemplo si el único admin perdió su contraseña. También sirve para cuentas ADMIN, porque exige acceso al servidor.
- Hace lo mismo que el reset por el admin, en una sola transacción:
  - temporal nueva con vencimiento;
  - `PENDING_PASSWORD_CHANGE`;
  - revocación de todas las sesiones;
  - contador en cero.
- Se audita como **acción de sistema**: `auth.password_reset` con `systemAuditContext` (`actor_user_id` nulo y `request_id = cli:reset-password`).
- La temporal se imprime **una sola vez, solo por la salida estándar** (`process.stdout`), nunca por el logger estructurado (pino). Así no puede terminar en un archivo de log ni en un recolector de logs.

### 7. Invariante: siempre queda un ADMIN que puede entrar

- Siempre existe al menos un usuario con el rol ADMIN que puede iniciar sesión. Eso significa que está en `ACTIVE`, o en `PENDING_PASSWORD_CHANGE` con una temporal **vigente**.
- **El reset por la API nunca la rompe**: el actor es un ADMIN en `full`, que queda como está, y no puede resetearse a sí mismo.
- **`reset-password` sobre el único ADMIN la mantiene**: lo deja en `PENDING` con una temporal vigente. Si esa temporal vence sin usarse, se vuelve a correr el comando.
- **Ninguna operación de 0B.4 desactiva cuentas.** La parte de la invariante sobre desactivar o quitar el rol al último admin es de 0B.6 (ADR-006 §3), y usa el mismo chequeo.

### 8. `Cache-Control: no-store` en toda respuesta con credenciales

Login, refresh, cambio de contraseña, reset y `active-branch`: ninguna de esas respuestas debe quedar en una caché del navegador ni de un proxy.

### 9. `UNLOCKED` (aclara ADR-023)

- El acierto `UNLOCKED` que deja `unlock-user` **reinicia la espera de la cuenta y su contador de alerta** (`failed_login_count` en cero).
- **No lleva IP** y **no hace conocida ninguna IP**, porque solo cuentan los aciertos `SUCCESS` con IP.

## Alternativas descartadas

- **Endpoint de reset solo con el permiso, sin la contraseña del actor:** con un token robado de un admin se resetearía cualquier cuenta.
- **Consultar contraseñas filtradas en línea (HIBP):** envía un prefijo del hash a un tercero y depende de la red. Puede sumarse más adelante, con su propio ADR.
- **Reglas de composición (mayúsculas, símbolos):** NIST las desaconseja; la longitud y la lista protegen más.
- **Temporales sin vencimiento:** una contraseña temporal anotada y olvidada sirve para siempre.
- **Ruta de compatibilidad para hashes sin NFKC:** no hay hashes que la necesiten (§2).

## Consecuencias

- La lista común es un archivo de unos 75 KB en el repositorio, con atribución.
- Una migración agrega `app_user.password_expires_at`.
- 0B.5 tiene que sumar sus rutas a la tabla de §1. El meta-test falla si una ruta acepta un alcance que no figura en la tabla.
- 0B.5 agrega el TOTP reciente al reset (ADR-025).

## Verificación

**Unitarios**

1. NFKC: la misma contraseña escrita compuesta y descompuesta (`ñ`) da el mismo valor, y los dígitos de ancho completo pasan a ASCII.
2. Validación:
   - rechaza menos de 12, más de 128, la igual a la actual y una de la lista común (también en mayúsculas);
   - rechaza una que el estimador puntúa por debajo de 3 (por ejemplo, "Repuestos2026!" o "santacruz1234") y acepta una frase larga y poco común;
   - rechaza la que contiene el usuario si el usuario tiene 4 o más caracteres, y **la acepta si tiene 3**;
   - acepta una frase larga.
3. La lista común se carga al arrancar y tiene la atribución en su cabecera. Si falta el archivo, la API no arranca.

**Integración**

4. **Meta-test:** recorre todas las rutas registradas con un token de cada alcance (`password_change`, `mfa_enroll`, `mfa_verify`). Las rutas fuera de su lista dan 403, las de su lista no dan 403, y las públicas quedan fuera. Un controlador de prueba sin decoradores da 403 en los tres alcances.
5. `GET /auth/me` con `password_change` da 403; con `full`, 200.
6. Cambio desde `PENDING_PASSWORD_CHANGE`:
   - responde 200, con alcance `full`, estado `ACTIVE` y `password_expires_at` nulo;
   - las sesiones y refresh viejos caen, y la cookie nueva funciona;
   - queda `auth.password_changed`.
7. Un ADMIN en `PENDING_PASSWORD_CHANGE`, después del cambio, recibe `mfa_enroll`.
8. Contraseña actual incorrecta: 401 genérico, y al acumular fallos, 429 `LOGIN_THROTTLED`.
9. Cada regla de validación da 422 y no cambia nada.
10. **Fallo a mitad de la transacción** del cambio (la auditoría lanza un error): la contraseña, el estado y las sesiones quedan como estaban.
11. NFKC de punta a punta: cambio con la forma descompuesta y login con la compuesta, 200.
12. **Dos cambios simultáneos con la misma contraseña actual:** uno 200 y el otro 401. Queda una sola contraseña nueva y solo la sesión del que ganó.
13. Reset por un vendedor, sin el permiso: 403.
14. **Un rol personalizado con `usuario.gestionar`** puede resetear a un vendedor (200), pero **a un ADMIN recibe 403**.
15. Un ADMIN puede resetear a otro ADMIN: 200.
16. `actorPassword` incorrecta: 401, y cuenta en ADR-023 para el actor, hasta llegar a 429.
17. Objetivo de otra organización o inexistente: 404. Sobre la propia cuenta: 409.
18. Efectos del reset:
    - el objetivo queda en `PENDING_PASSWORD_CHANGE`, con vencimiento, sin sesiones y con el contador en cero;
    - la temporal entra con alcance `password_change`;
    - queda `auth.password_reset` con el admin como actor;
    - un fallo a mitad no cambia nada.
19. **Reset sobre un objetivo con reset pendiente:** la temporal anterior deja de servir (401), la nueva entra y el vencimiento se recalcula.
20. **Temporal vencida** (vencimiento movido al pasado), tanto de un reset como de `create-admin`:
    - el login da **el mismo cuerpo y el mismo código** que una contraseña incorrecta, y el intento queda como `TEMP_EXPIRED`;
    - **el tiempo de respuesta es comparable** al de una contraseña incorrecta (medianas de 15 intentos intercalados, proporción mayor que 0,5), porque el vencimiento se evalúa después del hash.
21. **Comando `reset-password`:**
    - deja `PENDING_PASSWORD_CHANGE` con vencimiento, revoca las sesiones y pone el contador en cero;
    - deja `auth.password_reset` con `actor_user_id` nulo y `request_id = cli:reset-password`;
    - funciona sobre una cuenta ADMIN;
    - la temporal no aparece en la auditoría;
    - **redacción:** la temporal sale solo por la salida estándar. Con el logger capturado, no aparece en ninguna línea del log estructurado.
22. **Invariante de ADMIN:**
    - con dos admins, el reset de uno por el otro deja al menos uno que puede entrar;
    - `reset-password` sobre el único admin lo deja en `PENDING` con una temporal vigente, que entra con alcance `password_change`;
    - el reset por la API sobre sí mismo da 409.
23. `Cache-Control: no-store` en el reset, el login, el refresh, el cambio y `active-branch`.
24. **Redacción:** ni el log ni la auditoría contienen la contraseña actual, la nueva, la del actor ni la temporal. El test también verifica `no-store` en la respuesta que lleva la temporal.
25. Un cuerpo de más de 8 KB en login y en reset da 413.
26. **`UNLOCKED`:**
    - después de `unlock-user`, la cuenta no espera y su `failed_login_count` queda en cero;
    - la fila `UNLOCKED` no tiene IP;
    - ninguna IP pasa a ser conocida por ella: un intento posterior desde cualquier IP sigue sujeto al retraso por cuenta.

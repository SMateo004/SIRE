# ADR-005: Autenticación y sesiones

- **Estado**: Aceptado (2026-10-30, 0B.0). **§4 (intentos fallidos) reemplazada por [ADR-023](023-retraso-por-cuenta-sin-bloqueo.md)** (propuesto en 0B.3b): sin bloqueo duro, retraso "no antes de" por cuenta con tope de 60 s. La regla "Reutilización detectada" de §2 tiene un cambio propuesto en [ADR-022](022-margen-de-gracia-del-refresh.md), pendiente de aprobación.
- **Relacionado**: `CLAUDE.md` §8 ("JWT de vida corta + refresh"); ADR-006, ADR-007, ADR-018, ADR-019, ADR-020; `docs/inventario-implementacion.md` AUTH-01..12, SEC-02, SEC-07, SEC-10

## Contexto

0B construye el login y las sesiones sobre las tablas de 0A.3 (`app_user`, `auth_session`, `refresh_token`, `login_attempt`, `user_pin`) y el hash de ADR-019. Restricciones:

- Varios vendedores pueden compartir una PC (D-06, ADR-018).
- Un permiso quitado debe dejar de valer en el siguiente request (AUTH-09).
- No hay correo en el MVP.

## Decisión

### 1. Estados del login

| Situación de la cuenta | Resultado del login correcto |
|---|---|
| `PENDING_PASSWORD_CHANGE` | Token de alcance **`password_change`**: solo sirve para cambiar la contraseña y cerrar sesión |
| Con ADMIN (ADR-006) y sin 2FA confirmado | Alcance **`mfa_enroll`**: solo enrolar 2FA y cerrar sesión |
| Con 2FA confirmado | Token de desafío (5 min) → `POST /auth/mfa/verify` → sesión completa |
| Resto | Sesión completa (alcance **`full`**) |
| `DISABLED`, o usuario o contraseña incorrectos | 401 con **el mismo mensaje y el mismo tiempo de respuesta** |

**No enumeración de usuarios:** si el usuario no existe, se verifica igual contra un hash ficticio, para igualar el tiempo. Una cuenta desactivada, una contraseña incorrecta y un usuario inexistente dan la misma respuesta.

### 2. Tokens

- **Access token:** JWT de **10 minutos** [SUPUESTO], firmado con **ES256** y `kid` para rotar llaves (llave privada por variable de entorno, nunca en el repo).
  - Claims: `sub`, `org`, `sid` (sesión), `branch` (sucursal activa), `pv` (`perm_version`), `scope`.
  - Viaja en `Authorization: Bearer`; la web lo guarda **solo en memoria**.
  - Librería `jose`, con la versión fijada al implementar (regla de 14 días).
- **Refresh token:** opaco de 256 bits, guardado como SHA-256 en `refresh_token`.
  - Cookie `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. El endpoint exige además que `Origin` esté en la lista permitida.
  - **Rota en cada uso:** el viejo queda marcado `used_at` y se emite uno nuevo en la misma sesión.
  - **Reutilización detectada:** presentar un refresh ya usado **revoca la sesión entera** (todos sus tokens), registra `auth.refresh_reuse_detected` (ADR-021) y devuelve 401.
- **Validación en cada request** (ver §5): firma y vencimiento del JWT, más una consulta indexada por `sid` que confirma que la sesión sigue activa y que `pv` coincide con `app_user.perm_version`.

### 3. Sesiones

- **Inactividad: 30 minutos; vida máxima: 12 horas** [SUPUESTO, ambos configurables en `organization_setting`]. Una sesión vencida no puede refrescarse.
- Endpoints:
  - `POST /auth/logout`: la sesión actual.
  - `POST /auth/logout-all`: todas las del usuario.
  - `GET /auth/sessions`: las propias.
  - `DELETE /users/{id}/sessions` (`sesion.gestionar`): el admin cierra las de otro.
- Desactivar un usuario, cambiar o resetear su contraseña, o resetear su 2FA revoca **todas** sus sesiones.

### 4. Intentos fallidos

- **Retraso progresivo por cuenta y por IP:** a partir del 3.er fallo en una ventana de 15 minutos, la respuesta espera 1, 2, 4… segundos, con tope de 30 s [SUPUESTO]. Se calcula desde `login_attempt`.
- **Bloqueo temporal solo para cuentas que no son ADMIN:** con 10 fallos en la ventana, la cuenta queda bloqueada 15 minutos [SUPUESTO] (`locked_until`).
- **Una cuenta ADMIN nunca se bloquea de forma dura.** Solo recibe el retraso; así un atacante no puede dejar la tienda sin administrador fallando a propósito. Cada 10 fallos sobre una cuenta ADMIN se registra `auth.suspicious_attempts`.
- **`unlock-user`** (comando en el servidor, como `create-admin`): borra `locked_until` y el contador de una cuenta, y lo registra en la auditoría. El admin también puede desbloquear desde la API (`usuario.gestionar`).
- Rate limit por IP en `/auth/*` (SEC-07), aparte del retraso.

### 5. Por qué JWT y no una sesión opaca

Como en cada request se valida `sid` y `perm_version` contra la base, el JWT **no ahorra una consulta**. Esa es su ventaja clásica, y aquí no aplica. Lo elegimos por estas razones:

1. **`CLAUDE.md` §8 exige "JWT de vida corta + refresh"**, y `CLAUDE.md` tiene la precedencia más alta.
2. **El alcance se decide sin tocar la base.** `scope` (`password_change`, `mfa_enroll`) y `org` vienen firmados en el token, así que una ruta prohibida se rechaza antes de la consulta.
3. **Defensa si la consulta por request se relaja.** Si algún día, por rendimiento, la validación de `sid` pasa a una caché con TTL, un token robado sigue vencido a los 10 minutos. Con una sesión opaca, esa caché extendería la vida de una sesión revocada.
4. **Clientes futuros** (v2: app móvil o integraciones) usan `Authorization: Bearer` sin cookies entre orígenes (`FLUJOS.md` §6).

**Lo que se acepta a cambio:** hay llaves que gestionar (rotación por `kid`) y riesgos propios de JWT. Se mitigan con un algoritmo fijo (ES256; `none` y HS* rechazados) y con tests de tokens manipulados.

**Alternativa descartada:** sesión opaca en cookie, sin refresh. Habría sido igual de segura y más simple *en esta arquitectura*. Se descarta por la regla de `CLAUDE.md` §8 y por los puntos 2 a 4. Si la regla cambia, conviene revisar este punto.

**También descartado:** validar solo la firma, sin consultar `sid`/`pv`. Así una revocación o un permiso quitado no tendrían efecto hasta 10 minutos después, y eso contradice AUTH-09.

### 6. Contraseñas

- Mínimo **12 caracteres** [SUPUESTO], máximo 128, sin reglas de composición (criterio NIST SP 800-63B). Se rechaza que la nueva sea igual al usuario o a la anterior.
- Hash según ADR-019. El hash se regenera después de un login correcto si `needsRehash` lo indica.
- **Reset por admin** (`usuario.gestionar`): genera una contraseña temporal que se muestra una sola vez y deja la cuenta en `PENDING_PASSWORD_CHANGE`.

### 7. PIN de estación (complementa ADR-018, sin modificarlo)

- **Bloqueo:** 5 intentos fallidos (ADR-018). El PIN queda bloqueado hasta:
  - **el desbloqueo automático**, a los **15 minutos** [SUPUESTO, configurable en `organization_setting`]; o
  - **el desbloqueo por un admin** (`estacion.gestionar`), que queda auditado.
- La verificación correcta del PIN emite un **token de autorización de un solo uso** de 2 minutos, ligado a (acción, recurso, hash de los datos). Su uso en ventas llega en el HITO 6.

### 8. Redacción

Ninguna contraseña, PIN, código TOTP, secreto TOTP, código de recuperación, token ni cookie llega a los logs ni a la auditoría (SEC-10, ADR-021).

## Alternativas descartadas

- **Bloqueo duro también para ADMIN:** abre una forma de denegar el servicio al administrador.
- **Refresh token en `localStorage`:** queda expuesto a XSS.
- **Reset de contraseña por correo:** no hay correo en el MVP.

## Consecuencias

- Cada request cuesta una consulta indexada (`auth_session` por PK, con join a `app_user`). Se mide en el HITO 4 junto con la búsqueda.
- Hace falta gestionar dos llaves (activa y anterior) para rotar sin cortar sesiones.

## Verificación (tests obligatorios de 0B)

- **Reutilizar un refresh ya usado revoca la sesión entera**, deja el evento de seguridad, y el refresh nuevo de esa sesión también deja de servir.
- **No enumeración:** usuario inexistente, contraseña incorrecta y cuenta desactivada → mismo cuerpo y mismo código. La diferencia de tiempo entre "existe" y "no existe" queda bajo un umbral, medida sobre N intentos.
- **Una cuenta en `PENDING_PASSWORD_CHANGE` solo puede cambiar su contraseña y cerrar sesión.** Un meta-test recorre todas las rutas y espera 403.
- Tokens con `alg: none`, HS256, firma mala, `kid` desconocido o vencidos → 401.
- El retraso progresivo crece con los fallos. Una cuenta no ADMIN se bloquea a los 10; una ADMIN no. `unlock-user` desbloquea y deja auditoría.
- **El PIN se bloquea tras 5 intentos**: el sexto, aunque sea correcto, es rechazado. Se desbloquea solo al vencer el tiempo y también por el admin.
- **Redacción en logs:** un login, un cambio de contraseña, un enrolamiento de 2FA y una verificación de PIN, capturados por el logger, no contienen ninguno de los secretos usados.

# ADR-025: Códigos de recuperación con HMAC-SHA256 y paso reciente con TOTP

- **Estado**: Aceptado (2026-11-06, para 0B.5). **Reemplaza ADR-020 §5** (cómo se generan y guardan los códigos de recuperación). Agrega el **paso reciente** (TOTP reciente) para las acciones sensibles. El resto de ADR-020 sigue vigente. **Anexo 2026-11-07** (a pedido del dueño): rotación y pérdida de las llaves del 2FA; no cambia ninguna decisión.
- **Relacionado**: ADR-019, ADR-020, ADR-024, ADR-006; `docs/seguridad/modelo-amenazas.md` R-02 y R-03

## Contexto

ADR-020 §5 guardaba los códigos de recuperación con argon2id, como las contraseñas. argon2id es lento a propósito para proteger secretos de **baja entropía**, que alguien eligió y se pueden adivinar. Un código de recuperación lo genera el servidor al azar, así que no hace falta: con suficiente entropía, un hash rápido con clave basta. Además, argon2id cuesta 19 MiB y un hilo del threadpool por verificación, y verificar un código obligaría a probarlo contra los 10 hashes de la cuenta. Eso suma carga a R-03.

## Decisión

### 1. Códigos de recuperación

- **10 códigos por cuenta, de alta entropía**: 16 caracteres del alfabeto sin ambiguos de ADR-019 (57 símbolos), unos **93 bits** cada uno. Se muestran en grupos de 4 (`XXXX-XXXX-XXXX-XXXX`), y los guiones y los espacios se ignoran al verificar. ADR-020 decía 10 caracteres, unos 58 bits; se alargan porque ahora la protección es la entropía y la clave, no el costo del hash.
- **Se guardan como `HMAC-SHA256(clave, código normalizado)`** en `user_mfa_recovery_code.code_hash`, nunca en claro.
  - La clave es **`MFA_RECOVERY_HMAC_KEY`** (32 bytes en base64). Es distinta de `MFA_ENCRYPTION_KEY`: una sirve para cifrar el secreto TOTP y la otra para los códigos, y una filtración de una no compromete a la otra.
  - Sin la clave, la API no arranca.
  - Cada fila guarda el `key_id` de la clave con que se calculó, para poder rotarla. Durante una rotación se verifica con la clave actual y con la anterior; los códigos nuevos usan la actual.
- **Verificación**: se calcula el HMAC del código presentado y se busca **por igualdad**, **acotado por `user_id`**: `WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`, con un índice único `(user_id, code_hash)`. Un código de una cuenta nunca se busca entre los de otra. No hay comparación byte a byte en JavaScript que pueda filtrar tiempos, ni 10 verificaciones caras.
- **Los intentos con código de recuperación cuentan en los contadores de ADR-023**, igual que los de TOTP y los de contraseña: reservan su turno (`PENDING`) y un fallo suma a la cuenta y al par. Con 93 bits no hace falta para resistir fuerza bruta, pero así el paso queda limitado como los demás y sus fallos disparan la misma alerta.
  - **Estado (2026-11-07, R-04, revisado el mismo día):** los códigos de recuperación tienen **su propio contador del 2FA** (`mfa_attempt`, nota de estado de ADR-023), aparte del TOTP y del de contraseña: a lo sumo 5 fallos por hora, y la espera del TOTP no los bloquea. Un acierto con código de recuperación reinicia los dos contadores del 2FA.
- **Un solo uso** (igual que ADR-020): `used_at` se marca con un `UPDATE … WHERE used_at IS NULL`, de modo que dos usos simultáneos del mismo código no pasan los dos.
- **Por qué no argon2id**: con 93 bits de entropía, probar códigos sin la clave es inviable aunque se robe la base. Con la clave y la base robadas, sigue siendo inviable por fuerza bruta. El costo de argon2id no agrega protección y sí agrega carga.

### 2. Paso reciente (TOTP reciente)

- Cuando exista 2FA (0B.5), ciertas acciones exigen un **TOTP verificado en los últimos 5 minutos** en la misma sesión [SUPUESTO, configurable en `auth_policy`].
  - Se guarda en `auth_session.mfa_verified_at`. Lo actualizan el login con 2FA y un endpoint de confirmación (`POST /auth/mfa/step-up`).
  - **Un login con TOTP cuenta como paso reciente durante esos 5 minutos**, sin pedir otro código. Pasado ese tiempo, la acción pide uno nuevo con `POST /auth/mfa/step-up`.
  - **En el MVP, toda acción con paso reciente exige además el rol ADMIN** (`system_key = 'ADMIN'`), aunque otro rol tenga el permiso de la acción. Como el 2FA es obligatorio solo para ADMIN (ADR-020 §6), un rol sin 2FA no podría dar el paso reciente. Extenderlo a otros roles exige que su 2FA también sea obligatorio, y un ADR nuevo.
- **Acciones que lo exigen**:
  - **reset de contraseña de otro usuario** (ADR-024 §5), además de la contraseña del actor;
  - **cambios de roles y permisos**: crear, editar o borrar roles, cambiar sus permisos y asignar o quitar roles (0B.6);
  - **reset del 2FA de otro usuario** (`mfa-reset`, ADR-020 §7);
  - **registro y revocación de estaciones** (0B.8).
- Sin paso reciente, la acción responde **403 `STEP_UP_REQUIRED`** y la web pide el código TOTP.
- Los comandos de servidor (`reset-password`, `reset-mfa`, `unlock-user`) no lo exigen: requieren acceso a la máquina y quedan auditados como acción de sistema.

## Alternativas descartadas

- **Seguir con argon2id para los códigos:** suma carga sin agregar protección, por la entropía.
- **SHA-256 sin clave:** con la base robada, un diccionario de códigos sigue siendo inviable con 93 bits. Pero la clave suma defensa a bajo costo si algún día se acortan los códigos, y separa la base de la capacidad de verificar.
- **Usar `MFA_ENCRYPTION_KEY` también para el HMAC:** una sola clave filtrada comprometería dos cosas distintas.
- **Pedir la contraseña en lugar del TOTP para el paso reciente:** una contraseña robada no prueba que quien actúa es el dueño de la cuenta; el TOTP sí exige el segundo factor.

## Consecuencias

- `MFA_RECOVERY_HMAC_KEY` entra en la gestión de secretos y en el backup de configuración, junto con `MFA_ENCRYPTION_KEY`. Sin ella, ningún código de recuperación sirve.
- Hace falta una migración en 0B.5 para `user_mfa_recovery_code.key_id`, el índice único y `auth_session.mfa_verified_at`.
- 0B.6 y 0B.8 tienen que marcar sus acciones sensibles con el requisito de paso reciente, y un meta-test lo verifica.

## Anexo (2026-11-07): rotación y pérdida de las llaves del 2FA

Vale para las dos llaves: `MFA_ENCRYPTION_KEY` (cifra el secreto TOTP, ADR-020 §3) y `MFA_RECOVERY_HMAC_KEY` (§1). Cada una tiene su id (`…_KEY_ID`) y admite una anterior (`MFA_PREVIOUS_…_KEY` + `…_KEY_ID`). Se generan con `pnpm --filter @sisrep/api gen:mfa-keys`.

### Rotación planificada

- **Llave de cifrado.**
  - La nueva pasa a `MFA_ENCRYPTION_KEY` con un id nuevo, y la actual a `MFA_PREVIOUS_ENCRYPTION_KEY`.
  - Los secretos cifrados con la anterior se siguen descifrando, porque cada valor lleva el id de su llave. Los enrolamientos nuevos usan la nueva.
  - Hoy un secreto solo se vuelve a cifrar cuando la cuenta enrola de nuevo, así que la anterior debe quedar configurada mientras exista alguna fila de `user_mfa` cifrada con ella. **[PENDIENTE]**: un comando que vuelva a cifrar todos los secretos con la llave actual, para poder retirar la anterior sin pedir reenrolamientos. Hasta que exista, no se retira.
- **Llave del HMAC.**
  - La nueva pasa a `MFA_RECOVERY_HMAC_KEY` y la actual a `MFA_PREVIOUS_RECOVERY_HMAC_KEY`.
  - Se verifica con las dos, y los códigos nuevos usan la nueva. Cada fila guarda su `key_id`.
  - La anterior se retira cuando ya no quedan códigos sin usar con su id: `select count(*) from user_mfa_recovery_code where key_id = '<id anterior>' and used_at is null` da 0. Para llegar ahí antes, cada usuario regenera sus códigos con un TOTP (`POST /auth/mfa/recovery-codes`). Retirarla antes invalida esos códigos, pero el TOTP de cada cuenta sigue funcionando.
- Cada rotación se registra en el registro de operaciones de 0B.10 con la fecha y los ids, nunca con los valores.

### Pérdida de una llave

- **Se pierde `MFA_ENCRYPTION_KEY` (y no hay copia):**
  - los secretos TOTP no se pueden recuperar y ningún TOTP verifica;
  - los códigos de recuperación siguen sirviendo para entrar, porque no usan esa llave;
  - el paso reciente, que exige TOTP, no está disponible.
  - **Procedimiento:**
    1. configurar una llave nueva, porque sin llave la API no arranca;
    2. con acceso al servidor, correr `pnpm reset-mfa -- --username <usuario>` para cada cuenta con 2FA, que revoca sus sesiones y queda auditado como acción de sistema;
    3. cada ADMIN enrola de nuevo en su siguiente login.
- **Se pierde `MFA_RECOVERY_HMAC_KEY`:**
  - ningún código de recuperación verifica, y el TOTP sigue funcionando;
  - **procedimiento:** configurar una llave nueva, y que cada usuario regenere sus códigos con su TOTP;
  - quien haya perdido también el teléfono necesita `reset-mfa`.
- **Se filtra una llave** (sospecha o confirmación):
  - se rota de inmediato y se retira la anterior;
  - si se filtró la de cifrado junto con la base, los secretos TOTP quedan expuestos: `reset-mfa` para todas las cuentas y reenrolamiento;
  - si se filtró solo la del HMAC, los códigos no quedan expuestos (el HMAC no se invierte y son 93 bits); se rota y cada usuario regenera sus códigos.

### Respaldo (0B.10)

- Las dos llaves **se respaldan aparte de la base**: en otro destino y con otras credenciales que los backups de PostgreSQL, nunca en el mismo archivo ni en el mismo bucket.
  - Un backup de la base sin las llaves no permite descifrar los secretos TOTP ni verificar códigos.
  - Las llaves sin la base no sirven para nada.
- La prueba de restauración de 0B.10 incluye las llaves: se restaura la base, se configuran las llaves respaldadas y se verifica un TOTP y un código de recuperación de una cuenta de prueba.
- Perder el respaldo de las llaves equivale a perder las llaves (ver arriba): cada copia se verifica al crearla.

## Verificación (tests de 0B.5)

- Un código generado tiene 16 caracteres del alfabeto de ADR-019. Se acepta con o sin guiones y espacios.
- La base guarda el HMAC, nunca el código. Con otra clave, el código no verifica.
- Rotación: un código calculado con la clave anterior verifica mientras esa clave está configurada.
- Un código sirve una sola vez, también con dos usos simultáneos (uno pasa y el otro da 401).
- Regenerar los códigos invalida los anteriores (igual que ADR-020).
- Sin `MFA_RECOVERY_HMAC_KEY`, la API no arranca.
- La búsqueda del HMAC está acotada por `user_id`: un código válido de otra cuenta no sirve.
- Los intentos fallidos con código de recuperación cuentan en su propio contador del 2FA (nota de estado de ADR-023): el 6.º fallo en una hora recibe 429 `LOGIN_THROTTLED`.
- Paso reciente:
  - justo después de un login con TOTP, el reset de otro usuario funciona sin pedir otro código;
  - el reset sin un TOTP en los últimos 5 minutos da 403 `STEP_UP_REQUIRED`, y después de `POST /auth/mfa/step-up`, 200;
  - a los 5 minutos y un segundo vuelve a exigirlo;
  - un rol personalizado con `usuario.gestionar` y sin ADMIN recibe 403 en el reset, aunque tenga el permiso.
- Ni el código ni el TOTP aparecen en el log ni en la auditoría.

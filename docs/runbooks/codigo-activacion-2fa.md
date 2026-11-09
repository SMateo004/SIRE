> **NO IMPLEMENTADO: no existe el comando.** Lo único que hoy funciona es la sección 1. Las secciones 2 a 7 describen una propuesta.

# Runbook: código de activación del 2FA (opción D)

Hoy rige la opción C de ADR-031: un ADMIN sin 2FA solo enrola desde la sesión que cambió su contraseña temporal. Este runbook describe, además, cómo se operaría la opción D si el dueño la aprueba. Los valores marcados [SUPUESTO] están sin decidir.

## 1. Lo que sí funciona hoy: ADMIN único que perdió el 2FA

Esta sección **describe el comportamiento vigente** y no depende de la opción D. Sin un segundo ADMIN no hay camino por la API: la recuperación se hace **en el servidor**, por SSH y con el `.env` de ese entorno (`docs/runbooks/admin-bloqueado.md` §4). Si nadie tiene ese acceso, no hay forma de recuperar la cuenta desde el sistema, y por eso conviene tener dos ADMIN desde el primer día. Crear el segundo con `create-user --role ADMIN --confirm` depende de 0B.6.

**Primero, descartar el reset:** si le queda un solo código de recuperación, entra con él. Un TOTP en espera no bloquea esos códigos. El reset es para quien perdió el teléfono **y** los códigos.

**El reset del 2FA exige también un reset de contraseña.** Con `reset-mfa` solo, el ADMIN entra con su contraseña, pero al enrolar recibe 403 `ENROLL_SESSION_REQUIRED`: un ADMIN sin 2FA solo enrola desde la sesión que cambió su contraseña temporal (ADR-031).

Los comandos se corren desde la raíz del repositorio, con las dependencias instaladas. Compilan antes de ejecutar.

| # | Quién | Paso | Debe quedar registrado |
|---|---|---|---|
| 1 | Operador | Verifica a la persona por otro canal (§2 del runbook de ADMIN bloqueado) y anota quién verificó, cómo y a qué hora | En el cuaderno de soporte |
| 2 | Operador | `pnpm reset-password -- --username <usuario>`. La temporal se imprime una sola vez | `auth.password_reset`, `request_id = cli:reset-password` |
| 3 | Operador | `pnpm reset-mfa -- --username <usuario>` | `mfa.reset`, `request_id = cli:reset-mfa` |
| 4 | Operador | Entrega la temporal **en persona o por un canal cifrado**, distinto del canal del pedido, nunca por chat en claro. Vence a las 72 h | — |
| 5 | ADMIN | Entra con la temporal (`POST /api/v1/auth/login`, alcance `password_change`) y la cambia (`POST /api/v1/auth/password` con `currentPassword` y `newPassword`, alcance `mfa_enroll`) | `auth.password_changed` |
| 6 | ADMIN | **Con el token de esa misma respuesta**, inicia el enrolamiento (`POST /api/v1/auth/mfa/enroll`), escanea el QR, confirma con un TOTP (`POST /api/v1/auth/mfa/enroll/confirm` con `code`, alcance `full`) y guarda los 10 códigos de recuperación fuera del teléfono | `mfa.enrolled` |
| 7 | Operador | Comprueba que los eventos ocurrieron en ese orden y revisa los eventos de la cuenta (§5 del runbook de ADMIN bloqueado) | — |

Con varias organizaciones, agrega `--org <slug>` a cada comando.

Los pasos 2 y 3 van antes de que el ADMIN entre, porque cada reset revoca todas las sesiones de la cuenta. Un reset hecho después del paso 5 le cierra la sesión desde la que debía enrolar.

| Situación | Qué hacer |
|---|---|
| La sesión del paso 5 se cerró o venció antes de enrolar | Repetir el paso 1 y luego solo `reset-password`. El 2FA ya está reseteado, y `reset-mfa` falla con `El usuario "<usuario>" no tiene 2FA.` |
| Ya se corrió `reset-mfa` solo y el enrolamiento da 403 | Lo mismo: repetir el paso 1 y correr `reset-password` |
| La temporal venció sin usarse | Repetir el paso 1 y correr `reset-password` |
| La persona no reconoce los fallos o el pedido | Tratar la cuenta como comprometida. Los dos resets siguen siendo el procedimiento, y conviene revisar los eventos antes de entregar la temporal |

**ADMIN recién creado que pierde la sesión antes de enrolar.** El primer ADMIN se crea en una base vacía con el comando siguiente; `--org` es obligatorio ahí, y la temporal se imprime una sola vez (evento `user.bootstrap_admin`). Si la sesión se pierde antes de enrolar, solo hace falta `reset-password`, y se sigue desde el paso 4.

```bash
pnpm create-admin -- --org "<organización>" --username <usuario> --full-name "<nombre completo>"
```

**Comprobado el 2026-11-09** con los comandos de esta sección y el código de API y base de `main` en `209a921`, sobre PostgreSQL desechable y con la API en `NODE_ENV=production`. El TOTP se calculó por programa. Quedaron sin comprobar: la entrada con un código de recuperación que queda, la sesión vencida por tiempo (se probó cerrándola), la temporal vencida, `--org <slug>` con varias organizaciones, y la ejecución por SSH o dentro de la imagen de la API.

## 2. Qué es la opción D y para qué serviría

Un código de un solo uso, emitido por consola en el servidor, que un ADMIN sin 2FA presenta para poder enrolar. Separa "conocer la contraseña" de "poder enrolar" en todos los casos, también donde la opción C obliga a un reset de contraseña.

| Caso | Con la opción C (hoy) | Con la opción D |
|---|---|---|
| ADMIN nuevo | Enrola en la sesión del cambio de temporal | Enrola con el código |
| Empleado ascendido a ADMIN | Reset de contraseña | Código, sin tocar su contraseña |
| ADMIN que perdió el 2FA | Reset del 2FA y de contraseña | Reset del 2FA y código |
| Se cerró la sesión antes de enrolar | Otro reset de contraseña | El mismo código, si no se usó ni venció |

## 3. Qué exigiría antes de operar

- Acceso por SSH al servidor de la API, con el `.env` de ese entorno.
- La verificación por otro canal de `docs/runbooks/admin-bloqueado.md` §2, siempre, sin excepciones.
- Una decisión del dueño y un ADR que reemplace la opción C. Sin eso, no se construye.

## 4. Procedimiento propuesto

| # | Quién | Paso | Debe quedar registrado |
|---|---|---|---|
| 1 | Operador | Verifica a la persona por otro canal (§2 del runbook de ADMIN bloqueado) y anota quién verificó, cómo y a qué hora | En el cuaderno de soporte |
| 2 | Operador | En el servidor, emite el código para ese usuario con el comando futuro | Evento de auditoría con el sistema como actor y `request_id = cli:<comando>` |
| 3 | Operador | Copia el código de la salida estándar. Se muestra una sola vez y nunca va al log | — |
| 4 | Operador | Lo entrega **en persona o por un canal cifrado**, distinto del canal del pedido, nunca por chat en claro | — |
| 5 | ADMIN | Entra con su contraseña, recibe el alcance `mfa_enroll` y presenta el código al iniciar el enrolamiento | Cada uso, correcto o incorrecto, auditado |
| 6 | ADMIN | Escanea el QR, confirma con un TOTP y **guarda los 10 códigos de recuperación** fuera del teléfono | `mfa.enrolled` |
| 7 | Operador | Comprueba que el código quedó consumido y que `mfa.enrolled` ocurrió después de la emisión | — |

## 5. Propiedades que debería cumplir

- Un solo uso, marcado en la misma operación que lo consume, como los códigos de recuperación (ADR-025 §1).
- Guardado solo como HMAC con llave del servidor, nunca el código.
- Atado a un usuario: el de otra cuenta no sirve.
- Vencimiento corto [SUPUESTO: 72 h, igual que la contraseña temporal].
- Entropía alta [SUPUESTO: la de los códigos de recuperación, unos 93 bits].
- Intentos limitados con un contador propio, y cada fallo auditado.
- Emitir uno nuevo invalida el anterior.
- Se revoca al resetear la contraseña o el 2FA de esa cuenta [SUPUESTO].

## 6. Si algo sale mal con el código

| Situación | Qué hacer |
|---|---|
| El código venció sin usarse | Volver a verificar por otro canal y emitir otro |
| La persona dice que nunca recibió el código y aparece usado | Tratarlo como cuenta comprometida: reset de contraseña y del 2FA, y revisar los eventos (§5 del runbook de ADMIN bloqueado) |
| El código se envió por un canal en claro | Invalidarlo emitiendo otro y entregarlo por un canal correcto |

## 7. Qué no hacer

- Emitir un código sin la verificación por otro canal, aunque el pedido venga "del dueño".
- Crear o marcar el código a mano en la base.
- Reutilizar la contraseña temporal como código de activación: son credenciales distintas.

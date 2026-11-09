# ADR-031: Paso reciente para enrolar el 2FA

- **Estado**: Aceptado (2026-11-08).
- **Relacionado**: ADR-020; ADR-025 §2; `docs/guia-revision-0b5.md` ítem 5

## Contexto

`POST /auth/mfa/enroll` y `enroll/confirm` aceptaban el alcance `full` sin más prueba. Con una sesión robada de un usuario sin 2FA, se podía activar el 2FA y dejar fuera a su dueño.

## Decisión

1. **`enroll` y `enroll/confirm` exigen paso reciente a todo usuario**, ADMIN o no: la contraseña o un TOTP verificados en esta sesión dentro de `stepUpMinutes` (5 minutos). Si no, 403 `REAUTH_REQUIRED`, sin gastar intentos del 2FA.
2. **`auth_session.password_verified_at`** guarda la última contraseña verificada. Lo fija la creación de la sesión (login y cambio de contraseña) y `POST /auth/reauth`. El refresh no lo renueva.
3. **`POST /auth/reauth`** recibe la contraseña actual, con el contador de ADR-023. Admite `mfa_enroll` y `full`; `mfa_verify` no, para que no sirva de atajo.
4. **La contraseña no reemplaza al TOTP en ADR-025 §2.** Las acciones con paso reciente con 2FA siguen exigiendo TOTP; ADR-025 no cambia.

## Alternativas descartadas

- **Pedir la contraseña en el cuerpo de cada llamada:** `enroll/confirm` la pediría una segunda vez, a segundos de la primera.
- **Solo TOTP:** quien enrola todavía no tiene 2FA.

## Consecuencias

- Una sesión robada dentro de los 5 minutos posteriores al login todavía puede enrolar. El riesgo residual queda acotado a esa ventana.
- La web tiene que tratar `REAUTH_REQUIRED` pidiendo la contraseña y llamando a `POST /auth/reauth`.

## Verificación

`mfa.int.test.ts`, tests 35 a 42.

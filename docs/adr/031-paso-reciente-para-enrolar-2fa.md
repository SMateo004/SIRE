# ADR-031: Quién puede enrolar el 2FA

- **Estado**: Aceptado (2026-11-09, opción C aprobada por el responsable del proyecto, pendiente de confirmación del dueño).
- **Relacionado**: ADR-020; ADR-024; ADR-025 §2; `docs/seguridad/modelo-amenazas.md` R-02; `docs/runbooks/codigo-activacion-2fa.md`

## Contexto

`POST /auth/mfa/enroll` y `enroll/confirm` aceptaban a quien tuviera el alcance `mfa_enroll` o `full`. Quien conociera la contraseña de un ADMIN sin enrolar podía enrolar su propio TOTP y quedarse con la cuenta (R-02). Una sesión robada de un no ADMIN podía activar un 2FA y dejar fuera a su dueño. Además, `enroll/confirm` verificaba un secreto y confirmaba el que estuviera guardado en ese momento.

## Decisión

1. **ADMIN sin 2FA (opción C):** `enroll` y `enroll/confirm` solo funcionan desde la sesión que abrió el cambio de una contraseña temporal. Se marca en `auth_session.temporary_password_changed_at`. Conocer la contraseña actual no alcanza: 403 `ENROLL_SESSION_REQUIRED`, sin gastar intentos del 2FA.
2. **Usuario no ADMIN con sesión `full`:** `enroll` exige la contraseña verificada en esa sesión hace **5 minutos como máximo**, fijos en el código y sin depender de `stepUpMinutes`. Si no, 403 `REAUTH_REQUIRED`. Un TOTP no la reemplaza, y `enroll/confirm` no la vuelve a pedir.
3. **`auth_session.password_verified_at`** guarda la última contraseña verificada. La fijan la creación de la sesión y `POST /auth/reauth`, que recibe la contraseña actual, cuenta en ADR-023 y solo admite el alcance `full`.
4. **`enroll/confirm` se ata al secreto emitido:** `user_mfa.enroll_session_id` guarda la sesión que lo emitió. Confirmar exige esa sesión, y el UPDATE exige que el secreto siga siendo el verificado. Si no coincide, 401 `MFA_FAILED`, y el fallo cuenta.
5. **La contraseña no reemplaza al TOTP en ADR-025 §2.** Esas acciones siguen exigiendo TOTP.

## Alternativas descartadas

- **Login reciente o contraseña en cada `enroll` para el ADMIN:** quien robó la contraseña la escribe; no cierra R-02.
- **Código de activación de un solo uso emitido por consola (opción D):** cierra R-02 en todos los casos, pero agrega un paso y un canal. Queda documentada en `docs/runbooks/codigo-activacion-2fa.md`, sin implementar.

## Consecuencias

- **El reset del 2FA de un ADMIN ya no alcanza por sí solo:** para enrolar de nuevo necesita también un reset de contraseña (`docs/runbooks/admin-bloqueado.md`).
- **La sesión es la única oportunidad.** Si vence (30 min de inactividad, 12 h en total), se cierra o se revoca por 5 códigos incorrectos, hace falta otro reset de contraseña. No hay una ventana de tiempo adicional.
- **Un empleado ascendido a ADMIN** necesita un reset de contraseña para enrolar.
- **El ADMIN del seed de desarrollo** queda `ACTIVE`: para enrolar en local hay que correr `pnpm reset-password`.
- Riesgo residual de R-02: quien obtenga la contraseña temporal antes que su dueño. Es de un solo uso, vence a las 72 h y se entrega por otro canal.

## Verificación

`mfa.int.test.ts`, tests 35 a 53, 19 y 29; `password.int.test.ts`, meta-test de rutas.

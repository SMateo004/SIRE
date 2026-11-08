# Guía de lectura: quién entra (PR #15 y rama `fase-0/0b-4`)

Para revisar a mano los archivos que deciden si alguien entra, con qué alcance y cuántas veces puede probar. Van en orden de importancia: si solo hay tiempo para los primeros, que sean esos. Los tests al final de cada bloque son los que conviene leer junto con el código.

`fase-0/0b-4` contiene a `fase-0/0b-3b` (la rama del #15). Conviene leer el #15 primero y después solo el diff de `fase-0/0b-4` contra él:

```bash
git diff origin/fase-0/0b-3b...origin/fase-0/0b-4 -- apps packages
```

## 1. PR #15 (`fase-0/0b-3b`): freno de contraseña sin bloqueo duro (ADR-023)

| # | Archivo | Qué decide | Qué mirar |
|---|---|---|---|
| 1 | `apps/api/src/modules/auth/internal/login.service.ts` | El login completo: reserva del turno, verificación de la contraseña (también para un usuario inexistente) y cierre del intento | Que el 429 llegue **antes** de verificar el hash; que un usuario inexistente, deshabilitado o con temporal vencida tarde lo mismo y dé el mismo 401; que todo pase bajo el lock por cuenta |
| 2 | `apps/api/src/modules/auth/internal/auth-policy.ts` | Umbrales y topes: par cuenta + IP, IP, cuenta, IP conocida, alerta | Valores por defecto y límites de lo que un admin puede ajustar (`authPolicyOverrides`) |
| 3 | `apps/api/src/modules/auth/internal/auth.controller.ts` | Cómo sale el 429 (`Retry-After`) y qué rutas son públicas | Que el 401 no diga si el usuario existe |
| 4 | `apps/api/src/cli/unlock-user-core.ts` | Quién reinicia el freno de una cuenta (solo desde el servidor) | Qué filas escribe y qué deja auditado |
| 5 | `packages/db/migrations/0005_drop_app_user_locked_until.sql` y `packages/db/src/schema/identity.ts` | Elimina el bloqueo duro | Que ningún camino siga leyendo `locked_until` |
| 6 | `docs/adr/023-retraso-por-cuenta-sin-bloqueo.md`, `docs/seguridad/modelo-amenazas.md` (R-01 a R-03) | El porqué | Que lo que dice el ADR sea lo que hace el código |

Tests: `apps/api/src/modules/auth/auth.int.test.ts` (retrasos, IP conocida, inexistentes en paralelo, `unlock-user`).

## 2. `fase-0/0b-4` (0B.4 + 0B.5 + R-04): alcances, 2FA y contraseñas

| # | Archivo | Qué decide | Qué mirar |
|---|---|---|---|
| 1 | `apps/api/src/modules/auth/internal/auth.guard.ts` | **La puerta de toda ruta protegida**: token válido, sesión activa, misma organización, `permVersion` vigente y alcance permitido (por defecto, solo `full`) | Que no haya forma de pasar sin sesión activa; que el alcance por defecto sea `full` |
| 2 | `apps/api/src/modules/auth/internal/account-state.ts` (`scopeFor`) | Qué alcance recibe una sesión: `password_change`, `mfa_verify`, `mfa_enroll` o `full` | El orden de las condiciones; que un ADMIN sin 2FA nunca reciba `full` |
| 3 | `@AllowScopes` en `auth.controller.ts`, `mfa.controller.ts` y `user-password.controller.ts` | Qué rutas acepta cada alcance parcial | Que ninguna ruta con datos del negocio acepte un alcance parcial |
| 4 | `apps/api/src/modules/auth/internal/login.service.ts` | Acierto **parcial** (R-04): con 2FA pendiente, la contraseña correcta no reinicia contadores ni hace conocida la IP | La condición `partial` y lo que se escribe en cada caso |
| 5 | `apps/api/src/modules/auth/internal/mfa.service.ts` | Enrolar, verificar (TOTP o código de recuperación), paso reciente, regenerar códigos, `mfa-reset` de otro usuario | Que cada camino reserve su turno **antes** de verificar; que un código de recuperación no cuente como paso reciente; que `requireStepUp` use el reloj de la base |
| 6 | `apps/api/src/modules/auth/internal/mfa-attempts.ts` | **Los dos contadores del 2FA** (TOTP con tope escalonado, códigos de recuperación con 5 por hora), el límite de 5 por sesión parcial, la alerta y el log de errores | Qué filas cuentan como fallo (`PENDING` sí, `THROTTLED` no); que cualquier acierto reinicie los dos; que el log no lleve datos sensibles |
| 7 | `apps/api/src/modules/auth/internal/credential-attempts.ts` | El freno de contraseña de ADR-023, ahora separado del login, y `recordFullLogin` | Que solo el login completo haga conocida la IP |
| 8 | `apps/api/src/modules/auth/internal/session.service.ts` | Emisión del token con su alcance, refresh y su margen de gracia, revocación | Que el refresh recalcule el alcance y conserve `mfa_verified_at` sin renovarlo |
| 9 | `apps/api/src/infra/crypto/totp.ts` | Verificación TOTP (±1 paso) y protección contra reutilizar un código | El paso aceptado y la comparación |
| 10 | `apps/api/src/modules/auth/internal/password.service.ts` y `password-policy.ts` | Cambio y reset de contraseña, temporal con vencimiento, contraseñas comunes | Que el reset revoque sesiones; que la temporal vencida se trate como incorrecta |
| 11 | `apps/api/src/infra/crypto/secret-box.ts`, `apps/api/src/infra/config/config.ts` | Cifrado del secreto TOTP, llaves y su rotación; llave efímera solo en development o test | Que en producción falte la llave = no arranca |
| 12 | `apps/api/src/cli/reset-mfa-core.ts`, `reset-password-core.ts`, `unlock-user-core.ts`, `create-admin.ts` | Las puertas de servidor (sin API) | Qué revocan y qué auditan; `unlock-user` reinicia los dos contadores del 2FA |
| 13 | `apps/api/src/modules/access/internal/permission.service.ts` | `usuario.gestionar` para resetear a otro | Que un empleado no pueda resetear a un ADMIN |
| 14 | `packages/db/migrations/0006` a `0008` y `packages/db/src/schema/identity.ts` | `password_expires_at`, códigos de recuperación, paso reciente y `mfa_attempt` | Índices de `mfa_attempt` para las consultas del contador |

Tests: `apps/api/src/modules/auth/mfa.int.test.ts` (sobre todo 10 y 20–27), `password.int.test.ts`, `auth.int.test.ts`, `apps/api/src/cli/cli.int.test.ts`, `internal/auth-policy.test.ts`.

Documentos: `docs/seguridad/modelo-amenazas.md` (R-02 y R-04), nota de estado de ADR-023, línea de estado de ADR-025 §1.

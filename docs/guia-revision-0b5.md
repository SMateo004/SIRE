# Guía de lectura del PR #23 (0B.5, 2FA)

Ordenada por riesgo, de mayor a menor, empezando por los commits con conflicto. Las líneas corresponden a `c0053ce`. Los minutos son mi estimación, sin medir.

**Total: 167 minutos.** Si solo hay una hora, leer los ítems 1, 4, 5, 6 y 9 (59 minutos).

## Commits con conflicto

### 1. Acierto parcial en el login (R-04) · 10 min

- **Commit:** `a0a17bf`
- **Archivo:** `apps/api/src/modules/auth/internal/login.service.ts:110-115`
- **Por qué importa:** ahí se decide si un login reinicia el freno de contraseña. El conflicto juntó dos condiciones que venían de ramas distintas. Si una se pierde, un atacante con la contraseña robada reinicia el freno sin pasar el 2FA.
- **Qué comprobar:** están las tres condiciones de la línea 115. Cada una tiene un test que falla sin ella: `password.int.test.ts` 30 para pendiente de cambio, y `mfa.int.test.ts:1222` (33) y `:1228` (34) para las otras dos.

### 2. Reloj inyectable en los contadores · 5 min

- **Commit:** `b2434f4`, **ya está en `main`** desde el #20, así que no aparece en el diff del #23.
- **Archivo:** `apps/api/src/modules/auth/internal/credential-attempts.ts:219-257`
- **Por qué importa:** el conflicto cruzó el motivo `partial` con el reloj. Si se pierde `partial`, un acierto parcial cuenta como fallo.
- **Qué comprobar:** `partial` sigue excluido en las líneas 239 y 257, y los contadores usan `${now}`.

### 3. Tests sin contraseñas literales · 5 min

- **Commit:** `9d71753`. Es el conflicto del rebase sobre el reloj.
- **Archivo:** `apps/api/src/modules/auth/password.int.test.ts`, tests 8 (`:359`), 16 (`:476`) y 26 (`:836`)
- **Por qué importa:** son solo tests, pero se resolvieron a mano cuatro bloques. Un error aquí deja un test que ya no prueba la espera.
- **Qué comprobar:** cada bloque conserva `withFrozenClock` y usa `WRONG`.

## Riesgo alto

### 4. Quién puede borrar el 2FA de otro · 10 min

- **Archivos:** `internal/mfa.service.ts:222-257`, `internal/mfa.controller.ts:159-176`
- **Por qué importa:** un fallo aquí da toma de cuenta. Es la única ruta que borra el 2FA de un tercero.
- **Qué comprobar:** el orden es permiso, paso reciente y después la búsqueda del objetivo. Otra organización da 404. El actor no puede borrar el propio.

### 5. Enrolamiento · 12 min

- **Archivos:** `internal/mfa.controller.ts:42-88`, `internal/mfa.service.ts:101-162`
- **Por qué importa:** es donde nace el secreto, y las líneas 110-114 impiden sobrescribir un 2FA confirmado.
- **Qué comprobar, y decidir:** `enroll` acepta el alcance `full` sin pedir de nuevo la contraseña. Alguien con una sesión robada de un usuario no ADMIN podría activar el 2FA y dejar fuera a su dueño. Hay recuperación con `mfa-reset`. Confirma si aceptas ese riesgo.

### 6. Verificación y consumo de códigos · 12 min

- **Archivo:** `internal/mfa.service.ts:166-189` y `:294-337`
- **Por qué importa:** los códigos deben servir una sola vez, también con dos usos simultáneos.
- **Qué comprobar:** los dos `UPDATE` condicionales de las líneas 305-314 y 325-335, y la búsqueda acotada por `user_id`. El consumo ocurre fuera de la transacción de la línea 183: si esta falla, el código queda gastado. Tests en `mfa.int.test.ts:413`, `:441` y `:497`.

### 7. Criptografía · 10 min

- **Archivos:** `apps/api/src/infra/crypto/secret-box.ts:17-36`, `apps/api/src/infra/crypto/totp.ts:36-55`
- **Por qué importa:** el TOTP está implementado a mano, y un error aquí invalida el segundo factor.
- **Qué comprobar:** IV aleatorio por cada cifrado, tag de GCM verificado y comparación en tiempo constante. `verifyTotp` recorre toda la ventana. Una llave retirada hace lanzar a `openSecret` (línea 30): revisa ese caso al planear una rotación.

### 8. Llaves y configuración · 8 min

- **Archivos:** `apps/api/src/infra/config/config.ts:37-44`, `:79-82` y `:178-189`; `internal/mfa.service.ts:71-84`
- **Por qué importa:** una llave efímera en producción dejaría a todos sin 2FA en cada reinicio.
- **Qué comprobar:** la API no arranca sin llaves fuera de development o test.

### 9. Contadores del 2FA · 15 min

- **Archivo:** `internal/mfa-attempts.ts:93-126` y `:195-261`; valores en `internal/auth-policy.ts:36-51`
- **Por qué importa:** es el freno contra la fuerza bruta de códigos de 6 dígitos.
- **Qué comprobar:** el lock por usuario, que PENDING cuente como fallo, que el tope por sesión se aplique antes de verificar, y que `failuresSinceReset` no mezcle los dos tipos. Tests en `mfa.int.test.ts:665`, `:857`, `:930` y `:959`.

## Riesgo medio

### 10. Alcance y sesión · 10 min

- **Archivos:** `internal/account-state.ts:48-53`, `internal/session.service.ts:75`, `:141` y `:159`, `internal/auth.controller.ts:234-241`, `internal/mfa.service.ts:353-362`
- **Por qué importa:** si el refresh pierde la verificación, o la conserva de más, cambia el alcance del token.
- **Qué comprobar:** un código de recuperación deja la sesión verificada sin contar como paso reciente: es el `coalesce` de la línea 359.

### 11. Resets y desbloqueo · 8 min

- **Archivos:** `internal/password.service.ts:99` y `:249`, `internal/mfa-attempts.ts:45-57`, `internal/mfa.service.ts:380-401`, `apps/api/src/cli/unlock-user-core.ts:60-66`
- **Por qué importa:** reinician contadores. Usados de más, anulan el freno.
- **Qué comprobar:** solo se llaman en resets verificados. Tests en `mfa.int.test.ts:1054`, `:1083`, `:1106` y `:1114`.

### 12. Tests del acierto parcial · 10 min

- **Archivo:** `apps/api/src/modules/auth/mfa.int.test.ts:721-745`, `:1147-1190` y `:1193-1231`
- **Por qué importa:** son la red de seguridad del ítem 1.
- **Qué comprobar:** el test 33 llega al caso quitándole el rol a un ADMIN enrolado. Un vendedor también puede enrolarse por la API, así que el camino es real.

### 13. Migraciones · 5 min

- **Archivos:** `packages/db/migrations/0007_mfa_recovery_and_step_up.sql`, `0008_mfa_attempt.sql`, `packages/db/src/schema/identity.ts:163-187`
- **Por qué importa:** son irreversibles en producción.
- **Qué comprobar:** `key_id NOT NULL` sin valor por defecto es válido solo porque no hay datos previos. Las claves foráneas son `no action`, así que un usuario o una sesión con intentos no se pueden borrar. La purga a 90 días está en el nivel 2.

## Riesgo bajo

### 14. Límite de ráfagas · 2 min

- **Archivo:** `apps/api/src/app.ts:24`
- **Qué comprobar:** `mfa-reset` entra como ruta de credenciales.

### 15. Auditoría · 5 min

- **Archivos:** `packages/shared/src/audit-actions.ts:18-20`, `apps/api/src/infra/audit/allowlists.ts`
- **Qué comprobar:** ningún evento lleva secreto ni código.

### 16. Documentos · 40 min

- `docs/adr/025-codigos-de-recuperacion-y-paso-reciente.md`, 110 líneas: 15 min.
- `docs/runbooks/admin-bloqueado.md`, 137 líneas: 15 min, porque se usará bajo presión.
- `docs/seguridad/modelo-amenazas.md`, desde R-04 (línea 75): 10 min.

## No hace falta leer

Los 3 snapshots de migración, autogenerados (+4.118 líneas), y `_journal.json`.

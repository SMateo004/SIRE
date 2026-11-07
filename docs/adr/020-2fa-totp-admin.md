# ADR-020: Segundo factor TOTP para administradores

- **Estado**: Aceptado (2026-10-30, 0B.0). **§5 (códigos de recuperación) reemplazada por [ADR-025](025-codigos-de-recuperacion-y-paso-reciente.md)** (aceptado el 06/11/2026): 16 caracteres guardados con HMAC-SHA256 con clave del servidor, en lugar de argon2id. ADR-025 suma además el paso reciente con TOTP para el reset y los cambios de roles.
- **Relacionado**: ADR-005, ADR-006, ADR-019, ADR-021; tablas `user_mfa`, `user_mfa_recovery_code` (0A.3); `docs/inventario-implementacion.md` AUTH-07, SEC-03; pregunta E-23 de `docs/auditoria-flujos.md`

## Contexto

Una cuenta ADMIN puede ver costos, cambiar permisos, anular y autorizar ventas bajo margen. Con una contraseña robada alcanza para hacer todo eso. FLUJOS F1 pide 2FA para el admin. La pregunta E-23 (si cada admin tiene un celular propio) sigue abierta; la mitigación está en §5.

## Decisión

1. **Algoritmo:** TOTP según RFC 6238, con HMAC-SHA1, 6 dígitos, pasos de 30 s y tolerancia de **±1 paso**. Es lo que entienden Google Authenticator, Microsoft Authenticator, Aegis y similares.
   - **Implementación propia** con `node:crypto` (HMAC más truncamiento dinámico, unas 40 líneas), validada con los **vectores de prueba del Apéndice B de RFC 6238**. Evita sumar una dependencia para algo tan corto y bien especificado.
2. **Reutilización:** `user_mfa.last_used_step` guarda el último paso aceptado; un código del mismo paso o de uno anterior se rechaza.
3. **Secreto:** 20 bytes aleatorios (160 bits), **cifrados con AES-256-GCM** antes de guardarlos en `totp_secret_encrypted`.
   - La llave viene de `MFA_ENCRYPTION_KEY` (32 bytes en base64). El valor cifrado lleva el id de la llave, para poder rotarla y descifrar con la anterior.
   - Sin la llave, la API no arranca (validación de configuración, 0A.4).
4. **Enrolamiento:** `POST /auth/mfa/enroll` devuelve la URI `otpauth://totp/SIS%20REP:<usuario>?secret=…&issuer=SIS%20REP`; el QR lo dibuja la web.
   - `POST /auth/mfa/enroll/confirm` con un código válido fija `confirmed_at` y entrega **10 códigos de recuperación**, que se muestran **una sola vez**.
5. **Códigos de recuperación:** 10 caracteres del alfabeto sin ambiguos de ADR-019, guardados con argon2id. Cada uno sirve **una sola vez** y reemplaza al código TOTP en el login.
   - Regenerarlos (`POST /auth/mfa/recovery-codes`) invalida los anteriores; exige una sesión completa más un código TOTP vigente.
6. **Obligatorio para ADMIN:** un usuario con ADMIN y sin 2FA confirmado solo obtiene el alcance `mfa_enroll` (ADR-005). Para el resto es opcional, y más adelante se podrá exigir por configuración.
7. **Recuperación del acceso:**
   - con un código de recuperación;
   - por otro admin con `usuario.gestionar` (`POST /users/{id}/mfa-reset`), que borra el 2FA, revoca las sesiones, obliga a enrolar de nuevo y queda auditado;
   - si es el **único** admin y perdió celular y códigos: comando **`reset-mfa`** en el servidor (como `create-admin`), que exige acceso a la máquina y queda auditado.
8. **Rate limit:** los intentos de código TOTP cuentan para el retraso progresivo de ADR-005.

## Alternativas descartadas

- **SMS:** no hay proveedor, cuesta por mensaje y es vulnerable a la duplicación de SIM.
- **Correo:** no hay correo en el MVP.
- **Passkeys / WebAuthn:** es lo más fuerte, pero va en v2 (`PLAN_DE_TRABAJO.md` §5).
- **Una librería TOTP:** sería una dependencia más para unas 40 líneas verificables con los vectores del RFC.

## Consecuencias

- Cada admin necesita una app de autenticación en un celular propio (E-23). Si no lo tiene, el comando `reset-mfa` evita perder el acceso, pero cada uso queda auditado.
- `MFA_ENCRYPTION_KEY` entra en la gestión de secretos (SEC-14) y en el backup de configuración: sin ella, ningún admin puede verificar su código.

## Verificación (tests de 0B)

- Los vectores de RFC 6238 (SHA-1) dan los códigos esperados.
- Tolerancia: se aceptan ±1 paso; ±2 pasos se rechaza.
- Un código ya usado (mismo paso) es rechazado.
- Cada código de recuperación sirve una vez; regenerarlos invalida los anteriores.
- Un admin sin 2FA confirmado no puede pasar de `mfa_enroll`.
- El secreto no se guarda en claro; con otra llave, el descifrado falla.
- `mfa-reset` y `reset-mfa` revocan las sesiones y dejan el evento de auditoría.
- El secreto TOTP y los códigos no aparecen ni en los logs ni en la auditoría.

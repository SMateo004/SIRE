# ADR-018: Estaciones compartidas y PIN por vendedor

- **Estado**: Aceptado (2026-10-26, HITO 1). El ADR-005 (autenticación), todavía sin escribir, deberá incorporarlo.
- **Relacionado**: `CLAUDE.md` §4; `PLAN_DE_TRABAJO.md` D-06 y §3.3; `FLUJOS.md` F1, F7 y F12; tablas `user_pin` y `auth_session` (0A.3)

## Contexto

Varios vendedores pueden compartir una PC (D-06). Si cada uno tuviera que iniciar sesión con contraseña en cada venta, no se cumpliría la meta de < 30 s. Si vendieran todos con la sesión de uno, la auditoría registraría al vendedor equivocado. Un PIN es más débil que una contraseña, así que hay que acotarlo.

## Decisión

1. **`workstation`** (conceptual `estacion`): `branch_id`, `name`, `active`, `registered_by`, `registered_at`.
   - El admin registra la PC desde esa misma PC (`estacion.gestionar`). El servidor emite un **token de estación**: secreto aleatorio en una cookie `HttpOnly; Secure; SameSite=Strict`, guardado como hash, revocable.
   - Sin token de estación válido, el PIN no sirve.
2. **Sesión de la estación:** la abre un usuario con contraseña (y 2FA si es admin). Fija la sucursal y sostiene la conexión, pero **no** firma ventas.
3. **PIN por acción:** confirmar una venta exige el PIN del vendedor.
   - El servidor lo verifica (argon2id, `user_pin`) y devuelve un token de autorización de un solo uso, ligado a esa venta, ese vendedor y esa estación.
   - La venta guarda `seller_user_id` (el del PIN), `workstation_id` y el usuario de la sesión.
4. **Límites:**
   - PIN de 6 dígitos; bloqueo del PIN tras 5 intentos fallidos.
   - Bloqueo de la estación por inactividad (tiempo configurable).
   - El admin puede bloquear a distancia un PIN o una estación.
   - Cada uso, fallo y bloqueo queda en `audit_event` (categoría `security`).
5. **Quién usa cada estación:** lista de usuarios permitidos por estación, configurable por el admin. Un PIN válido de un usuario no permitido en esa estación es rechazado.
6. **Autorización bajo margen:** usa el mismo mecanismo de verificación de PIN, pero con el PIN de un usuario que tenga `venta.bajo_margen`. Si el dueño quiere un PIN distinto para autorizar que para vender queda abierto; el modelo lo admite agregando un segundo hash.

## Alternativas descartadas

- **Cambio de usuario con contraseña completa en cada venta:** no cumple los 30 s.
- **Una sesión por vendedor abierta en pestañas:** es fácil vender con la pestaña equivocada, y la auditoría queda mal.
- **PIN válido en cualquier PC:** un PIN de 6 dígitos expuesto en internet es atacable; la estación registrada lo acota.
- **Passkeys o biometría:** se dejan para v2 (`PLAN_DE_TRABAJO.md` §5).

## Consecuencias

- Hace falta un flujo de registro de estación y una pantalla de gestión (F12).
- Borrar las cookies del navegador "desregistra" la PC; el admin la vuelve a registrar.

## Verificación

- Integración: el PIN correcto sin token de estación es rechazado.
- Integración: 5 PIN fallidos bloquean ese PIN; el sexto, aunque sea correcto, es rechazado.
- Integración: la venta confirmada con el PIN de B en una sesión abierta por A queda a nombre de B, con la estación registrada.
- Integración: un token de autorización reutilizado o usado en otra venta es rechazado.

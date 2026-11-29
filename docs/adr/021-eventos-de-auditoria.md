# ADR-021: Eventos de auditoría y lista permitida de campos

- **Estado**: Aceptado (2026-10-30, 0B.0). **Complementa ADR-007 sin modificarlo:** ADR-007 decide la tabla y su inmutabilidad; este ADR decide cómo se escribe y qué se escribe.
- **Relacionado**: ADR-005, ADR-006, ADR-007, ADR-020; `docs/inventario-implementacion.md` AUD-01..03, SEC-10, SEC-11

## Contexto

`audit_event` existe desde 0A.3: solo admite inserciones, el rol de la app no puede hacer UPDATE, DELETE ni TRUNCATE, y un trigger lo impide también al dueño. Hasta hoy solo `create-admin` escribe en ella, con un insert directo. 0B suma los eventos de seguridad y de administración, y necesita reglas comunes para no filtrar secretos y para que ningún evento se pierda.

## Decisión

1. **Un solo punto de escritura:** `AuditService.record(tx, event)` en la infraestructura de la API. Recibe la **transacción de la mutación**: si la mutación hace rollback, el evento también. Ningún módulo inserta en `audit_event` directamente. Una regla de lint prohíbe importar la tabla fuera de `AuditService`.
2. **Lista permitida por entidad:** cada `entity_type` declara qué campos pueden ir en `before`/`after`. Un campo que no está en la lista no se escribe. Así, agregar una columna nunca la lleva a la auditoría por accidente.
   - **Nunca permitidos:** `password_hash`, `pin_hash`, `totp_secret_encrypted`, `code_hash`, `token_hash` ni ningún token, contraseña, PIN o código.
3. **Contexto obligatorio:** `organization_id`, `actor_user_id` (nulo solo en comandos de servidor y procesos del sistema), `request_id`, `ip`, `user_agent` y `branch_id` cuando aplica. Lo completa un interceptor; el caso de uso no lo arma a mano.
4. **Catálogo de acciones:** cerrado y versionado en `packages/shared`. Una acción desconocida es un error de tipos.

   | Categoría | Acciones (0B) |
   |---|---|
   | `security` | `auth.login_succeeded`, `auth.locked`, `auth.unlocked`, `auth.suspicious_attempts`, `auth.refresh_reuse_detected`, `auth.logout_all`, `auth.password_changed`, `auth.password_reset`, `mfa.enrolled`, `mfa.recovery_codes_regenerated`, `mfa.reset`, `pin.set`, `pin.locked`, `pin.unlocked`, `pin.authorization_granted`, `station.registered`, `station.revoked`, `user.bootstrap_admin`, `user.admin_created` |
   | `domain` | `user.created`, `user.updated`, `user.deactivated`, `user.reactivated`, `role.created`, `role.updated`, `role.permissions_changed`, `role.assigned`, `role.unassigned`, `setting.changed`, `stock.adjusted`, `purchase.created`, `sale.created`, `sale.below_margin_authorized`, `sale.voided`, `sale.returned`, `quote.created`, `quote.converted`, `price.changed` |

5. **Volumen:** los intentos de login fallidos normales van a `login_attempt`, no a la auditoría. La auditoría registra los hechos que alguien tiene que poder revisar: bloqueo, desbloqueo, intentos sospechosos sobre ADMIN y reutilización de refresh.
6. **Lectura:** `GET /audit-events` con `auditoria.ver`, filtros por fecha, actor, entidad y acción, paginación por cursor y orden descendente por fecha. Exportar (`auditoria.exportar`) y el visor llegan en el HITO 7.

## Alternativas descartadas

- **Interceptor que audita después de responder:** si falla, la mutación ya quedó hecha y el evento se pierde (ADR-007).
- **Lista de campos prohibidos en lugar de permitidos:** una columna nueva con un secreto entraría por defecto.
- **Auditar cada intento fallido:** llena la tabla con ruido y no agrega valor sobre `login_attempt`.

## Consecuencias

- Cada caso de uso que modifica datos tiene que llamar a `record` y declarar su lista permitida.
- `create-admin` deja de insertar a mano y pasa a usar `AuditService`.

## Verificación (tests de 0B)

- Una mutación con rollback no deja evento; con commit, el evento existe.
- Serializar un `app_user`, un `user_pin` o un `user_mfa` para la auditoría nunca incluye sus columnas secretas, aunque estén en el objeto.
- Una acción fuera del catálogo no compila.
- Cada caso de uso de 0B (login, bloqueo, reutilización, cambio de contraseña, 2FA, PIN, roles, usuarios) deja exactamente el evento esperado, con su actor.
- `GET /audit-events` sin `auditoria.ver` → 403; con el permiso, filtra y pagina.

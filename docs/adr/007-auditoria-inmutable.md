# ADR-007: Auditoría inmutable

- **Estado**: Aceptado (2026-10-25)
- **Relacionado**: `CLAUDE.md` §3 ("Auditoría total"); `FLUJOS.md` §0, §4; ADR-001, ADR-003, ADR-006

## Contexto

Toda acción que cambia stock, precio, costo, permisos o dinero tiene que dejar registro de quién, qué, cuándo, y del antes y el después. En este rubro, las amenazas más probables son internas: anulaciones para quedarse con el efectivo, ajustes que tapan faltantes, ventas bajo margen a conocidos (SEC-17). Un registro que se puede editar o perder no sirve de prueba.

## Decisión

1. **Tabla `audit_event`, de solo inserción**:
   `id` (UUIDv7), `organization_id`, `branch_id?`, `occurred_at` (UTC), `actor_user_id?` (nulo si lo genera el sistema), `approver_user_id?` (PIN o elevación), `category` (`domain` | `security`), `action` (por ejemplo `sale.voided`, `stock.adjusted`, `role.permissions_changed`, `auth.refresh_reuse_detected`), `entity_type`, `entity_id`, `before` JSONB?, `after` JSONB?, `reason?`, `request_id`, `ip`, `user_agent`.
2. **Escritura en la misma transacción** que la mutación, con `AuditService.record(uow, event)`. Si la mutación hace rollback, el evento también; si hace commit, el evento existe siempre. No se usa un interceptor asíncrono ni una cola.
3. **Inmutabilidad en la base**:
   - Al rol de la app (`app_rw`) se le quitan `UPDATE`, `DELETE` y `TRUNCATE` sobre `audit_event`.
   - Un trigger `BEFORE UPDATE OR DELETE` lanza una excepción. Es una segunda barrera, por si alguna vez se otorgan permisos por error.
   - Solo `app_owner`, que se usa únicamente para migraciones, podría desactivar el trigger, y eso queda en el log de PostgreSQL. El hash encadenado que lo haría detectable llega en v2 (AUD-04).
   - El mismo patrón se aplica a `stock_movement` (ADR-003).
4. **Qué nunca se guarda**: hash de contraseña o PIN, secreto TOTP, códigos de recuperación, tokens, cookies ni cuerpos de autenticación. Cada tipo de entidad declara una lista de campos auditables (**lista permitida**, no lista de excluidos). Un campo nuevo no aparece en la auditoría hasta que alguien lo agregue a esa lista a propósito.
5. **Qué se audita**:
   - **Siempre**: toda mutación de stock, precio, costo, compras, ventas, anulaciones, devoluciones, transferencias, ajustes, usuarios, roles, permisos, sucursales, ubicaciones, atributos y configuración.
   - **De seguridad**: login fallido o bloqueado, 2FA, reutilización de refresh, PIN fallido y autorizaciones concedidas.
   - **Lecturas**: solo `audit.export`. Las lecturas comunes no se auditan, para no generar ruido.
6. **Consulta**: índices en `(organization_id, occurred_at desc)`, `(entity_type, entity_id)` y `(actor_user_id, occurred_at)`. Ver la auditoría exige `auditoria.ver`; el nombre definitivo del permiso se fija en ADR-006.
7. **Retención**: indefinida en el MVP. Cuando el volumen lo pida, se particiona por mes (ADR aparte).

## Alternativas descartadas

- **Auditoría por triggers genéricos sobre cada tabla**: captura todo, pero no sabe quién fue (el usuario de la app no es el usuario de la BD), ni el motivo, ni quién aprobó; además genera ruido.
- **Event sourcing completo**: es demasiado para el plazo. El kardex ya es un registro de eventos donde hace falta.
- **Logs de aplicación como auditoría**: se rotan, se pierden y se pueden editar en el servidor.

## Consecuencias

- Cada caso de uso que modifica datos tiene que llamar a `AuditService.record` de forma explícita. Lo verifica un test de integración por cada caso de uso crítico.
- El tamaño de la tabla crece con el uso; se vigila con OBS-04.

## Verificación

- Integración: `UPDATE`, `DELETE` y `TRUNCATE` sobre `audit_event` con `app_rw` fallan.
- Integración: una mutación que hace rollback no deja evento; una que hace commit, sí.
- Unit: serializar una entidad `user` para la auditoría nunca incluye `password_hash`, `totp_secret` ni `pin_hash`, aunque estén en el objeto.
- Por caso de uso crítico (venta, anulación, devolución, ajuste, transferencia, cambio de permisos): el test verifica el evento esperado, su actor y su aprobador.

# ADR-032: Usuarios y roles desde la interfaz, solo ADMIN

- **Estado**: Propuesto (OLEADA 3), pendiente de confirmación del dueño.
- **Relacionado**: CLAUDE.md §3 y §4; ADR-006; ADR-024; ADR-025 §2; ADR-031; `docs/runbooks/admin-bloqueado.md`

## Contexto
Hasta ahora los usuarios y los permisos solo se tocaban por consola. CLAUDE.md §3 y §4 piden roles editables desde la UI y que el admin configure sin tocar código.

## Decisión
1. **Solo ADMIN** (lo comprueba el servicio, además de `usuario.gestionar` / `rol.gestionar`) y **toda acción que cambia algo pide el paso reciente** (TOTP, ADR-025 §2). Leer no lo pide.
2. **Alta**: usuario, nombre, rol y, si el rol es de sucursal, la sucursal. La contraseña temporal sale **una sola vez** en la respuesta (`Cache-Control: no-store`), obliga a cambiarla al entrar y no pasa por el registro ni por la auditoría.
3. **Desactivar** (con motivo) cierra las sesiones; **reactivar** entrega una contraseña temporal nueva. Resetear contraseña y 2FA reutilizan los endpoints y la consola existentes (el reset de contraseña pide la contraseña de quien lo hace).
4. **Invariantes**: nadie se desactiva a sí mismo ni se quita su rol ADMIN; no se desactiva ni degrada al último ADMIN que puede entrar (cerrojo `pg_advisory_xact_lock` por organización contra la carrera de dos ADMIN que se desactivan a la vez).
5. **El rol ADMIN no se da por la interfaz** (`ADMIN_ROLE_CONSOLE_ONLY`): solo `create-user` con `--confirm`. Sus permisos están **bloqueados** (`ROLE_LOCKED`).
6. **Matriz de permisos editable** para los demás roles: un rol de sucursal solo admite permisos de sucursal; claves desconocidas se rechazan; el motivo es obligatorio; se sube `perm_version` para invalidar los tokens.
7. Crear o renombrar roles queda en backlog.
8. **Dar o quitar un rol pide motivo** (3 letras o más) igual que editar la matriz: cambia lo que alguien puede hacer. El motivo y quién lo hizo quedan en el evento (S-25). Revisión de seguridad con tests en `users-roles-security.int.test.ts` (S-26): el rol ADMIN no se da ni se edita por ningún camino, lo que el ADMIN se asigna a sí mismo se audita, ninguna respuesta lleva hashes y la contraseña temporal sale solo en el alta y la reactivación; el logger redacta `temporaryPassword` y `actorPassword`.

## Consecuencias
Los roles provisionales Vendedor y Almacenista (CLAUDE.md §4) se pueden ajustar desde la UI antes de que el dueño los confirme (E-28). Cambiar un rol afecta a todos sus usuarios en su próxima acción.

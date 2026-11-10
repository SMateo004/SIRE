# ADR-006: Autorización (RBAC que deniega por defecto)

- **Estado**: Aceptado (2026-10-30, 0B.0).
- **Relacionado**: `CLAUDE.md` §4 y §8; `FLUJOS.md` §1; ADR-005, ADR-014, ADR-018, ADR-021; `docs/inventario-implementacion.md` RBAC-01..05, USR-01..03

## Contexto

Hasta 0A.5, cada rol se asigna por sucursal (`user_branch_role`), y el rol de administrador se reconoce por `is_system`. Eso deja tres problemas abiertos:

- un administrador tiene que estar asignado en cada sucursal, y una sucursal nueva lo deja afuera;
- el nombre del rol se puede editar, así que no sirve para identificarlo;
- la tabla `permission` está vacía.

## Decisión

### 1. Alcance de los roles

- `role.scope` = **`ORGANIZATION`** | **`BRANCH`**.
- **`user_role_assignment`** (`id`, `user_id`, `role_id`, `branch_id` nullable) **reemplaza** a `user_branch_role`:
  - rol `ORGANIZATION` → `branch_id` nulo: vale en todas las sucursales, también en las futuras;
  - rol `BRANCH` → `branch_id` obligatorio;
  - la regla la garantizan el servicio y un trigger, y hay un único `(user_id, role_id, coalesce(branch_id, …))`.
- **Sin migración de datos:** la migración elimina `user_branch_role` y crea la tabla nueva. No hay datos reales todavía (D-01), así que en desarrollo se vuelve a correr `db:reset` + `db:seed`, y en una instalación nueva, `create-admin`.

### 2. Clave estable del rol del sistema

- `role.system_key` (texto, único por organización, nullable). El administrador es **`ADMIN`**.
- Reemplaza a `is_system` en `create-admin`, en el seed y en las invariantes. El nombre se puede editar; la clave no.
- Un rol con `system_key` no se puede borrar ni cambiar de alcance. `ADMIN` es siempre `ORGANIZATION`.

### 3. Permisos efectivos

- En una sucursal: los permisos de todos los roles `ORGANIZATION` del usuario, más los de sus roles `BRANCH` en esa sucursal.
- **ADMIN tiene filas explícitas** en `role_permission` con todo el catálogo (auditable). Cada migración que agrega un permiso se lo asigna a ADMIN, y un test falla si a ADMIN le falta alguno.
- **Invariante:** siempre hay al menos un usuario activo con ADMIN. Quitar la última asignación de ADMIN o desactivar al último admin → 409.

### 4. Aplicación

- **Denegar por defecto:** un guard global exige `@RequirePermission('clave')` o `@Public()` en cada ruta. Un meta-test hace fallar CI si una ruta no declara ninguno.
- **Alcance del permiso:** cada permiso es **O** (se evalúa contra la organización) o **S** (contra la sucursal del recurso o la activa).
- Un recurso de una sucursal donde el usuario no tiene el permiso responde **404**, no 403, para no revelar que existe.
- **Campos sensibles:** los serializadores dependen del permiso (`producto.ver_costo`, `margen.ver`). El campo **no viaja**: no se manda nulo ni se oculta en el frontend.
- **Invalidación:** cualquier cambio de roles o de permisos de un usuario incrementa `app_user.perm_version`. ADR-005 lo compara en cada request, así que el cambio vale desde el siguiente.
- Las claves se escriben en español, tal como las define `CLAUDE.md` (ADR-014). El catálogo vive en `packages/shared` y una migración lo siembra.

### 5. Catálogo (49 permisos) y roles por defecto

**A** = Admin (`ADMIN`, ORGANIZATION) · **V** = Vendedor (BRANCH) · **AL** = Almacenista (BRANCH). V y AL son provisionales hasta E-28 (`role.provisional`) y el admin los puede editar.

**Alcance:** **O** = organización · **S** = sucursal. ✓ = fuente explícita (CLAUDE o FLUJOS); [S] = supuesto, porque los documentos no lo dicen.

| Módulo | Permiso | Alcance | A | V | AL |
|---|---|---|---|---|---|
| Usuarios | `usuario.gestionar` · `rol.gestionar` · `sesion.gestionar` · `estacion.gestionar` | O | ✓ | | |
| Sucursales / config | `sucursal.gestionar` · `ubicacion.gestionar` · `configuracion.gestionar` | O | ✓ | | |
| Catálogo | `producto.ver` | O | ✓ | ✓ | ✓ |
| | `producto.crear` · `producto.editar` · `atributo.gestionar` · `categoria.gestionar` · `marca.gestionar` · `vehiculo.gestionar` · `compatibilidad.gestionar` · `equivalencia.gestionar` · `importacion.ejecutar` | O | ✓ | | |
| Costos y precios | `producto.ver_costo` · `margen.ver` · `precio.editar` | O | ✓ | | |
| Inventario | `stock.ver` · `stock.ver_otras_sucursales` (solo cantidad) | S | ✓ | ✓ | ✓ |
| | `stock.ver_ubicacion_otras` · `stock.ajustar` · `stock.ajuste.aprobar` · `conteo.gestionar` · `incidencia.resolver` | S | ✓ | | |
| | `stock.reubicar` | S | ✓ | | ✓ |
| Transferencias | `transferencia.solicitar` · `transferencia.enviar` · `transferencia.recibir` · `transferencia.cancelar` | S | ✓ | | |
| Compras | `proveedor.gestionar` · `tipo_cambio.gestionar` · `compra.crear` · `compra.registrar_costo` · `compra.confirmar` · `compra.anular` | O | ✓ | | |
| | `compra.recepcionar` | S | ✓ | | ✓ |
| Ventas | `venta.crear` | S | ✓ | ✓ | |
| | `venta.descuento` · `venta.bajo_margen` · `venta.anular` · `venta.devolver` · `venta.factura_fisica.editar` | S | ✓ | | |
| Clientes | `cliente.gestionar` | O | ✓ | [S] | |
| Auditoría / reportes | `auditoria.ver` · `auditoria.exportar` · `reporte.ver` | O | ✓ | | |

**Número de factura física:** quien tiene `venta.crear` registra `numero_factura_fisica` **una sola vez**, mientras esté vacío. Cambiar un número ya registrado exige `venta.factura_fisica.editar` (solo ADMIN) y deja un evento con el antes y el después (ADR-021).

Algunos permisos pertenecen a funciones de v1.1 (`stock.ajuste.aprobar`, `conteo.gestionar`, `cliente.gestionar`). Se siembran ahora para que los roles queden completos.

**Reducción del 2026-11-09 (B6-21, aprobada en la revisión de 0B.6):** a Vendedor se le quitó `transferencia.solicitar`, y conserva `stock.ver_otras_sucursales` y `cliente.gestionar`. A Almacenista se le quitaron `transferencia.solicitar`, `transferencia.enviar` y `transferencia.recibir`, y conserva `stock.ver_otras_sucursales`. Desde entonces, por defecto solo ADMIN opera transferencias, hasta que el admin asigne esos permisos a un rol. La migración 0012 lo aplica a las organizaciones existentes y sube `perm_version` de sus usuarios. No deja evento de auditoría, porque no hay datos reales (D-01).

## Alternativas descartadas

- **"Admin puede todo" implícito, sin filas en `role_permission`:** no se puede auditar, y un bug en la comparación concede todo.
- **Conservar `user_branch_role` y asignar el admin en cada sucursal:** una sucursal nueva queda sin administrador hasta que alguien lo asigne.
- **RLS en PostgreSQL para las sucursales:** se descartó en ADR-002/SEC-06 (v1.1). Ver las cantidades de otras sucursales es legítimo, y RLS no sirve para ocultar campos.

## Consecuencias

- `create-admin` y `db:seed` pasan a usar `system_key = 'ADMIN'` y una asignación `ORGANIZATION`.
- Agregar un permiso exige una migración: el catálogo en `shared` más la fila de ADMIN.
- `docs/equivalencias-tablas.md`: `usuario_rol_sucursal` pasa a `user_role_assignment`.

## Cierre de 0B.6 (2026-11-09)

**Quedó:**

- Cada ruta declara `@Public`, `@Self` o `@RequirePermission`. La API no arranca con una ruta sin declarar, y un meta-test lo revisa en CI. `@Self` es la tercera forma, que §4 no preveía: la cuenta sale de la sesión y el cuerpo y la query rechazan campos de identidad ajena.
- Un recurso de otra sucursal u organización responde el mismo 404 que uno inexistente.
- `@SensitiveFields` saca del JSON los campos sin permiso, con un barrido estático sobre OpenAPI y uno dinámico sobre las rutas GET.
- `create-user`, provisional hasta la API de usuarios. Un ADMIN adicional exige `--confirm` y deja `user.admin_created` (amplía ADR-021).

**Se movió:**

- La API de usuarios y roles y `GET /audit-events` pasan al HITO 3.
- El meta-test de que toda acción con paso reciente lo declare (ADR-025) pasa al HITO 3, con esas rutas.

**Provisionales:** Vendedor y Almacenista (`role.provisional = true`), con los permisos de §5, hasta E-28. Admin no lo es.

**Abierto:** un permiso de organización dado por un rol de sucursal hoy no es efectivo. Vendedor y Almacenista tienen `producto.ver` así; se decide antes de la primera ruta de productos (`PLAN.md` §1).

## Verificación (tests de 0B)

- **Meta-test:** toda ruta declara `@RequirePermission`, `@Self` o `@Public`.
- ADMIN tiene el catálogo completo; un rol `ORGANIZATION` con sucursal, o un `BRANCH` sin ella, es rechazado.
- IDOR: un recurso de otra sucursal sin permiso → 404.
- Quitar un permiso vale desde el siguiente request (`perm_version`).
- No se puede quitar al último admin.
- `numero_factura_fisica`: el vendedor lo registra una vez; un segundo cambio sin `venta.factura_fisica.editar` → 403; con ADMIN → evento con antes y después.
- **Campos de costo:** un empleado sin `producto.ver_costo` no recibe campos `cost*`/`margin*` en ninguna respuesta. Es un barrido de todas las respuestas del e2e. En 0B prueba el mecanismo con un controlador de prueba; el HITO 4 lo cumple con productos reales.

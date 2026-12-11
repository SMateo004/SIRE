# Decisiones pendientes para el dueño (SUPUESTOS del modo autónomo)

Cada entrada es un valor conservador elegido sin respuesta del dueño, configurable en `organization_setting` y con la pregunta que lo cierra.

| # | Tema | Supuesto adoptado | Dónde se cambia | Pregunta para el dueño |
|---|---|---|---|---|
| S-1 | Margen al cambiar un precio | Se avisa si el precio queda bajo el mínimo en **cualquier** sucursal con costo (lo que ya hacía) | Configuración → «Reglas del negocio» (`pricing.margin_scope`: `ANY_BRANCH` / `CENTRAL_ONLY`) | ¿El aviso del margen debe mirar todas las sucursales con costo o solo la central? |
| S-2 | Hasta cuándo se anula una venta | Una venta de **cualquier fecha** (lo que ya hacía) | `sales.void_window`: `ANY_DATE` / `SAME_DAY` / `OPEN_CASH` | ¿Se anula solo el mismo día, mientras la caja de ese día siga abierta, o siempre? Pasado ese límite, ¿solo devolución? |
| S-3 | Dónde se repone una devolución | La ubicación que indica quien devuelve, que la pantalla toma de la línea vendida y la API exige que sea la que el producto tiene en esa sucursal (lo que ya hacía) | `sales.return_location`: `INDICATED` / `PRODUCT_ZONE` | Con una sola ubicación por sucursal (D-07), ¿la devolución debe reponer siempre en la ubicación actual del producto, sin elegir? |
| S-4 | Permiso para devolver una venta de otra sucursal (H2) | **El más estricto**: `venta.devolver` en la sucursal de la venta **y** en la que repone. Cambia el comportamiento anterior (bastaba la que repone) por decisión expresa del responsable | `sales.return_permission`: `SALE_AND_RESTOCK_BRANCH` / `RESTOCK_BRANCH` | ¿Quien devuelve en una sucursal puede registrar el reintegro de una venta hecha en otra, o hace falta permiso en ambas? |

Sin tocar, por instrucción: IVA/IT (16 %, lectura A del margen), contabilidad de devoluciones y permisos de dinero siguen como estaban.

## Oleada 2: transferencias entre sucursales

| # | Tema | Supuesto adoptado | Dónde se cambia | Pregunta para el dueño |
|---|---|---|---|---|
| S-5 | Costo de la mercadería transferida | El destino entra con el **costo promedio del origen al momento del envío**, congelado por línea; el promedio del destino lo recalcula la misma función que en compras. Si el origen no tiene costo, el envío se rechaza (409) | Código (`StockService.movementCost`); no es configurable | ¿Se transfiere al costo promedio del origen, o hay que sumar flete interno? |
| S-6 | Envío parcial | Se puede enviar **menos** de lo pedido (nunca más). Lo no enviado no genera pendiente: se pide otra transferencia | Código | ¿El origen puede enviar menos de lo pedido? |
| S-7 | Faltante al recibir | Lo recibido es **≤ lo enviado**; el faltante queda en «en tránsito» como **diferencia pendiente** con motivo obligatorio. Se resuelve desde la OLEADA 3 (S-13 a S-15) | Código | ¿Qué se hace con la mercadería que no llegó: se da de baja en el origen, se pierde, o se reclama al transportista? |
| S-8 | Sobrante al recibir | No se acepta: «un sobrante no se da de alta aquí» | Código | ¿Cómo se regulariza un sobrante? |
| S-9 | Aprobación | No hay paso de aprobación entre solicitar y enviar | Código | ¿Debe aprobar alguien antes del envío? |
| S-10 | Cancelación | Solo en estado solicitada; la puede hacer quien tenga `transferencia.cancelar` en el origen o en el destino, con motivo | Permisos de rol | ¿Cancelar después de enviar? Hoy no se permite |
| S-11 | Permisos | `transferencia.solicitar` (destino), `.enviar` (origen), `.recibir` (destino), `.cancelar`, y `transferencia.ver` (entrada a la lista y el detalle; migración 0030). ADMIN los tiene todos; vendedor y almacenista ninguno, como dice CLAUDE.md §4 | Administración de roles | ¿Qué rol debe operar transferencias? |
| S-12 | Demo | La demo tiene una segunda sucursal, «Sucursal Norte» (NOR), para ensayar el paso 10 | `seed-demo-core.ts` | — |

## Oleada 3: diferencias, usuarios y roles, auditoría y atributos

| # | Tema | Supuesto adoptado | Dónde se cambia | Pregunta para el dueño |
|---|---|---|---|---|
| S-13 | Quién resuelve una diferencia | Permiso nuevo `transferencia.resolver` en el destino; **reponer** también en el origen; **dar de baja** también `stock.ajustar` en el destino. ADMIN lo tiene; nadie más por defecto | Administración de roles | ¿Quién puede dar de baja mercadería perdida en una transferencia? |
| S-14 | Costo de reponer y de la baja | Reponer devuelve las unidades **al costo del envío** (el promedio del origen se recalcula). La baja es un `ADJUSTMENT` en tránsito a ese costo y la pérdida queda en `transfer_difference.loss_value` (solo con `producto.ver_costo`) | Código | ¿La pérdida de una baja se imputa a la sucursal origen, al destino o a la empresa? |
| S-15 | Reclamar y estado final | Reclamar no mueve stock y la diferencia sigue pendiente; el estado de la transferencia se queda en «Recibida con diferencia» aunque todo se resuelva (la pantalla dice «Diferencia resuelta») | Código | ¿Se quiere un estado «Cerrada» al resolver todo? |
| S-16 | Rol ADMIN por la interfaz | No se asigna ni se edita desde la UI (solo `create-user --confirm`); sus permisos están bloqueados | Código | ¿Se quiere poder nombrar otro administrador desde la pantalla? |
| S-17 | Reactivar | Entrega una contraseña temporal nueva (la anterior no sirve) | Código | — |
| S-18 | Roles de sucursal | Un rol de sucursal solo admite permisos de sucursal; crear y renombrar roles es backlog | Código | ¿Hacen falta roles propios (p. ej. «Cajero»)? |
| S-19 | Atributo obligatorio nuevo | No toca a los productos existentes; se exige al guardarlos | Código | ¿Debe exigirse de inmediato a todos? |
| S-20 | Auditoría y márgenes | El detalle no muestra costos ni márgenes, ni siquiera el margen mínimo de una política (`minMargin`); sí el precio | `redact.ts` | ¿El ADMIN debe ver los márgenes en la auditoría? |
| S-21 | Auditoría: quién la ve | Quien tenga `auditoria.ver` (ADMIN por defecto); sin IP ni navegador | Administración de roles | ¿Algún rol además del admin debe verla? |
| S-22 | Compatibilidad de vehículos | Ya está en la rama (tablas, importador y búsqueda por vehículo); sigue sin confirmar por el dueño (Q-3) | — | Ver Q-3 |
| S-23 | Filtros por atributo en el buscador | Se ofrecen los atributos marcados «Filtra en el buscador», con los valores que tienen las **coincidencias exactas** (hasta 30 por atributo). Un solo valor por atributo y varios atributos se combinan con Y. En la búsqueda por código y entre los «Parecidos» no hay filtros | `search.service.ts`, `SearchScreen.tsx` | ¿Se quiere elegir varios valores de un mismo atributo (O)? |
| S-24 | Quién ve las definiciones de atributos | Quien tenga `producto.ver` puede **leer** los atributos (para dibujar los campos); crearlos, cambiarlos o quitarlos sigue siendo `atributo.gestionar` | `GET /atributos/definiciones` | — |
| S-25 | Dar o quitar un rol pide motivo | Igual que editar la matriz: 3 letras o más, queda en la auditoría con el nombre de quien lo hizo. Cambia los permisos efectivos de alguien | `users-admin` | ¿Es demasiado para el día a día? |
| S-26 | Qué es «saltarse la auditoría» para un ADMIN | Ningún camino de la interfaz da el rol ADMIN, edita sus permisos, quita el ADMIN propio ni desactiva al propio usuario; lo que el ADMIN se asigna a sí mismo queda auditado. Los permisos `usuario.gestionar`, `rol.gestionar` y `auditoria.ver` en otro rol no dan gestión (la puerta es el servicio, que exige ser ADMIN) pero `auditoria.ver` sí abre la lectura de la auditoría | Código | ¿Se quiere prohibir `auditoria.ver` fuera del ADMIN? |

## Cierre de desarrollo, tanda 1: aviso de margen en compras

| # | Tema | Supuesto adoptado | Dónde se cambia | Pregunta para el dueño |
|---|---|---|---|---|
| S-27 | Cuándo avisa una compra | Avisa si, con el costo promedio que deja la compra **en su sucursal**, el precio vigente queda bajo el mínimo (aunque ya lo estuviera antes). No avisa de otras sucursales. Respeta `pricing.margin_scope`: con «solo la central», una compra en otra sucursal no avisa. Sin precio aprobado no avisa. **No bloquea** ni cambia el precio. Solo lo ve quien tiene `margen.ver`; no queda registrado en la auditoría | `price-change.service.ts` (`costWarnings`) | ¿El aviso basta, o el producto debe volver a «precio pendiente» hasta que se revise? |

## Varias tiendas y admin de plataforma (ADR-039)

| # | Tema | Valor elegido [SUPUESTO] | Dónde | Pregunta al dueño |
|---|---|---|---|---|
| S-28 | Cuánto dura una sesión de soporte | 30 minutos, sin renovación | `SUPPORT_SESSION_SECONDS` | ¿Alcanza? |
| S-29 | El soporte y las acciones sensibles | La sesión de soporte cuenta como paso reciente del 2FA (el admin de plataforma ya lo pasó) | `mfa.service.ts` | ¿Debe pedir el código otra vez dentro de la tienda? |
| S-30 | Margen mínimo con el que nace una tienda | 20 % global; sin una política global no se puede vender | `create-organization.ts` | ¿Otro valor, o que lo fije la tienda antes de vender? |
| S-31 | Quién da el rol ADMIN | Además de la consola, el admin de plataforma desde su pantalla | `users-admin.service.ts` | ¿De acuerdo? |
| S-32 | Soporte en una tienda suspendida | No se puede: hay que reactivarla | `stores.service.ts` | ¿Se quiere acceso de solo lectura? |
| S-33 | Ingresar sin código habiendo varias tiendas | Rechazo genérico (no se dice que falta el código); la pantalla muestra siempre el campo «Código de tienda», opcional | `login.service.ts` | ¿Prefiere una dirección por tienda? |
| S-34 | Desactivar una sucursal | Solo si no es la central, no tiene stock ni transferencias sin terminar; nadie opera en ella después | `stores.service.ts` | — |
| S-35 | Sucursales y tiendas | Solo el admin de plataforma las crea y edita | `/plataforma` | ¿El ADMIN de tienda debe poder crear sus sucursales? |


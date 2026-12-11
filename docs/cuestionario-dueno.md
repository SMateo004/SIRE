# Cuestionario para el dueño

Todo lo de abajo **ya funciona** con la opción «Hoy»; corrija solo lo que no le sirva. Las claves se cambian en Configuración → «Reglas del negocio» (solo administrador). Detalle: `docs/decisiones-pendientes.md` (S-1 a S-26).

## Urgentes

| # | Pregunta | Hoy | Para cambiarlo |
|---|---|---|---|
| 1 | **Impuestos.** IVA 13 % + IT 3 % = 16 %. ¿Se descuentan del precio de venta (A) o se suman al costo (B)? Con costo de 100 Bs y margen de 20 %: A da 156,25 Bs, B da 145,00 Bs. ¿Una venta sin factura lleva igual los impuestos? Lo confirma su contador. | A; sin factura, igual | Tasas: Configuración → «Impuestos». Pasar a B: **requiere cambio de código** |
| 2 | **Devolución: ¿dónde vuelve la mercadería?** ¿Donde indica quien devuelve (debe ser el lugar actual del producto) o siempre en su lugar actual, sin elegir? (S-3) | Lo indica quien devuelve | `sales.return_location`: INDICATED / PRODUCT_ZONE |
| 3 | **Devolver una venta de otra sucursal.** ¿Basta el permiso en la sucursal que recibe, o hace falta en ambas? Autoriza quien tenga el permiso «devolver»: hoy, el administrador. (S-4) | Hace falta en ambas | `sales.return_permission`: SALE_AND_RESTOCK_BRANCH / RESTOCK_BRANCH; el permiso por rol, en Administración de roles |
| 4 | **Anular una venta:** ¿siempre, solo el mismo día, o mientras la caja de ese día siga abierta? (S-2) | Cualquier fecha | `sales.void_window`: ANY_DATE / SAME_DAY / OPEN_CASH |
| 5 | **Aviso de margen al cambiar un precio:** ¿mira todas las sucursales o solo la central? (S-1) | Todas las que tengan costo | `pricing.margin_scope`: ANY_BRANCH / CENTRAL_ONLY |
| 6 | **Costo de lo que se transfiere:** ¿costo promedio del origen, o se suma el flete interno? (S-5) | Promedio del origen, sin flete | **Requiere cambio de código** |
| 7 | **Mercadería que no llegó** (S-7, S-13, S-14). Lo que falta queda «en tránsito» como diferencia, con motivo; solo el administrador puede reponerla al origen, darla de baja o reclamarla. ¿Quién más puede darla de baja? ¿La pérdida es del origen, del destino o de la empresa? | Solo administrador; la pérdida queda registrada con su valor, sin asignarla | Quién: permiso `transferencia.resolver` en Administración de roles. A quién se imputa: **requiere cambio de código** |

## Baja urgencia (pueden quedar como están)

| Tema | Hoy | Se cambia |
|---|---|---|
| Enviar menos de lo pedido (S-6) | Se puede; lo no enviado se pide de nuevo | Código |
| Sobrante al recibir (S-8) | No se acepta | Código |
| Aprobación antes de enviar (S-9); cancelar después de enviar (S-10) | No hay; no se permite | Código |
| Quién opera transferencias (S-11) | Solo administrador | Administración de roles |
| Estado «Cerrada» al resolver una diferencia (S-15) | Sigue «Recibida con diferencia» | Código |
| Otro administrador desde pantalla (S-16); roles propios, como «Cajero» (S-18) | No se puede | Código |
| Atributo obligatorio nuevo (S-19) | Se exige al guardar cada producto | Código |
| Márgenes visibles en auditoría (S-20) | No se muestran | Código |
| Quién ve la auditoría (S-21, S-26) | Solo el administrador | Administración de roles |
| Motivo al dar o quitar un rol (S-25) | Obligatorio | Código |
| Varios valores de un atributo en el buscador (S-23) | Uno por atributo | Código |
| Compatibilidad de vehículos (S-22) | Funciona, sin su confirmación | Conversar |

No requieren respuesta: S-12, S-17, S-24.

**Además:** el PIN del vendedor y las estaciones compartidas no están construidos (cada vendedor usa su sesión); el contador aún no validó la fórmula del margen.

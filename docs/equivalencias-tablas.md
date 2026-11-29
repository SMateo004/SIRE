# Equivalencias: nombres conceptuales → nombres físicos

Propuesta del HITO 1 (ADR-014). `CLAUDE.md` §6 describe el **modelo conceptual** en español; la base y el código usan los **nombres físicos** en inglés y `snake_case` (`CLAUDE.md` §8). Esta tabla es la única fuente de la correspondencia: toda tabla nueva entra aquí en el mismo PR que su migración.

Estado: **creada** = existe en las migraciones 0000–0003; **planificada** = nombre reservado, la tabla llega en el hito indicado.

## Tablas

| Conceptual (`CLAUDE.md` §6) | Física | Estado | Hito |
|---|---|---|---|
| organizacion | `organization` | creada | 0 |
| sucursal | `branch` | creada | 0 |
| configuracion (ajustes por organización) | `organization_setting` | creada | 0 |
| usuario | `app_user` (`user` es palabra reservada de PostgreSQL) | creada | 0 |
| 2FA del usuario / códigos de recuperación | `user_mfa`, `user_mfa_recovery_code` | creadas | 0 |
| PIN del usuario | `user_pin` | creada | 0 |
| sesión / refresh token | `auth_session`, `refresh_token` | creadas | 0 |
| intento de login | `login_attempt` | creada | 0 |
| permiso / rol / rol_permiso | `permission`, `role`, `role_permission` | creadas | 0 |
| usuario_rol_sucursal | `user_role_assignment` (reemplaza a `user_branch_role`; rol de organización sin sucursal, ADR-006) | creada | 2 |
| auditoria | `audit_event` | creada | 0 |
| clave de idempotencia | `idempotency_key` | creada | 0 |
| notificacion | `notification` | creada | 0 |
| estacion | `workstation` | creada | 2 |
| usuarios permitidos por estación | `workstation_user` (ADR-018 §5) | creada | 2 |
| producto | `product` | creada (0013) | 4 |
| producto_codigo | `product_code` | creada (0013) | 4 |
| categoria / marca / unidad | `category`, `brand`, `unit` | creadas (0013) | 4 |
| atributo (catálogo) / categorías a las que aplica | `attribute_definition`, `attribute_definition_category` | creadas (0013) | 4 |
| vehiculo | `vehicle` | creada (0013) | 4 |
| producto_compatibilidad | `product_compatibility` | creada (0013) | 4 |
| producto_equivalencia (y su vista en los dos sentidos) | `product_equivalence`, `product_equivalence_view` | creadas (0013) | 4 |
| lote de importación / filas / incidencias | `import_batch`, `import_batch_row`, `import_row_issue` | creadas (0021) | 4 |
| trabajo del lote en segundo plano (aplicar o revertir) | `import_apply_job` | creada (0024); `kind` APPLY o REVERT (0025) | 4 |
| ubicacion | `location` | creada (0014) | 5 |
| producto_sucursal | `product_branch` | creada (0014) | 5 |
| stock_saldo | `stock_balance` | creada (0014) | 5 |
| movimiento_inventario | `stock_movement` (INVENTARIO_INICIAL = `INITIAL_STOCK`, desde 0021) | creada (0014) | 5 |
| transferencia / transferencia_item / incidencia | `transfer`, `transfer_item`, `transfer_incident` | planificadas | 5 |
| ajuste de stock | `stock_adjustment` | planificada | 5 |
| proveedor | `supplier` | planificada | 5 |
| tipo de cambio | `exchange_rate` | planificada | 5 |
| compra / compra_item / compra_costo_adicional | `purchase`, `purchase_item`, `purchase_extra_cost` | planificadas | 5 |
| costo vigente / historial de costo | `product_cost`, `cost_history` | planificadas | 5 |
| regla_tributaria | `tax_rule` (sin `valid_to`: el fin de una vigencia es el comienzo de la siguiente) | creada (0019) | 6 |
| politica_margen | `margin_policy` | creada (0015) | 6 |
| precio_historial | `price_history` (sin margen, V-19) | creada (0016) | 6 |
| lote_precio / lote_precio_item | `price_batch`, `price_batch_item` | planificadas | 6 |
| metodo de pago | `payment_method` (enum, no tabla) [SUPUESTO V-11] | creado (0015) | 6 |
| venta / venta_item | `sale`, `sale_item` | creadas (0015) | 6 |
| pago de venta | `sale_payment` | creada (0015) | 6 |
| autorización bajo margen | columnas `authorization_method`, `authorization_reason` y `authorized_by_user_id` de `sale` (no tabla `sale_authorization`) | creadas (0015) | 6 |
| anulación | columnas `void_reason`, `voided_by_user_id` y `voided_at` de `sale` (no tabla `sale_void`): una venta se anula una sola vez | creadas (0015) | 6 |
| devolucion / devolucion_item | `sale_return` (con `refund_method` desde 0020), `sale_return_item` | creadas (0015) | 6 |
| cierre_caja | `cash_close` (inmutable; una corrección apunta al cierre que reemplaza) | creada (0020) | 6 |
| cotizacion / cotizacion_item | `quote`, `quote_item` | creadas (0015) | 6 |
| cliente / cliente_vehiculo / cliente_interaccion | `customer`, `customer_vehicle`, `customer_interaction` | planificadas | v1.1 |

## Columnas con nombre propio en `CLAUDE.md`

| Conceptual | Física |
|---|---|
| organizacion_id / sucursal_id / ubicacion_id | `organization_id` / `branch_id` / `location_id` |
| sku interno | `sku` |
| precio_base | `base_price` |
| margen_minimo | `min_margin` |
| estado_precio | `price_status` |
| codigo_normalizado | `normalized_code` |
| costo_unitario | `unit_cost` |
| costo_real_snapshot | `real_cost_snapshot` |
| cargas_snapshot | `tax_snapshot` |
| numero_factura_fisica | `physical_invoice_number` |
| vendedor_id / estacion_id | `seller_user_id` / `workstation_id` |
| motivo / referencia | `reason` / `reference` |

## Valores de estado (enums)

| Conceptual | Físico |
|---|---|
| PRECIO_PENDIENTE / VENDIBLE | `PRICE_PENDING` / `SELLABLE` |
| ACTIVO / DESCONTINUADO (producto) | `ACTIVE` / `DISCONTINUED` |
| atributo texto / número / booleano / lista | `TEXT` / `NUMBER` / `BOOLEAN` / `LIST` |
| SOLICITADA / ENVIADA / RECIBIDA / RECIBIDA_PARCIAL / CANCELADA | `REQUESTED` / `SENT` / `RECEIVED` / `PARTIALLY_RECEIVED` / `CANCELLED` |
| BORRADOR / CONFIRMADA / ANULADA (compra) | `DRAFT` / `CONFIRMED` / `VOIDED` |
| COMPLETADA / ANULADA (venta) | `COMPLETED` / `VOIDED` |
| ABIERTA / CONVERTIDA (cotización) | `OPEN` / `CONVERTED` |
| EFECTIVO / QR / TRANSFERENCIA / TARJETA (método de pago) | `CASH` / `QR` / `TRANSFER` / `CARD` |
| SESIÓN (método de autorización bajo margen; PIN en la etapa 2) | `SESSION` |
| EN_TRÁNSITO (ubicación virtual) | `IN_TRANSIT` |
| REUBICACION (tipo de movimiento) | `RELOCATION` |
| INTERNO / OEM / PROVEEDOR / EAN / OTRO | `INTERNAL` / `OEM` / `SUPPLIER` / `EAN` / `OTHER` |
| IDENTICO / ALTERNATIVO | `IDENTICAL` / `ALTERNATIVE` |
| base VENTA / COSTO (regla tributaria) | `SALE` / `COST` |
| nivel PRODUCTO / CATEGORIA / GLOBAL | `PRODUCT` / `CATEGORY` / `GLOBAL` |

## Lo que **no** se traduce

- **Claves de permisos:** se escriben tal como las define `CLAUDE.md` (`producto.ver_costo`, `compra.recepcionar`, `precio.editar`…). Son identificadores del negocio que el admin ve en la UI.
- **Textos de UI, mensajes de error y documentación:** en español (Bolivia).

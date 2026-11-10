# Inventario de implementación

> **Revisión 2026-10-25.** Cambios aplicados en `CLAUDE.md`, `PLAN.md`, `FLUJOS.md` y `ESTADO.md`, que mandan sobre este documento:
> - El MVP es web para navegador de PC. PWA, Capacitor, escáner por cámara y layouts móviles quedan fuera del MVP; lo que este documento diga sobre eso pasa a "después del MVP".
> - Resueltos: A-01 (precedencia), A-02/B-06 (una sola máquina de transferencia), A-05 (ubicación en el kardex), A-08 (`compra.recepcionar` / `compra.registrar_costo`) y C-01 (stock inicial con costo unitario).
> - E-01/E-02: margen adoptado como [SUPUESTO]; falta confirmarlo con el dueño.
>
> En §10 (Móvil), solo MOB-03 en su variante de lector USB (`KeyboardWedgeScanner`) sigue en el MVP; MOB-01, MOB-02, la variante de cámara, MOB-04 para uso offline y la lista de Capacitor pasan a después del MVP. SEC-19 (service worker) deja de aplicar.
>
> El resto del documento no se reescribió.

Fecha: 2026-10-25. Base: `CLAUDE.md` §5 (módulos), `FLUJOS.md` (F1–F12), `PLAN.md` (fases F0–F5) y `docs/auditoria-flujos.md` (hallazgos A-, B-, C-, D- y preguntas E-).

**Cómo leerlo**

- **ID**: módulo + número (`AUTH-03`). Las estimaciones de esfuerzo están en `docs/alcance-realista.md`, con estos mismos IDs.
- **Fase**: la de `PLAN.md`. "v1.1" o "v2" significa fuera del MVP.
- **⚠ E-xx**: el ítem depende de una respuesta del dueño. Hasta tenerla se construye solo lo que no depende de ella.
- **Aceptación**: tiene que poder verificarse con un test o una demostración repetible.
- **Tests** obligatorios por `CLAUDE.md` §8: kardex y saldos, transferencias, costo real, alerta de margen, permisos y búsqueda. A esa lista se suman aquí auth, idempotencia y anulación/devolución.

---

## 1. Arquitectura de referencia (propuesta; se fija en ADR-001 y ADR-002)

```
/apps/api            NestJS (adaptador Fastify), un módulo por carpeta de CLAUDE.md §5
/apps/web            React + Vite, PWA
/packages/shared     esquemas zod (entrada/salida), catálogo de permisos, tipos, utilidades de dinero
/packages/db         esquema y migraciones (Drizzle, propuesta), seeds
/docs                adr/, seguridad/, runbooks/, este inventario
/infra               docker compose (dev, prod), Caddy, scripts de backup y restauración
```

Reglas de límite entre módulos [seguro, CLAUDE §5]:

- Un módulo solo lee o escribe sus propias tablas. Para todo lo demás llama al *service* público del otro módulo.
- Una regla de lint (`eslint-plugin-boundaries` o similar) falla en CI si se importa algo interno de otro módulo.
- Las transacciones que cruzan módulos (por ejemplo, una venta que descuenta stock) usan un `UnitOfWork` explícito que se pasa a los *services*.

---

## 2. Backend por módulo

### 2.1 `auth`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| AUTH-01 | Login usuario + contraseña con argon2id (parámetros calibrados a unos 250 ms en el servidor; mínimo el de OWASP) | F1 | F0 | USR-01 | Contraseña correcta → tokens; incorrecta → 401 genérico, sin revelar si el usuario existe | unit (hash/verify, rehash si cambian los parámetros); integración |
| AUTH-02 | Bloqueo progresivo por cuenta e IP, y aviso al admin por intentos sospechosos (bandeja interna) | F1 | F0 | AUTH-01, NOTIF-01 | Tras N fallos, espera creciente; el contador vuelve a 0 al entrar bien; evento en auditoría | integración con reloj simulado |
| AUTH-03 | Access token JWT de 10 a 15 min (ES256/EdDSA, con `kid` para rotar llaves); claims: `sub`, `org`, `branch`, `perm_version` | F1 | F0 | — | Token vencido, con firma mala, `alg:none` o `kid` desconocido → 401 | unit con tokens manipulados |
| AUTH-04 | Refresh token opaco (256 bits, guardado como hash), **rotativo**, en familias; si se reutiliza uno ya usado se revoca toda la familia | F1 | F0 | AUTH-03 | Reusar un refresh viejo → 401 y todas las sesiones de esa familia cerradas; evento de seguridad | integración (escenario de robo) |
| AUTH-05 | Refresh en cookie `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`; el access token vive en memoria, nunca en `localStorage` | F1 | F0 | AUTH-04 | No aparece ningún token en `localStorage` ni en IndexedDB (e2e) | e2e |
| AUTH-06 | Sesiones: listar, cerrar una, "cerrar todas"; cierre por inactividad configurable; vida máxima absoluta | F1, F12 | F0 | AUTH-04 | Sesión cerrada → su refresh deja de servir de inmediato | integración |
| AUTH-07 | 2FA TOTP (RFC 6238): enrolamiento con QR, confirmación, 10 códigos de recuperación (guardados como hash), secreto cifrado en reposo (AES-256-GCM) | F1 | F0 | AUTH-01 | Admin sin 2FA no puede operar; un código de recuperación sirve una sola vez | unit (ventana de tiempo, repetición); integración ⚠ E-23 |
| AUTH-08 | Selección de sucursal activa; el token lleva la sucursal; cambiar de sucursal emite un token nuevo | F1 | F0 | USR-03 | Un usuario no puede activar una sucursal a la que no pertenece | integración |
| AUTH-09 | `GET /me`: permisos efectivos por sucursal; invalidación cuando cambian los permisos (`perm_version`) | F1 | F0 | RBAC-01 | Si se quita un permiso, el siguiente request lo rechaza, sin esperar a que venza el token | integración |
| AUTH-10 | PIN de autorización (6 dígitos o más, hash argon2id, intentos limitados por aprobador, bloqueo) y endpoint de **elevación**: devuelve un `authorizationToken` de un solo uso ligado a (acción, recurso, valores) | F7, F8, F9 | F4 (la base en F0) | AUTH-01 | Token reutilizado o con valores distintos → 403; 5 PIN fallidos → bloqueo de ese aprobador ⚠ E-04 | unit + integración |
| AUTH-11 | Cambio de contraseña; cambio obligatorio en el primer ingreso; reseteo hecho por un admin (contraseña temporal de un solo uso) | F12 | F0 | AUTH-01 | La contraseña temporal vence; usarla obliga a cambiarla | integración |
| AUTH-12 | Modo de mostrador compartido (si E-24 lo confirma): la sesión del equipo queda abierta y cada venta se firma con el PIN del vendedor | F7 | F4 | AUTH-10 | La venta queda registrada a nombre del vendedor del PIN, no del dueño de la sesión ⚠ E-24 | e2e |

Endpoints (`/api/v1`):
`POST /auth/login` · `POST /auth/mfa/verify` · `POST /auth/refresh` · `POST /auth/logout` · `POST /auth/logout-all` · `POST /auth/mfa/enroll` · `POST /auth/mfa/enroll/confirm` · `POST /auth/mfa/recovery-codes` · `POST /auth/active-branch` · `GET /auth/me` · `POST /auth/password` · `PUT /auth/pin` · `POST /auth/authorizations` (elevación) · `GET /auth/sessions` · `DELETE /auth/sessions/{id}`

### 2.2 `usuarios-roles`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| USR-01 | Usuarios: alta, edición y baja lógica (desactivar, nunca borrar). **Invariante: siempre al menos un admin activo con 2FA** | F12 | F0 | — | Desactivar al último admin → 409; desactivar a alguien revoca sus sesiones | integración |
| USR-02 | Comando de consola para crear el primer admin (`pnpm cli create-admin`) | F2 | F0 | USR-01 | Solo funciona con la base vacía de admins | integración |
| USR-03 | Asignación usuario ↔ rol ↔ sucursal (`usuario_rol_sucursal`) | F1, F12 | F0 | RBAC-01 | Los permisos se evalúan por sucursal | integración |
| RBAC-01 | **Catálogo de permisos** versionado en `packages/shared` (borrador abajo); se siembra por migración | todos | F0 | — | Cada permiso usado por un endpoint existe en el catálogo (test estático) | unit |
| RBAC-02 | Roles editables desde la UI; matriz rol × permiso | F12 | F0 | RBAC-01 | Crear un rol sin permisos → no puede hacer nada | integración |
| RBAC-03 | **Guard global que deniega por defecto**: un endpoint sin `@RequirePermission(...)` o `@Public()` explícito hace fallar el arranque o el test | todos | F0 | RBAC-01 | Test que recorre todas las rutas registradas y falla si alguna no declara permiso | integración (meta-test) |
| RBAC-04 | Alcance por sucursal: el recurso tiene que pertenecer a una sucursal donde el usuario tiene el permiso (bloquea IDOR) | todos | F0 | RBAC-03 | Leer o mutar una venta o transferencia de otra sucursal sin permiso → 404 (no 403, para no revelar que existe) | integración por recurso |
| RBAC-05 | **Filtrado de campos sensibles en la salida**: serializadores distintos según `producto.ver_costo` y `margen.ver`; los campos de costo **no se envían** | F4, F7 | F0 (mecanismo) / F1 (aplicado) | RBAC-03 | Barrido e2e: ninguna respuesta JSON a un vendedor contiene claves como `cost*`, `margin*` o `avgCost*` | e2e (fuga de costo) + unit |
| RBAC-06 | Aprobación de cambios de permisos por un segundo admin | F12 | v1.1 | RBAC-02 | ⚠ E-22 | integración |

**Borrador del catálogo de permisos** (completa A-07; los permisos por defecto de cada rol los define el dueño, ⚠ E-28):
`auth.sesiones.gestionar` · `usuario.gestionar` · `rol.gestionar` · `sucursal.gestionar` · `ubicacion.gestionar` · `configuracion.gestionar` · `producto.ver` · `producto.crear` · `producto.editar` · `producto.precio.editar` · `producto.ver_costo` · `margen.ver` · `atributo.gestionar` · `categoria.gestionar` · `marca.gestionar` · `vehiculo.gestionar` · `compatibilidad.gestionar` · `equivalencia.gestionar` · `importacion.ejecutar` · `stock.ver` · `stock.ver_otras_sucursales` · `stock.ver_ubicacion_otras` · `stock.ajustar` · `stock.ajuste.aprobar` · `stock.reubicar` · `conteo.gestionar` · `transferencia.solicitar` · `transferencia.aprobar` · `transferencia.enviar` · `transferencia.recibir` · `transferencia.cancelar` · `incidencia.resolver` · `proveedor.gestionar` · `tipo_cambio.gestionar` · `compra.crear` · `compra.confirmar` · `compra.anular` · `venta.crear` · `venta.descuento` · `venta.bajo_margen` · `venta.anular` · `venta.devolver` · `venta.factura_fisica.editar` · `cliente.gestionar` · `auditoria.ver` · `auditoria.exportar` · `reporte.ver`

Endpoints: `GET/POST /users` · `GET/PATCH /users/{id}` · `POST /users/{id}/deactivate|reactivate|password-reset|mfa-reset` · `PUT /users/{id}/branch-roles` · `GET /permissions` · `GET/POST /roles` · `GET/PATCH /roles/{id}` · `PUT /roles/{id}/permissions`

### 2.3 `sucursales`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| SUC-01 | Organización y sucursales; marca `es_central` (como mucho una) ⚠ E-05 | F2 | F0 | — | No se pueden marcar dos sucursales como centrales | integración |
| SUC-02 | Ubicaciones por sucursal (código + descripción; el formato es configurable hasta conocer E-06) y una ubicación **virtual EN_TRÁNSITO** por sucursal, creada por el sistema | F2, F6 | F2 | SUC-01 | La ubicación virtual no se puede elegir para vender ni editar a mano | integración |

Endpoints: `GET/POST/PATCH /branches` · `GET/POST/PATCH /branches/{id}/locations`

### 2.4 `catalogo`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| CAT-01 | Productos: SKU interno, nombre, marca, categoría, unidad, precio, margen mínimo opcional y estado ACTIVO/DESCONTINUADO (nunca se borran) ⚠ E-30, E-34 | F3 | F1 | SUC-01 | No existe endpoint DELETE; descontinuar queda en la auditoría | integración |
| CAT-02 | Códigos (`producto_codigo`) INTERNO/OEM/PROVEEDOR/EAN/OTRO, con `codigo_normalizado` (mayúsculas, sin espacios, guiones, puntos ni barras). Un OEM **puede repetirse** entre productos (varias marcas alternativas); un EAN no | F3, F4 | F1 | CAT-01 | `"0 986-AF 0143"` y `"0986AF0143"` se normalizan igual (criterio de PLAN F1) | unit (tabla de casos) + integración |
| CAT-03 | Categorías (árbol de dos niveles), marcas y unidades | F2, F3 | F1 | — | Una categoría con productos no se borra | integración |
| CAT-04 | **Atributos configurables**: catálogo (`atributo_definicion`: clave, etiqueta, tipo texto/número/booleano/lista, unidad, obligatorio, filtrable, categorías a las que aplica); valores en `producto.atributos` JSONB; **validación en el servidor contra el catálogo**; índice GIN para los filtrables | F2, F3, F4 | F1 | CAT-01, CAT-03 | El admin crea un atributo en la UI y aparece en el formulario y en los filtros **sin deploy** (criterio de PLAN F1); un valor de tipo inválido → 422 | unit (validador) + integración + e2e |
| CAT-05 | Cambios de precio con auditoría (antes/después) e historial | F3, F7 | F1 | AUD-01 | Cada cambio de precio genera un evento de auditoría | integración |
| CAT-06 | **Importador** Excel/CSV: subir → validación en seco → reporte de errores por fila (descargable) → confirmar → aplicar en **una transacción** (todo o nada). Plantillas: productos, códigos, ubicaciones, stock inicial con costo, proveedores, compatibilidades y equivalencias | F3, F9 | F1 (productos y códigos) / F2 (stock inicial) | CAT-01..04 | Archivo con 3 filas malas de 1.000 → reporte con exactamente esas 3 filas y nada aplicado; el mismo archivo corregido → 1.000 aplicadas | integración con fixtures |
| CAT-07 | Reversión de un lote importado | F3 | v1.1 | CAT-06 | Revertir un lote deja el estado previo (si no hubo movimientos después) | integración |

Endpoints: `GET/POST /products` · `GET/PATCH /products/{id}` · `POST /products/{id}/discontinue|reactivate` · `POST/DELETE /products/{id}/codes` · `PATCH /products/{id}/price` · `GET/POST/PATCH /categories` · `/brands` · `/units` · `GET/POST/PATCH /attributes` · `POST /imports` (multipart; devuelve el reporte en seco) · `GET /imports/{id}` · `POST /imports/{id}/apply` · `GET /imports/templates/{tipo}`

### 2.5 `busqueda` (dentro de `catalogo`, con servicio propio)

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| BUS-01 | Clasificador de la consulta: ¿parece un código? (alfanumérico, con dígitos, sin espacios tras normalizar) → coincidencia exacta y por prefijo en `codigo_normalizado`; si no, búsqueda de texto | F4 | F1 | CAT-02 | Tabla de 50 consultas reales con su resultado esperado en el top 3 | unit + integración |
| BUS-02 | Texto: `unaccent` (con una función envoltorio `IMMUTABLE` para poder indexarla) + `pg_trgm` (similitud, tolera errores de tipeo) + full-text en español; ranking combinado. Búsqueda en dos niveles [SUPUESTO] (ADR-027 §8) | F4 | F1 | CAT-01 | "pastiya freno" encuentra "pastilla de freno"; "bujia" encuentra "Bujía" | integración |
| BUS-03 | Detección de vehículo y año en el texto ("corolla 2010 filtro aceite") → filtra por compatibilidad | F4 | F1 | VEH-01, COMP-01 | La consulta del ejemplo devuelve primero los filtros compatibles con ese Corolla | integración |
| BUS-04 | Resultado: nombre, marca, precio, stock por sucursal, ubicación, badge de compatibilidad; **sin costo** si falta el permiso | F4 | F1 (stock desde F2) | RBAC-05, INV-02 | Contrato OpenAPI con dos variantes de salida según permiso | contrato + e2e |
| BUS-05 | Equivalentes con stock cuando no hay stock (el orden depende de ⚠ E-29) | F4 | F1/F2 | EQV-01, INV-02 | Un producto sin stock muestra sus equivalentes con stock y en qué sucursal están | integración |
| BUS-06 | Filtros: atributos filtrables, marca, categoría, vehículo; paginación por cursor | F4 | F1 | CAT-04 | Los filtros se combinan con AND; las facetas devuelven conteos | integración |
| BUS-07 | **Rendimiento**: p95 < 300 ms en la API con 50.000 productos (ver QA-06) | F4 | F1 | SEED-02 | Benchmark k6 en CI nocturno; falla si el p95 pasa de 300 ms | perf |

Endpoint: `GET /search?q=&branchId=&filters[...]&cursor=` · `GET /products/{id}/availability` (stock por sucursal + equivalentes)

### 2.6 `vehiculos`, `compatibilidad`, `equivalencias`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| VEH-01 | Vehículos: marca, modelo, generación, año desde/hasta, motor, combustible; altas manuales y por importación (C-03) ⚠ E-36 | F3, F4 | F1 | — | No hay duplicados (marca + modelo + generación + motor) | integración |
| COMP-01 | Compatibilidad producto ↔ vehículo, con notas | F3, F4 | F1 | VEH-01, CAT-01 | Buscar por vehículo y año devuelve solo los productos compatibles | integración |
| EQV-01 | Equivalencias en **una fila canónica** (`CHECK a_id < b_id`, `UNIQUE`) con tipo IDENTICO/ALTERNATIVO y una vista bidireccional. La simetría de ALTERNATIVO y la transitividad dependen de ⚠ E-29 | F3, F4 | F1 | CAT-01 | Cargar A↔B y luego B↔A no duplica; un producto no puede ser equivalente de sí mismo | unit + integración |

Endpoints: `GET/POST/PATCH /vehicles` · `GET/POST/DELETE /products/{id}/compatibilities` · `GET/POST/DELETE /products/{id}/equivalences`

### 2.7 `inventario`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| INV-01 | **Kardex inmutable** `movimiento_inventario`: org, sucursal, **ubicación**, producto, tipo (ENTRADA_COMPRA, SALIDA_VENTA, ENTRADA_DEVOLUCION, ANULACION_VENTA, TRANSFER_SALIDA, TRANSFER_ENTRADA, AJUSTE_POSITIVO, AJUSTE_NEGATIVO, REUBICACION_SALIDA/ENTRADA, INVENTARIO_INICIAL, ANULACION_COMPRA), cantidad con signo, costo unitario, documento de origen, usuario, motivo y fecha. La app no puede hacer UPDATE ni DELETE (REVOKE + trigger) | F5–F9 | F2 | SUC-02, CAT-01 | Un UPDATE o DELETE desde el rol de la app falla en la base | integración |
| INV-02 | Saldos `stock_saldo` derivados, actualizados **en la misma transacción** que el movimiento; `CHECK (cantidad >= 0)` mientras no se responda E-07 | F4, F7 | F2 | INV-01 | **Invariante**: para cada (producto, sucursal, ubicación), saldo = Σ movimientos (test con secuencias aleatorias, tipo *property-based*) | property-based + integración |
| INV-03 | Servicio único `StockService.move()`: todo cambio de stock pasa por aquí (bloqueo de filas, validación, movimiento, saldo, auditoría) | F5–F9 | F2 | INV-01, INV-02 | Una regla de lint prohíbe escribir en `stock_saldo` fuera de este servicio | unit + lint |
| INV-04 | Concurrencia (ver §7) | F7 | F2 | INV-03 | 20 salidas simultáneas de la última unidad → exactamente 1 exitosa y 19 rechazadas con 409; saldo 0 | concurrencia |
| INV-05 | Carga de inventario inicial (movimiento INVENTARIO_INICIAL con costo) desde el importador ⚠ E-08 | F9 | F2 | CAT-06, INV-03 | Ningún stock inicial queda sin ubicación ni sin costo | integración |
| INV-06 | Ajustes con motivo obligatorio y `stock.ajustar`; nunca editan el saldo directamente | F9 | F2 | INV-03 | Ajuste sin motivo → 422; sin permiso → 403 | integración + permisos |
| INV-07 | Aprobación de ajustes que superan un umbral de valor ⚠ E-21 | F9 | v1.1 (o F2 si el dueño lo exige) | INV-06 | Ajuste sobre el umbral queda PENDIENTE y no mueve stock hasta aprobarse | integración |
| INV-08 | Reubicación dentro de la sucursal (dos movimientos enlazados) ⚠ E-06 | F1 (almacenista) | F2 | INV-03 | La reubicación no cambia el total de la sucursal | integración |
| INV-09 | Sesiones de conteo físico (abrir, contar, foto del saldo por ítem, diferencias, aplicar) ⚠ E-37 | F9 | v1.1 | INV-06 | Los movimientos ocurridos entre el conteo y la aplicación no generan diferencias falsas | integración |
| INV-10 | Kardex consultable por producto y sucursal, con saldo acumulado | F11 | F2 | INV-01 | El saldo acumulado de la última fila = `stock_saldo` | integración |
| INV-11 | Tarea nocturna de verificación: recalcula los saldos desde el kardex y avisa si hay diferencias | — | F5 | INV-02 | Una diferencia provocada a propósito en staging dispara la alerta | integración |
| TRF-01 | Transferencias: máquina de estados (§5.2), ítems, envío (sale de origen → EN_TRÁNSITO del destino), recepción por ítem con cantidad real y ubicación de destino obligatoria ⚠ E-19 | F6 | F2 | INV-03 | Una transición no listada → 409; nada en EN_TRÁNSITO es vendible | unit (máquina de estados) + integración |
| TRF-02 | Recepción parcial y diferencias → incidencia; la incidencia se cierra con un ajuste o una transferencia de regreso ⚠ E-20 | F6 | F2 | TRF-01, INV-06 | Faltante: EN_TRÁNSITO vuelve a 0 solo cuando se resuelve la incidencia; todo queda auditado (criterio de PLAN F2) | integración |
| TRF-03 | Bandeja de transferencias pendientes por sucursal (con contador para NOTIF-01) | F6 | F2 | TRF-01 | — | integración |

Endpoints: `GET /stock?productId=&branchId=` · `GET /products/{id}/kardex?branchId=` · `POST /stock-adjustments` · `GET /stock-adjustments` · `POST /stock-adjustments/{id}/approve` · `POST /stock-relocations` · `POST /stock-imports/initial` · `GET/POST /transfers` · `GET /transfers/{id}` · `POST /transfers/{id}/approve|cancel|ship|receive` · `GET /transfer-incidents` · `POST /transfer-incidents/{id}/resolve` · (v1.1) `/stock-counts`

### 2.8 `compras`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| PRV-01 | Proveedores (alta, edición, desactivación) (C-02) | F5 | F3 | — | — | integración |
| FX-01 | Tipo de cambio USD→BOB por fecha, con historial; la compra guarda el tipo usado ⚠ E-13b | F5 | F3 | — | No se confirma una compra en USD sin tipo de cambio | integración |
| CMP-01 | Compra en BORRADOR: proveedor, moneda, tipo de cambio, ítems (cantidad, costo, ubicación de destino) | F5 | F3 | PRV-01, FX-01 | El borrador no mueve stock | integración |
| CMP-02 | Costos adicionales (flete, aduana, otros) con prorrateo por valor, por unidad o por peso. El reparto en centavos usa el **método del mayor resto**, para que la suma cuadre exacta ⚠ E-10 | F5 | F3 | CMP-01 | Casos numéricos fijos coinciden **al centavo** (criterio de PLAN F3); *property-based*: Σ prorrateado = Σ costos adicionales | unit + property-based |
| CMP-03 | Vista previa del costo real por ítem antes de confirmar | F5 | F3 | CMP-02 | La vista previa = lo que queda guardado tras confirmar | integración |
| CMP-04 | Confirmar: movimientos de entrada (en la central o en la sucursal, según E-05), recálculo del **costo promedio ponderado** (con bloqueo de la fila de costo) e historial de costos ⚠ E-09 | F5 | F3 | CMP-03, INV-03 | Casos conocidos de promedio ponderado; dos confirmaciones simultáneas del mismo producto dan el costo correcto | unit + concurrencia |
| CMP-05 | Anular una compra confirmada (movimiento inverso) solo si hay stock suficiente; política sobre el costo promedio por definir ⚠ E-10 | F5 | F3 | CMP-04 | No se anula dos veces; no se anula si deja stock negativo | integración |
| CMP-06 | Costo adicional que llega después de confirmar (B-09) | F5 | v1.1 ⚠ E-10 | CMP-04 | Pendiente de decisión | — |

Endpoints: `GET/POST/PATCH /suppliers` · `GET/POST /exchange-rates` · `GET/POST /purchases` · `PATCH /purchases/{id}` · `GET /purchases/{id}/cost-preview` · `POST /purchases/{id}/confirm` · `POST /purchases/{id}/void`

### 2.9 `ventas`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| VTA-01 | Borrador **en el cliente**; `POST /sales/preview` devuelve por línea y en total un semáforo OK / REQUIERE_AUTORIZACIÓN **sin enviar costo** (y con margen solo si hay `margen.ver`) | F7 | F4 | RBAC-05, CMP-04 | La respuesta de preview a un vendedor no contiene costo ni margen numérico | contrato + e2e de fuga |
| VTA-02 | Confirmar venta: `Idempotency-Key` obligatoria; descuenta stock de la sucursal activa (con la ubicación elegida o la predeterminada, ⚠ E-06); congela `costo_real_snapshot`; asigna número interno (⚠ E-33); todo en una transacción | F7 | F4 | INV-03, IDEM-01 | Doble clic o reintento con la misma clave → una sola venta; si el stock cambió → 409 con el detalle por línea, sin venta parcial | integración + concurrencia |
| VTA-03 | Regla de margen: margen calculado según la definición del dueño (⚠ E-01, E-02), mínimo resuelto por nivel (⚠ E-03); bajo el mínimo exige `venta.bajo_margen` o un `authorizationToken` (AUTH-10) y registra quién, cuándo y por qué | F7 | F4 | AUTH-10 | Venta bajo margen sin autorización → 403; con autorización → evento de auditoría con aprobador y motivo (criterio de PLAN F4) | unit (tabla de casos) + integración |
| VTA-04 | Descuentos y edición de precio según permiso, con límite ⚠ E-32 | F7 | F4 | VTA-03 | — | integración |
| VTA-05 | Pagos: métodos configurables y, si se confirma, pago mixto; Σ pagos = total ⚠ E-13, E-14 | F7 | F4 | CFG-02 | Σ pagos ≠ total → 422 | unit |
| VTA-06 | Comprobante interno: HTML imprimible (CSS `@page` para 80 mm y A4), PDF y compartir ⚠ E-26, E-27 | F7 | F4 | VTA-02 | La impresión de prueba en el hardware real es legible | e2e + prueba manual |
| VTA-07 | `numero_factura_fisica`, editable después y auditado | F7 | F4 | VTA-02 | Editarlo genera auditoría antes/después | integración |
| VTA-08 | Anulación: `venta.anular`, motivo obligatorio, ventana de tiempo (⚠ E-17); movimiento inverso; estado ANULADA; **no se puede anular dos veces ni anular con devoluciones previas** (⚠ E-18) | F8 | F4 | VTA-02 | Segunda anulación → 409 (criterio de PLAN F4) | integración + concurrencia (dos anulaciones simultáneas) |
| VTA-09 | Devolución parcial o total: `venta.devolver`, ítems y cantidades, motivo, sucursal y ubicación donde se repone; entrada al costo del snapshot; **Σ devuelto ≤ vendido**; reembolso según política (⚠ E-15, E-16) | F8 | F4 | VTA-02 | Repone el stock exacto en la sucursal y ubicación indicadas (criterio de PLAN F4) | integración + property-based |

Endpoints: `POST /sales/preview` · `POST /sales` · `GET /sales` · `GET /sales/{id}` · `GET /sales/{id}/receipt?format=html|pdf` · `PATCH /sales/{id}/physical-invoice` · `POST /sales/{id}/void` · `POST /sales/{id}/returns` · `GET /payment-methods`

### 2.10 `clientes`, `reportes` (fuera del MVP)

| ID | Qué | Fase | Nota |
|---|---|---|---|
| CLI-01 | Cliente mínimo (nombre, NIT/CI opcional, teléfono) para asociarlo a la venta | F4 si E-12 o E-14 lo exigen; si no, v1.1 | Si hay crédito (E-14), pasa a bloqueante |
| CLI-02 | Vehículos del cliente, historial, interacciones | v1.1 | Depende de qué significa "CRM" |
| REP-01 | Reportes: ventas, margen, rotación, stock mínimo, diferencias de transferencia | v1.1 | — |

### 2.11 `auditoria`

| ID | Qué | Flujos | Fase | Dep. | Aceptación | Tests |
|---|---|---|---|---|---|---|
| AUD-01 | Tabla `auditoria` de solo inserción (REVOKE UPDATE/DELETE + trigger): entidad, id, acción, antes/después (JSONB, **sin secretos**), usuario, aprobador, sucursal, IP, user-agent, request-id y fecha | todos | F0 | — | UPDATE o DELETE desde el rol de la app → error | integración |
| AUD-02 | Registro desde la **misma transacción** que la mutación (no desde un interceptor asíncrono que pueda perderse) | todos | F0 | AUD-01 | Si la mutación hace rollback, no queda evento; si hace commit, el evento siempre existe | integración |
| AUD-03 | Visor: filtros por usuario, entidad y fecha; diferencias antes/después; exportar CSV (`auditoria.exportar`) | F11 | F5 | AUD-01 | — | e2e |
| AUD-04 | Hash encadenado de eventos | — | v2 | AUD-01 | — | — |

Endpoints: `GET /audit-events` · `GET /audit-events/export`

### 2.12 `configuracion` y `notificaciones`

| ID | Qué | Fase | Aceptación |
|---|---|---|---|
| CFG-01 | Ajustes por organización: margen mínimo global, inactividad de sesión, umbrales, moneda y zona horaria (`America/La_Paz`) | F0/F4 | Cada cambio queda auditado |
| CFG-02 | Métodos de pago (C-05) | F4 | — |
| NOTIF-01 | Bandeja interna con contador (transferencias pendientes, incidencias, intentos sospechosos); consulta periódica cada 30–60 s, sin push | F2 | Una transferencia nueva aparece en la bandeja de destino en menos de 60 s |
| HLT-01 | `GET /health/live` y `/health/ready` (incluye la base) | F0 | — |

---

## 3. Migraciones (en orden)

Todas versionadas y con reversa cuando sea posible. Ningún cambio manual en la base [CLAUDE §8].

> **Esta numeración es de planificación, no la real.** Los archivos reales están en `packages/db/migrations/` y 0000–0011 ya no corresponden a esta tabla. Las filas 0008 a 0011, que son el catálogo, se implementan en una sola migración `catalog` (PR #28). Su número se fija al fusionar: hoy es 0012 y pasa a 0013 si #27 entra antes. `producto_precio_historial` queda fuera de esa migración (ADR-027 §1, F13), y `importacion_lote` e `importacion_error` todavía no existen.

| # | Contenido | Fase |
|---|---|---|
| 0001 | Extensiones `pg_trgm`, `unaccent`, `pgcrypto`; función `immutable_unaccent()`; roles de BD: `app_owner` (migraciones) y `app_rw` (sin UPDATE ni DELETE en tablas de solo inserción) | F0 |
| 0002 | `organizacion`, `sucursal`, `configuracion` | F0 |
| 0003 | `usuario`, `usuario_mfa`, `usuario_pin`, `refresh_token` (familia, hash, padre, revocado), `intento_login` | F0 |
| 0004 | `permiso`, `rol`, `rol_permiso`, `usuario_rol_sucursal` + seed del catálogo de permisos | F0 |
| 0005 | `auditoria` + trigger de inmutabilidad | F0 |
| 0006 | `idempotency_key` | F0 |
| 0007 | `notificacion` | F0 |
| 0008 | `categoria`, `marca`, `unidad`, `atributo_definicion` | F1 |
| 0009 | `producto` (atributos JSONB + índice GIN; índices trigram sobre `immutable_unaccent(nombre)`), `producto_codigo` (índice en `codigo_normalizado`), `producto_precio_historial` | F1 |
| 0010 | `vehiculo`, `producto_compatibilidad` | F1 |
| 0011 | `producto_equivalencia` (`CHECK a_id < b_id`, UNIQUE) | F1 |
| 0012 | `importacion_lote`, `importacion_error` | F1 |
| 0013 | `ubicacion` (+ virtual EN_TRÁNSITO) | F2 |
| 0014 | `movimiento_inventario` (inmutable), `stock_saldo` (`CHECK >= 0`), índices | F2 |
| 0015 | `transferencia`, `transferencia_item`, `transferencia_incidencia` | F2 |
| 0016 | `ajuste_stock` | F2 |
| 0017 | `proveedor`, `tipo_cambio` | F3 |
| 0018 | `compra`, `compra_item`, `compra_costo_adicional`, `producto_costo` (promedio vigente por organización o sucursal, según E-05), `costo_historial` | F3 |
| 0019 | `metodo_pago`, `venta`, `venta_item`, `venta_pago`, `venta_autorizacion`, `numerador` | F4 |
| 0020 | `venta_anulacion`, `devolucion`, `devolucion_item` | F4 |
| 0021 | (v1.1) `conteo`, `conteo_item`; `cliente`, `cliente_vehiculo`, `cliente_interaccion`; políticas RLS | v1.1 |

Dinero: `numeric(14,2)` para importes en BOB; `numeric(18,6)` para costos unitarios y tipos de cambio; nunca `float` [CLAUDE §8]. En TypeScript, el dinero viaja como `string` o en una clase decimal (por ejemplo `decimal.js`), nunca como `number`.

## 4. Seeds

| ID | Qué | Fase | Aceptación |
|---|---|---|---|
| SEED-01 | Base: organización, 3 sucursales (+ central según E-05), roles por defecto (editables), un usuario por rol, configuración, métodos de pago de ejemplo | F0 | `pnpm db:reset` deja el sistema listo para entrar |
| SEED-02 | Catálogo **determinista** (semilla fija): 5.000 productos realistas (filtros, pastillas, bujías, amortiguadores, correas, rodamientos…), marcas, códigos OEM y de proveedor con formatos reales (con espacios y guiones), vehículos comunes del parque local, compatibilidades y alrededor de 20 % con equivalencias. Modo `--size=50000` para rendimiento | F1 | Dos ejecuciones generan los mismos datos; 50.000 se cargan en menos de 2 min |
| SEED-03 | Stock **creado por movimientos** (INVENTARIO_INICIAL y compras), nunca escribiendo saldos | F2 | El invariante INV-02 pasa sobre el seed |
| SEED-04 | Historial de compras, transferencias y ventas de 90 días para probar reportes y rendimiento | F4 | — |

## 5. Máquinas de estado

Un solo módulo `state-machine` con una tabla de transiciones declarativa por entidad. Toda transición no listada → 409 [FLUJOS §0]. ⚠ = transición pendiente de respuesta del dueño.

### 5.1 Venta

| Desde | Evento | Hacia | Guarda |
|---|---|---|---|
| (cliente) | confirmar | COMPLETADA | stock suficiente; margen OK o autorización válida; Σ pagos = total |
| COMPLETADA | anular | ANULADA | `venta.anular`; dentro de la ventana ⚠ E-17; sin devoluciones ⚠ E-18 |
| COMPLETADA | devolver (parcial) | COMPLETADA (con `devuelto_parcial`) | `venta.devolver`; Σ devuelto ≤ vendido; plazo ⚠ E-16 |
| COMPLETADA | devolver (resto) | DEVUELTA_TOTAL | ídem |
| ANULADA / DEVUELTA_TOTAL | cualquiera | — | rechazado |

### 5.2 Transferencia

| Desde | Evento | Hacia | Guarda |
|---|---|---|---|
| — | solicitar | SOLICITADA | `transferencia.solicitar` en destino |
| — | envío de oficio | ⚠ E-19 (¿ENVIADA directo?) | `transferencia.enviar` en origen |
| SOLICITADA | aprobar | APROBADA | ⚠ E-19 (¿se exige siempre?) |
| SOLICITADA / APROBADA | cancelar | CANCELADA | ⚠ E-19 (¿quién?) |
| SOLICITADA / APROBADA | enviar | ENVIADA | stock en origen; cantidades enviadas ⚠ (¿pueden ser distintas de las pedidas?) |
| ENVIADA | recibir (todo cuadra) | RECIBIDA | ubicación de destino por ítem |
| ENVIADA | recibir (con diferencias) | RECIBIDA_CON_INCIDENCIA | crea incidencia |
| RECIBIDA_CON_INCIDENCIA | resolver incidencia | RECIBIDA | ajuste o transferencia de regreso ⚠ E-20 |
| ENVIADA | cancelar | — | **prohibido** [FLUJOS F6] |

Nota: propongo `RECIBIDA_CON_INCIDENCIA` en lugar de `RECIBIDA_PARCIAL` para que el estado final sea uno solo y el pendiente sea explícito. Es una decisión técnica, a confirmar en el ADR.

### 5.3 Compra

BORRADOR → (confirmar) → CONFIRMADA → (anular, con guarda de stock suficiente ⚠ E-10) → ANULADA. BORRADOR → (descartar) → DESCARTADA. Recepción parcial: ⚠ E-10.

### 5.4 Otras

- **Ajuste**: APLICADO directo; PENDIENTE → APROBADO / RECHAZADO solo si el monto supera el umbral (v1.1, ⚠ E-21).
- **Incidencia**: ABIERTA → RESUELTA (ajuste | regreso).
- **Producto**: ACTIVO ↔ DESCONTINUADO (⚠ E-34 define si se vende).
- **Usuario**: PENDIENTE_CAMBIO_CLAVE → ACTIVO ↔ DESACTIVADO (guarda: no puede quedar sin admin).
- **Importación**: SUBIDO → VALIDADO (con o sin errores) → APLICADO | DESCARTADO.
- **Familia de refresh**: ACTIVA → ROTADA… → REVOCADA (por reutilización, logout o desactivación).

## 6. Idempotencia

| ID | Qué | Fase | Aceptación | Tests |
|---|---|---|---|---|
| IDEM-01 | Cabecera `Idempotency-Key` (UUID que genera el cliente por cada intención del usuario) **obligatoria** en: confirmar venta, anular, devolver, enviar o recibir transferencia, confirmar o anular compra, ajustar e importar. Tabla `(org, usuario, clave, ruta, hash_del_request, estado, respuesta, vence_en 24 h)` | F0 (infra) | Misma clave y mismo cuerpo → misma respuesta, sin re-ejecutar; misma clave con otro cuerpo → 422; misma clave en curso → 409 | integración + concurrencia |
| IDEM-02 | IDs de entidad UUIDv7 que puede generar el cliente: deja el sistema "listo para offline" sin construir offline [probable] | F0 | — | unit |

## 7. Concurrencia de stock

- Nivel de aislamiento READ COMMITTED + **bloqueo de filas**: `SELECT … FROM stock_saldo WHERE … FOR UPDATE`, siempre **en orden** `(producto_id, ubicacion_id)` para evitar deadlocks en ventas de varios ítems.
- Validación de disponibilidad dentro de la transacción; si falta stock en alguna línea → rollback completo y 409 con el detalle por línea [FLUJOS F7].
- `CHECK (cantidad >= 0)` como última defensa.
- Costo promedio: bloqueo de la fila `producto_costo` al confirmar la compra.
- Reintento automático solo ante deadlock o error de serialización (como máximo 3 veces, con espera); **nunca** ante un 409 de negocio.
- Tests (QA-04): 20 salidas simultáneas de la última unidad; dos ventas cruzadas A+B y B+A (no debe haber deadlock); anulación y devolución simultáneas de la misma venta; dos compras simultáneas del mismo producto (costo promedio correcto).

---

## 8. Seguridad

| ID | Qué | Fase | Aceptación | Tests |
|---|---|---|---|---|
| SEC-01 | argon2id para contraseñas y PIN (AUTH-01, AUTH-10) | F0 | Parámetros en ADR-006; rehash automático al cambiarlos | unit |
| SEC-02 | JWT corto + refresh rotativo con detección de reutilización (AUTH-03..05) | F0 | Ver AUTH-04 | integración |
| SEC-03 | 2FA TOTP para admin (AUTH-07) ⚠ E-23 | F0 | Ver AUTH-07 | integración |
| SEC-04 | PIN de autorización distinto de la contraseña (AUTH-10) | F4 | Ver AUTH-10 | integración |
| SEC-05 | RBAC que deniega por defecto + alcance por sucursal + filtrado de campos (RBAC-03..05) | F0 | Meta-test de rutas; barrido de fuga de costo; tests IDOR | integración + e2e |
| SEC-06 | **Aislamiento por organización**: toda consulta filtra `organizacion_id` desde un repositorio base (no a mano). **RLS en PostgreSQL**: recomiendo **diferirla a v1.1**, porque el MVP tiene una sola organización y RLS no sirve para el alcance por sucursal (es legítimo ver cantidades de otras) ni para ocultar campos (el costo se oculta en el serializador). Si se implementa: `SET LOCAL app.org_id` por transacción, `FORCE ROW LEVEL SECURITY` y el rol de la app sin `BYPASSRLS` [probable] | F0 (filtro) / v1.1 (RLS) | Test: un usuario de la organización B no ve nada de la A (con dos organizaciones en el seed de test) | integración |
| SEC-07 | Rate limiting: login (por IP y por cuenta), PIN (por aprobador), API general (por usuario) e importación; almacenamiento en memoria (una sola instancia; Redis queda fuera del MVP según CLAUDE §5) | F0 | Superar el límite → 429 con `Retry-After` | integración |
| SEC-08 | Cabeceras: CSP estricta (`default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`), HSTS de 1 año (en el proxy), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Permissions-Policy` (`camera=(self)`), CORS con lista de orígenes permitidos | F0 | Test que verifica las cabeceras en todas las rutas; nota A+ en Mozilla Observatory en staging | e2e |
| SEC-09 | Validación de entrada con zod en todos los endpoints (cuerpo, query, parámetros); límites de tamaño; rechazo de campos desconocidos; subida de archivos con tipo y tamaño máximos; parser de Excel aislado y con límite de filas | F0 | Fuzz básico de endpoints: ningún 500 | integración + fuzz |
| SEC-10 | Errores sin filtrar datos internos (sin trazas en producción); logs con **redacción** de contraseña, PIN, tokens, secretos TOTP y cookies | F0 | Test: un log de login no contiene la contraseña | unit |
| SEC-11 | Auditoría inmutable (AUD-01, AUD-02) | F0 | Ver AUD | integración |
| SEC-12 | **Backups cifrados**: `pg_dump` diario + archivado de WAL para recuperación a un punto en el tiempo (pgBackRest o wal-g); cifrado con `age`; copia fuera del servidor (almacenamiento S3-compatible) y retención 7 diarios / 4 semanales / 12 mensuales | F0 (diario) / F5 (WAL) | El backup existe, está cifrado y está fuera del servidor | script |
| SEC-13 | **Restauración probada**: tarea semanal automática que restaura en un contenedor limpio y corre verificaciones (conteos, invariante del kardex, último evento de auditoría) | F5 | Criterio de PLAN F5 + informe semanal | script + alerta |
| SEC-14 | Secretos: nunca en el repo (`.env.example` sin valores); en producción, archivo de entorno con permisos 600 o Docker secrets; `gitleaks` en pre-commit y en CI; rotación documentada de las llaves JWT y de la llave de cifrado TOTP | F0 | `gitleaks` en verde | CI |
| SEC-15 | Dependencias: lockfile, `pnpm audit` + `osv-scanner` en CI (falla con críticas), Renovate o Dependabot, escaneo de imágenes con Trivy | F0 | CI en verde | CI |
| SEC-16 | **Modelo de amenazas STRIDE** en `docs/seguridad/modelo-amenazas.md`: activos (stock, costos, dinero, credenciales), actores (vendedor deshonesto, ex-empleado, atacante externo, dispositivo robado), fronteras (navegador ↔ API ↔ BD ↔ backups) y amenazas → control → test | F0 (v0) / F5 (revisión) | Cada amenaza alta tiene control y test | revisión |
| SEC-17 | Amenazas internas del rubro: vendedor que anula para quedarse con el efectivo, ajustes de stock para tapar faltantes, ventas bajo margen a conocidos. Controles: auditoría, motivo obligatorio, PIN de un tercero y (v1.1) reporte de anulaciones y ajustes por usuario | F4/F5 | Están cubiertas en el STRIDE | — |
| SEC-18 | Escaneo DAST (OWASP ZAP) contra staging antes del piloto; **pentest externo** antes de abrir el sistema a todas las sucursales | F5 / después | Informe sin hallazgos altos abiertos | externo |
| SEC-19 | Service worker: **no cachear respuestas de la API** con datos sensibles; al cerrar sesión se borran las cachés e IndexedDB | F0/F5 | e2e: tras logout no quedan datos de la API en `CacheStorage` | e2e |

## 9. Frontend

### 9.1 Base y sistema de diseño

| ID | Qué | Fase | Aceptación | Tests |
|---|---|---|---|---|
| FE-01 | App shell: rutas (TanStack Router, propuesta), capa de datos (TanStack Query), cliente de API generado del OpenAPI, manejo global de errores, refresco silencioso del token | F0 | Un 401 dispara un refresh transparente; si el refresh falla, vuelve al login conservando el borrador | e2e |
| FE-02 | **Tokens de diseño** en un solo lugar (CSS custom properties generadas desde `tokens.ts`): color (semánticos: superficie, texto, acento, éxito, alerta, peligro), tipografía, espacio, radios, sombras, **movimiento** (duraciones y curvas); temas **claro y oscuro** + `prefers-color-scheme` + selector manual | F0 | Cambiar un token cambia toda la app; no hay colores escritos a mano en los componentes (lint) | lint + visual |
| FE-03 | Componentes base accesibles sobre primitivas sin estilo (Radix, propuesta): Button, IconButton, Input, NumberInput (dinero), Select, Combobox, Dialog, Drawer, Toast, Tooltip, Tabs, Table virtualizada (TanStack Virtual), Badge, Skeleton, EmptyState, ErrorState, Kbd, CommandPalette, ConfirmDialog con motivo, PinPad | F0–F1 | Cada componente pasa axe y se puede usar con teclado; catálogo en Storybook o Ladle | unit + axe + visual |
| FE-04 | Estados **vacío, carga (skeleton) y error** diseñados para cada pantalla de datos | todas | Lista de pantallas × 3 estados, revisada en la UI | e2e de estados |
| FE-05 | **Paleta de comandos** (Ctrl/⌘+K) y atajos globales: `F2` buscar, `F4` cobrar, `Esc` cancelar, `+`/`-` cantidad, `Alt+1..9` elegir resultado, `?` ver atajos. Los atajos se documentan en la propia UI | F1/F4 | Todos los flujos de mostrador se completan sin mouse | e2e solo con teclado |
| FE-06 | **Animaciones con presupuesto**: solo `transform` y `opacity`; en las pantallas de mostrador ≤ 200 ms y **nunca bloquean la entrada** (la animación corre mientras el foco ya está listo); `prefers-reduced-motion` → 0 ms; **modo "mostrador rápido"** (preferencia de usuario o equipo) → 0 ms; View Transitions API con CSS antes que una librería de animación | F1–F4 | Test que mide que el tiempo de interacción del POS no cambia con animaciones o sin ellas (± 5 %) | e2e perf |
| FE-07 | Accesibilidad AA: contraste (verificado en los tokens de los dos temas), foco visible, orden de foco, `aria-live` para errores de stock y margen, objetivos táctiles ≥ 44 px | todas | axe sin violaciones serias o críticas en CI; revisión manual con lector de pantalla en las 3 pantallas clave | axe en e2e |
| FE-08 | Presupuesto de rendimiento [propuesta, a fijar en ADR-011]: JS inicial de la ruta de mostrador ≤ 180 KB gzip; LCP ≤ 2,5 s en un celular de gama media con 4G; INP ≤ 200 ms; búsqueda: de la tecla al resultado pintado ≤ API + 50 ms | F1 | Lighthouse CI y `size-limit` en CI; falla si se supera | CI |
| FE-09 | Formato local: `es-BO`, `Bs` con separador de miles `.` y decimal `,`, fechas `dd/mm/aaaa`, hora local | F0 | — | unit |

### 9.2 Pantallas por flujo

| Flujo | Pantallas | Fase |
|---|---|---|
| F1 | Login · 2FA · enrolamiento 2FA + códigos de recuperación · cambio de contraseña obligatorio · selector de sucursal · mis sesiones | F0 |
| F2 | Asistente de configuración inicial (organización → sucursales → ubicaciones → roles → usuarios → categorías y marcas → atributos → margen → tipo de cambio) | F0–F2 |
| F3 | Lista de productos · ficha (códigos, atributos dinámicos, compatibilidad, equivalencias, historial de precio y costo según permiso) · importador (subir → reporte → confirmar) · atributos · categorías y marcas · vehículos | F1 |
| F4 | **Búsqueda de mostrador** (un cuadro, resultados con stock por sucursal y ubicación, panel de equivalentes, acción para solicitar transferencia) | F1 |
| F5 | Lista de compras · editor de compra (ítems, costos adicionales, prorrateo, vista previa del costo real) · proveedores · tipo de cambio | F3 |
| F6 | Bandeja de transferencias (entrantes y salientes) · nueva solicitud · preparar envío · recepción por ítem · incidencias | F2 |
| F7 | **POS**: búsqueda + carrito + semáforo de margen + PinPad de autorización + cobro + comprobante | F4 |
| F8 | Detalle de venta · anular (motivo) · devolver (ítems, cantidades, ubicación, motivo) | F4 |
| F9 | Stock por sucursal y ubicación · kardex de un producto · ajuste · reubicación · (v1.1) conteo | F2 |
| F11 | Visor de auditoría | F5 |
| F12 | Usuarios · roles (matriz de permisos) · sesiones activas · configuración | F0 |

### 9.3 Modo "mostrador rápido" (POS)

- Al entrar, el foco está en la búsqueda. `Enter` agrega el primer resultado; un escaneo agrega directo.
- Cantidad editable sin mouse; `F4` cobra; método de pago con una tecla; `Enter` confirma; el comprobante se imprime solo, si así se configura.
- Un error de stock o de margen no saca al vendedor del flujo: aparece en la línea, con foco en la acción que lo resuelve.
- **Meta**: venta de 3 ítems en menos de 30 s por teclado [PLAN F4]. El tiempo del sistema (la suma de las latencias que ve el usuario) debe quedar en ≤ 3 s, para que el resto lo ponga la persona.

## 10. Móvil

| ID | Qué | Fase | Aceptación | Tests |
|---|---|---|---|---|
| MOB-01 | PWA instalable: manifest (íconos, `display: standalone`, colores del tema) y service worker (Workbox o `vite-plugin-pwa`) que **precachea solo el shell**; la API va siempre a la red; aviso de nueva versión con "actualizar" | F0/F1 | Instalable en Chrome Android y en el escritorio; Lighthouse PWA en verde | e2e |
| MOB-02 | Layouts mobile-first: búsqueda, ficha de producto, recepción de transferencias y stock usables a 360 px; el POS completo se prioriza para PC o tablet (⚠ E-26); las pantallas de admin se dejan **para escritorio** en el MVP | F1–F4 | Pruebas e2e en viewport de 360 × 800 en las pantallas marcadas | e2e |
| MOB-03 | **Abstracción del escáner** `ScannerSource` → eventos `scan(code)`. Implementaciones: `KeyboardWedgeScanner` (lector USB o Bluetooth en modo teclado: detecta ráfagas con < 30 ms entre teclas que terminan en Enter, sin robarle el foco a otros campos) y `CameraScanner` (API `BarcodeDetector` donde exista, con respaldo ZXing-wasm; iOS Safari no trae `BarcodeDetector` [probable]). La búsqueda solo conoce la interfaz | F1 (USB) / v1.1 (cámara) | Un escaneo simulado agrega el producto; tipear rápido a mano no se confunde con un escaneo | unit + e2e |
| MOB-04 | Adaptador de almacenamiento `LocalStore` sobre IndexedDB (`idb`): preferencias, borrador del POS y caché de catálogo no sensible. **Nunca tokens ni costos**. Se borra al cerrar sesión | F0 | e2e de logout (SEC-19) | e2e |
| MOB-05 | Abstracción de impresión `Printer` (navegador `window.print` con CSS de 80 mm; luego ESC/POS) ⚠ E-26 | F4 | — | manual |
| MOB-06 | Offline real (cola local de ventas + sincronización + conflictos de stock) | v2 ⚠ E-25 | — | — |

**Qué habría que cambiar para empaquetar con Capacitor** (lista para ADR-010; no se construye ahora):

1. **Origen y CORS**: la app corre en `capacitor://localhost` (iOS) o `https://localhost` (Android) → agregarlos a la lista de CORS y revisar la CSP.
2. **Refresh token**: las cookies `SameSite=Strict` entre orígenes distintos no funcionan bien en un WebView → para el cliente nativo, guardar el refresh en el almacenamiento seguro del sistema (Keychain o Keystore, con un plugin) y enviarlo en el cuerpo. El servidor acepta las dos variantes según el tipo de cliente.
3. **Service worker**: en Capacitor los recursos van dentro de la app; la estrategia de actualización pasa a ser por tienda o por actualizaciones en vivo → aislar el registro del SW detrás de un `isNative()`.
4. **Escáner**: nueva implementación `NativeScanner` (ML Kit o plugin de código de barras) detrás de `ScannerSource`.
5. **Impresión**: impresoras térmicas Bluetooth vía plugin detrás de `Printer`.
6. **Compartir comprobante**: `navigator.share` → plugin Share.
7. **Notificaciones push**: FCM y APNs (hoy solo existe la bandeja interna).
8. **Áreas seguras, barra de estado, botón atrás de Android y teclado virtual**: ajustes de layout y de navegación.
9. **Biometría** (opcional) para desbloquear el PIN.
10. **Requisitos de las tiendas**: política de privacidad, borrado de cuenta y revisión de la app.

Para que esto sea barato después [seguro]: cámara, impresión, almacenamiento y compartir **solo** se usan a través de sus adaptadores; ningún componente toca `navigator.*` directamente (regla de lint).

## 11. Calidad

| ID | Qué | Fase | Aceptación |
|---|---|---|---|
| QA-01 | **Unitarios** (Vitest): normalización de códigos, prorrateo, costo promedio, margen, máquinas de estado, validador de atributos, permisos | F0+ | Cobertura ≥ 90 % en `inventario`, `compras`, `ventas` (dominio), `auth` y `rbac`; el resto, sin mínimo |
| QA-02 | **Integración** con PostgreSQL real (Testcontainers), nunca con mocks de la BD; cada test en una transacción o en una base nueva | F0+ | Toda la suite corre en CI en menos de 10 min |
| QA-03 | **Property-based** (fast-check): invariante del kardex, Σ prorrateo, Σ devuelto ≤ vendido | F2–F4 | 1.000 casos por propiedad en CI |
| QA-04 | **Concurrencia**: los escenarios de §7 | F2–F4 | Ninguno da resultados intermitentes en 50 corridas seguidas |
| QA-05 | **Permisos**: matriz generada desde el registro de rutas (rol × endpoint → código esperado), IDOR entre sucursales y barrido de fuga de costo | F0+ | Un endpoint nuevo sin una fila en la matriz hace fallar CI |
| QA-06 | **Rendimiento de búsqueda**: k6 con 50.000 productos, mezcla de consultas (40 % código exacto, 30 % texto con errores, 30 % vehículo + texto), 20 usuarios virtuales concurrentes, en hardware igual al de producción. **p95 < 300 ms medido en la API**. Aparte se mide el tiempo de punta a punta desde una red de Santa Cruz (incluye la latencia hasta el servidor, que depende de dónde esté alojado) | F1 | Informe en CI nocturno; alerta si sube |
| QA-07 | **E2E** (Playwright): login + 2FA, búsqueda, venta de 3 ítems por teclado (cronometrada), venta bajo margen con PIN, anulación, devolución, transferencia completa con incidencia, compra con prorrateo, importación con errores | F1–F5 | Corren en cada PR contra el stack levantado con Docker |
| QA-08 | **Accesibilidad** con axe dentro de los e2e | F1+ | Sin violaciones serias o críticas |
| QA-09 | **Prueba con usuarios**: 3 vendedores reales hacen 5 ventas cada uno, cronometradas | F4 | Mediana de menos de 30 s para 3 ítems |
| CI-01 | Pipeline: lint → typecheck → unit → integración → build → e2e → auditoría de dependencias, gitleaks y Trivy → size-limit y Lighthouse; perf (k6) nocturno | F0 | Rama principal protegida; PR en verde para mergear |
| CD-01 | Despliegue: imagen Docker etiquetada con el SHA; staging automático con cada merge; producción manual con aprobación; migraciones antes de iniciar la app; rollback a la imagen anterior (migraciones compatibles hacia atrás: patrón expand/contract) | F5 | Rollback ensayado en staging |
| OBS-01 | Logs estructurados (pino) en JSON con `request_id`, usuario, sucursal y redacción de datos sensibles | F0 | — |
| OBS-02 | Errores de frontend y backend (Sentry o GlitchTip autoalojado), sin datos sensibles en el payload | F5 | Un error provocado aparece en menos de 1 min |
| OBS-03 | Uptime (Uptime Kuma o similar) sobre `/health/ready`, con alerta a WhatsApp o Telegram del responsable | F5 | Una caída provocada alerta en menos de 2 min |
| OBS-04 | Métricas mínimas: latencia por ruta (p50/p95), `pg_stat_statements`, tamaño de la BD, resultado de backups y de restauraciones | F5 | Tablero simple |

## 12. Operación

| ID | Qué | Fase | Aceptación |
|---|---|---|---|
| OPS-01 | Docker Compose para desarrollo (`docker compose up` levanta API, web y PostgreSQL desde cero) [PLAN F0] | F0 | En una máquina limpia arranca sin pasos manuales |
| OPS-02 | Entornos dev / staging / prod con configuración por variables; staging con datos sintéticos (nunca una copia de producción sin anonimizar) | F0/F5 | — |
| OPS-03 | Producción: VPS + Docker Compose + Caddy (TLS automático, HSTS) + firewall (solo 80/443 y SSH con llave) + actualizaciones de seguridad automáticas del sistema operativo. Región del VPS a decidir midiendo la latencia desde Santa Cruz | F5 | Escaneo de puertos: solo 22, 80 y 443 |
| OPS-04 | Backups y restauración (SEC-12, SEC-13) + runbook "restaurar en 30 min" | F5 | Ensayado una vez antes del piloto |
| OPS-05 | Monitoreo (OBS-02..04) y runbook de incidentes (caída, discrepancia de stock, sospecha de acceso indebido) | F5 | — |
| OPS-06 | Carga de datos reales: limpieza del Excel del dueño, plantillas del importador, conteo físico inicial por sucursal, con costo ⚠ E-08, E-35 | F1–F5 | Cada producto del piloto tiene ubicación y costo |
| OPS-07 | Capacitación: manual de 2 páginas por rol, video corto (2–3 min) de la venta por teclado y sesión presencial de 1 h por sucursal | F5 | Cada vendedor completa una venta de prueba sin ayuda |
| OPS-08 | **Piloto en una sucursal** durante 1 semana: acompañamiento los 2 primeros días, conciliación diaria del stock y criterio de salida (PLAN F5: ninguna discrepancia sin explicar) | F5 | Informe de piloto con discrepancias y causas |
| OPS-09 | Plan de despliegue en las demás sucursales (una por semana) | después | — |

---

## 13. Trazabilidad flujo → ítems (resumen)

| Flujo | Ítems principales |
|---|---|
| F1 | AUTH-01..09, AUTH-11, USR-03, SEC-01..03, SEC-07 |
| F2 | USR-02, SUC-01, SUC-02, CAT-03, CAT-04, CFG-01, FX-01 |
| F3 | CAT-01..06, VEH-01, COMP-01, EQV-01 |
| F4 | BUS-01..07, RBAC-05, MOB-03 |
| F5 | PRV-01, FX-01, CMP-01..05, INV-03 |
| F6 | TRF-01..03, NOTIF-01, SUC-02 |
| F7 | VTA-01..07, AUTH-10, AUTH-12, IDEM-01, INV-04, FE-05, FE-06 |
| F8 | VTA-08, VTA-09 |
| F9 | INV-05..10 |
| F10 | CLI-01, CLI-02 (v1.1) |
| F11 | AUD-01..03, INV-10, REP-01 (v1.1) |
| F12 | USR-01, RBAC-02, RBAC-06 (v1.1), AUTH-06 |

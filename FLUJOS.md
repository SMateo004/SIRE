# FLUJOS.md — Flujos coherentes del sistema de repuestos

> Complementa `CLAUDE.md` (reglas) y `PLAN.md` (fases).
>
> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md` > `PLAN_DE_TRABAJO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.
> Marcas: **[REGLA]** viene de CLAUDE.md/libreta. **[SUPUESTO]** lo propongo yo y debe confirmarlo el dueño. No convertir un [SUPUESTO] en código sin confirmación.

## 0. Principios transversales

- Toda acción que cambia stock, precio, costo, permisos o dinero produce un registro en `auditoria` y, si afecta stock, un movimiento de kardex inmutable [REGLA].
- Toda pantalla operativa funciona con teclado y mouse en el navegador de la PC de mostrador. Celular y tablet quedan fuera del MVP (§6).
- Toda mutación crítica es idempotente (clave de idempotencia): un doble clic o un reintento por mala red no duplica una venta [SUPUESTO, recomendado].
- Estados siempre explícitos y con transiciones permitidas definidas (máquinas de estado abajo). Cualquier transición no listada se rechaza en el backend.
- El frontend nunca decide permisos: solo los refleja. El backend valida siempre.

## 1. Mapa de actores y permisos (resumen)

| Actor | Puede | No puede por defecto |
|---|---|---|
| Admin | Todo: configuración, usuarios, roles, costos, márgenes, cargas tributarias, precios (F13), estaciones y PIN, auditoría, ajustes, anulaciones | — |
| Empleado (vendedor) | Buscar, vender, ver stock (cantidad) de otras sucursales | Ver costos/márgenes, ajustar stock, vender bajo margen, anular, operar transferencias (por defecto; el admin puede asignarle esos permisos) |
| Empleado (almacenista) | Ver stock (cantidad) de otras sucursales, recepcionar compras (cantidades y ubicación, `compra.recepcionar`), reubicar productos (`stock.reubicar`) | Vender, ver costos, registrar costos de compra, operar transferencias (por defecto; el admin puede asignarle esos permisos) |
| Cliente final | Nada en el sistema (no hay e-commerce en MVP) | — |

Roles editables desde UI. Permisos granulares: `producto.ver_costo`, `venta.crear`, `venta.descuento`, `venta.bajo_margen`, `venta.anular`, `venta.devolver`, `stock.ajustar`, `transferencia.solicitar|enviar|recibir|cancelar`, `compra.crear`, `compra.recepcionar`, `compra.registrar_costo`, `precio.editar`, `stock.reubicar`, `estacion.gestionar`, `atributo.gestionar`, `usuario.gestionar`, `auditoria.ver`, `reporte.ver`.

Los permisos de compra no dependen de `producto.ver_costo`:
- `compra.recepcionar`: registra cantidades recibidas y ubicación, sin ver costos.
- `compra.registrar_costo`: carga costos de compra y adicionales, y ve la vista previa del costo real de esa compra.

Ninguno de los dos da acceso a costos o márgenes fuera de la compra.

## 2. Flujos

### F1. Acceso y sesión
1. Login (usuario + contraseña) → si el usuario tiene 2FA obligatorio (admin siempre), pide TOTP.
2. Selección de sucursal activa (si pertenece a varias). La sucursal activa fija desde dónde se descuenta stock.
3. Sesión: access token corto + refresh rotativo; cierre por inactividad configurable; "cerrar todas las sesiones" disponible.
4. Fallos: bloqueo progresivo tras N intentos, aviso al admin en intentos sospechosos.
5. **Estación compartida** [DUEÑO, D-06]: en una PC registrada como estación, un usuario abre la sesión de la estación con su contraseña.
   - Después, cada vendedor confirma cada venta con su **PIN** (6 dígitos), sin cerrar la sesión.
   - El PIN se bloquea tras 5 intentos fallidos, y la estación se bloquea por inactividad (tiempo configurable).
   - El admin puede bloquear una estación o un PIN a distancia.
- Salida: sesión con permisos efectivos por sucursal cargados.

### F2. Configuración inicial (solo Admin, una vez)
Organización → sucursales (+ marcar la central) → ubicaciones por sucursal (pasillo/estante/nivel) → roles y permisos → usuarios → categorías/marcas → atributos configurables → política de margen mínimo (global, por categoría, por producto; gana el más específico) → cargas tributarias (IVA + IT, versionadas) → estaciones de trabajo y quién puede usar cada una → tipo de cambio USD→BOB → reglas de prorrateo por defecto.
- Dependencia: sin sucursal y ubicación no se puede dar de alta stock [REGLA].

### F3. Catálogo (alta de producto)
1. Admin/rol con `producto.crear` crea producto: SKU interno, nombre, marca, categoría, unidad, margen mínimo opcional, atributos (según categoría).
   - El precio no se fija aquí: el producto nace en `PRECIO_PENDIENTE` y su precio se aprueba en F13, cuando ya se conoce el costo [DUEÑO, D-05].
2. Agrega códigos: OEM, proveedor, EAN (normalizados automáticamente).
3. Agrega compatibilidad (vehículo/rango de años) y equivalencias (simétricas; el sistema crea ambos sentidos).
4. Estado del producto: ACTIVO / DESCONTINUADO (nunca se borra si tiene movimientos).
- Importación masiva (Excel/CSV): subir → validar en seco → reporte de errores por fila → confirmar → aplicar en lote con rollback si falla. Reversible por lote. Es el **camino principal de carga**, porque los datos de productos aún no existen [DUEÑO, D-01].
- Si la importación incluye stock, cada fila exige **costo unitario** y ubicación; una fila sin costo es un error de validación (regla de `CLAUDE.md` §3).

### F4. Buscar un repuesto (flujo estrella)
1. Un cuadro de búsqueda; el sistema detecta si es código (normaliza) o texto/vehículo.
2. Lista de resultados: nombre, marca, precio, stock por sucursal, **ubicación exacta**, badge de compatibilidad.
3. Si stock = 0 en mi sucursal: muestra stock en otras sucursales y, a quien tiene `transferencia.solicitar`, el botón "Solicitar transferencia".
4. Si stock = 0 en todas: muestra **equivalentes con stock** (IDENTICO primero, ALTERNATIVO después) y dónde están.
5. Acciones desde el resultado: agregar a venta, ver detalle y, con `transferencia.solicitar`, solicitar transferencia.
- Empleado sin `producto.ver_costo` nunca recibe costo en la respuesta (el campo no viaja).
- Un producto en `PRECIO_PENDIENTE` aparece en la búsqueda, marcado "sin precio aprobado", y no se puede agregar a una venta.

### F5. Ingreso de mercadería (compra)
Estados: BORRADOR → CONFIRMADA → (ANULADA con permiso).
1. Crear compra (`compra.crear`): proveedor, moneda (BOB/USD), tipo de cambio del día, ítems con cantidad.
2. Registrar costos (`compra.registrar_costo`): costo por ítem y costos adicionales (flete, aduana, otros), y elegir prorrateo: por valor / por unidad / por peso [SUPUESTO: por valor por defecto].
3. Vista previa del costo real por ítem antes de confirmar (solo con `compra.registrar_costo`).
4. Recepcionar (`compra.recepcionar`): cantidad real recibida y ubicación por ítem, sin ver costos.
5. Confirmar → genera movimientos de entrada en inventario **central** [DUEÑO, D-03] en la zona del producto en esa sucursal → recalcula costo promedio ponderado → guarda historial de costo. No se confirma sin costos registrados ni sin recepción.
6. Los productos nuevos o con costo nuevo pasan a la lista de precios sugeridos de F13. Un producto nuevo queda en `PRECIO_PENDIENTE`; uno que ya tenía precio lo conserva.

- Quién hace cada paso y en qué orden (por ejemplo, si la recepción va antes que el registro de costos) sigue abierto (pregunta E-11 de `docs/auditoria-flujos.md`).
- Anular compra: solo si el stock ingresado sigue íntegro; genera movimiento inverso.
- Una compra confirmada es inmutable; se corrige con anulación + nueva compra.

### F6. Transferencia entre sucursales
Estados (máquina única): **SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL**. **CANCELADA solo desde SOLICITADA**, es decir, antes de ENVIADA. Cualquier otra transición se rechaza.

| Desde | Hacia | Cuándo |
|---|---|---|
| — | SOLICITADA | La sucursal destino solicita (`transferencia.solicitar`) |
| SOLICITADA | ENVIADA | El origen prepara y envía (`transferencia.enviar`) |
| SOLICITADA | CANCELADA | Se cancela antes del envío (`transferencia.cancelar`) |
| ENVIADA | RECIBIDA | Lo recibido coincide con lo enviado (`transferencia.recibir`) |
| ENVIADA | RECIBIDA_PARCIAL | Lo recibido difiere de lo enviado (`transferencia.recibir`) |

1. La sucursal destino solicita. Un envío de oficio de la central crea la transferencia y la envía en la misma operación (SOLICITADA → ENVIADA).
2. El origen marca ENVIADA: descuenta del origen y la mercadería pasa a la ubicación EN_TRÁNSITO de la sucursal destino, donde no se puede vender.
3. El destino confirma la recepción por ítem, con la cantidad real y la ubicación de destino (obligatoria), y el stock ingresa.
4. Si hay diferencia (faltante o sobrante), el estado es RECIBIDA_PARCIAL y se genera una incidencia auditada; el admin la resuelve con un ajuste o un reclamo.
- Cancelar después de ENVIADA no existe: se recibe y se devuelve con otra transferencia.
- Quién puede cancelar y si el origen puede enviar menos de lo pedido siguen abiertos (pregunta E-19 de `docs/auditoria-flujos.md`).

### F7. Venta rápida
Estados de venta: BORRADOR → COMPLETADA → ANULADA | (con devoluciones parciales).
1. Buscar → agregar ítems (cantidad, precio aprobado editable según permiso). Un producto en `PRECIO_PENDIENTE` no se puede agregar.
2. Cliente: opcional (CRM) — vender sin cliente debe ser posible [SUPUESTO].
3. Alerta de margen en vivo por ítem y total (solo visible para quien tiene permiso de ver margen; los demás ven solo semáforo "OK / requiere autorización").
   - Margen = (precio × (1 − cargas) − costo real) / precio [SUPUESTO: lectura A; definición en `CLAUDE.md` §3].
   - El mínimo aplicable se resuelve producto > categoría > global.
4. Si margen < mínimo: bloqueo suave → pide autorización (rol con `venta.bajo_margen` o PIN de admin) → queda registrado quién, cuándo, motivo.
5. Cobro: método (efectivo, QR, transferencia, tarjeta) [SUPUESTO: lista a confirmar]; opción crédito solo si el dueño lo confirma.
6. Confirmar con el **PIN del vendedor** (en una estación compartida): descuenta stock de **mi sucursal** con control de concurrencia; congela costo real, cargas y margen (snapshot); asigna número interno. La venta queda a nombre del vendedor del PIN y de la estación.
7. Comprobante interno (impresión/PDF/compartir). Campo `numero_factura_fisica` editable luego (conciliación).
- Si el stock cambió entre agregar y confirmar → error claro, sin venta parcial silenciosa.
- Meta: venta de 3 ítems < 30 s por teclado.

### F8. Anulación y devolución
- **Anulación** (misma jornada, venta completa): permiso `venta.anular`, motivo obligatorio → movimiento inverso, la venta queda ANULADA (no se borra, no se anula dos veces).
- **Devolución** (parcial o total): permiso `venta.devolver`, selecciona ítems/cantidades, motivo, **sucursal y ubicación donde se repone** → movimiento de entrada al costo del snapshot → reembolso/nota de crédito según política [SUPUESTO: a definir].
- Cuánta antigüedad permite devolver: [SUPUESTO] a definir con el dueño.

### F9. Ajuste de inventario y conteo físico
1. Conteo: abrir sesión de conteo por sucursal/ubicación → ingresar cantidades contadas → sistema muestra diferencias.
2. Aplicar ajuste: requiere `stock.ajustar` + motivo; genera movimientos, nunca edita el saldo.
3. Ajustes sobre umbral de valor requieren segunda aprobación del admin [SUPUESTO].
4. **Reubicación** [DUEÑO, D-07]: cambiar la zona única de un producto en una sucursal es un movimiento `REUBICACION` (saca de la zona vieja y pone en la nueva) con `stock.reubicar` y motivo, auditado. No cambia el total de la sucursal.
- El conteo inicial por sucursal es prerrequisito del arranque (PLAN.md, riesgos) y exige **costo unitario** por ítem, además de cantidad y ubicación. Sin costo no se carga (regla de `CLAUDE.md` §3).

### F10. Clientes (CRM, v1.1 — definición pendiente)
Cliente → vehículos del cliente → historial de compras → interacciones. Alcance real depende de la pregunta abierta "¿qué significa CRM?".

### F11. Reportes y auditoría
- Auditoría: filtrar por usuario/entidad/fecha; ver antes/después; exportar. Solo `auditoria.ver`.
- Reportes (v1.1): ventas, margen, rotación, stock mínimo, diferencias de transferencia.

### F12. Administración de seguridad
Alta/baja de usuarios (baja = desactivar, nunca borrar), reseteo de contraseña, ver/cerrar sesiones activas, cambios de permisos auditados con aprobación de otro admin cuando existan ≥2 admins [SUPUESTO].
- Estaciones (`estacion.gestionar`): registrar y desactivar estaciones, decidir quién usa cada una, fijar tiempos de bloqueo, resetear y bloquear PIN a distancia. Todo queda auditado.

### F13. Fijar precio tras la importación [DUEÑO, D-05]
Estados del producto: **PRECIO_PENDIENTE → VENDIBLE**. Solo un producto VENDIBLE entra en una venta.

1. Compra confirmada (F5) → costo real calculado; los productos nuevos quedan en `PRECIO_PENDIENTE`.
2. El sistema muestra al dueño una **lista de precios sugeridos**: por producto, costo real, cargas, margen mínimo resuelto por la política y precio sugerido.
3. El dueño ajusta en masa (por categoría) o uno a uno, y **aprueba el lote** (`precio.editar`).
4. Al aprobar, el producto pasa a `VENDIBLE` y queda el historial de precio (quién, cuándo, precio y margen).
5. Una nueva importación a otro costo **no cambia** el precio aprobado; si el margen cae bajo el mínimo, avisa.
6. Si el costo nuevo desvía el costo promedio ponderado más allá de un umbral configurable, se genera una alerta para revisar precios [SUPUESTO; el umbral es pregunta abierta en `PLAN.md` §1].

- El precio sugerido usa la fórmula de margen de `CLAUDE.md` §3 (lectura A [SUPUESTO] hasta que confirme el contador).
- Precio único o por sucursal, y mayorista/minorista, siguen abiertos (`PLAN.md` §1); este flujo supone un precio único hasta tener la respuesta.

## 3. Huecos detectados en los documentos actuales

1. **Cierre de caja / arqueo**: no existe en ningún flujo; casi seguro hará falta si hay efectivo [probable]. Pregunta abierta ya registrada; sin respuesta no se construye.
2. **Cotizaciones y reservas de producto**: no hay flujo; típico en repuestos [probable].
3. **Precios mayorista/minorista**: afectan F4, F7 y F13; pregunta bloqueante del HITO 6 (`PLAN.md` §1).
4. **Proveedores** como entidad: referenciados en códigos y compras, pero sin módulo de gestión.
5. **Pedidos de reposición / stock mínimo**: solo en reportes v1.1, sin flujo de compra sugerida.
6. **Pérdida/rotura/garantía de proveedor**: sin flujo.
7. **Notificaciones** (transferencia pendiente, stock bajo): v2 en PLAN, pero F6 las necesita para funcionar bien en la práctica [probable].
8. **Offline**: resuelto. Con internet está bien [DUEÑO, D-02]; offline fuera del MVP. Si cae internet en mostrador, la venta se detiene.

## 4. Seguridad (nivel exigido)

Obligatorio en MVP [REGLA/seguro]: argon2id, JWT corto + refresh rotativo con detección de reutilización, validación estricta de entrada (esquemas), rate limiting y bloqueo progresivo, RBAC con denegación por defecto, auditoría inmutable, HTTPS/HSTS, cabeceras seguras (CSP, etc.), backups cifrados con prueba de restauración, secretos fuera del repo, dependencias auditadas en CI.
Recomendado en MVP [SUPUESTO]: 2FA TOTP para admin, PIN de autorización distinto de la contraseña, claves de idempotencia, aislamiento por `organizacion_id` y sucursal en cada consulta, logs sin datos sensibles, RLS en PostgreSQL para tablas críticas.
Después (v2): passkeys/WebAuthn, detección de anomalías, firma de eventos de auditoría (hash encadenado), pentest externo.
Límite honesto: "sofisticado" no es "infalible"; sin pentest externo no se puede afirmar nivel alto [seguro].

## 5. UX/UI de lujo (reglas de diseño)

- Sistema de diseño propio (tokens de color, tipografía, espacio, radios, sombras, movimiento) en un solo lugar; modo claro y oscuro.
- Animaciones con propósito: transiciones de estado, feedback de acciones, listas con entrada escalonada, micro-interacciones; todas respetan `prefers-reduced-motion`.
- **Presupuesto de rendimiento**: animación nunca puede alargar el flujo de venta; en mostrador toda animación < 200 ms y desactivable (modo "mostrador rápido") [seguro: conflicto real entre lujo y velocidad].
- Accesibilidad: contraste AA, foco visible, teclado completo, objetivos táctiles ≥ 44 px.
- Estados vacíos, de carga (skeletons) y de error diseñados, no por defecto.
- Atajos de teclado documentados en la propia UI (paleta de comandos).

## 6. Web primero; móvil fuera del MVP

- El MVP es una **aplicación web para el navegador de la PC de mostrador**. No incluye PWA, app móvil, empaquetado con Capacitor, escáner por cámara ni modo offline.
- Lector de código de barras USB: entra como teclado al cuadro de búsqueda.
- Cualquier versión móvil se decide después del MVP, con un ADR propio.
- Offline real (cola de ventas locales + sincronización con resolución de conflictos de stock) es complejo y de alto riesgo; no mezclar con el MVP sin decisión explícita [probable].

## 7. Realidad Bolivia (contexto)

Santa Cruz de la Sierra, almacén central y sucursales [DUEÑO, D-03], moneda BOB con USD de referencia, factura física, IVA + IT (16 % en total) [DUEÑO, D-04; base de cálculo por confirmar con el contador], pagos frecuentes por QR/transferencia [SUPUESTO], conectividad variable, dispositivos mixtos (PC + celular); el MVP apunta a la PC de mostrador. Todo lo marcado [SUPUESTO] debe pasar por la semana 0.

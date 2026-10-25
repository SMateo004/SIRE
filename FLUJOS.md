# FLUJOS.md — Flujos coherentes del sistema de repuestos

> Complementa `CLAUDE.md` (reglas) y `PLAN.md` (fases). Si un flujo contradice una regla de `CLAUDE.md`, gana `CLAUDE.md` y se registra la contradicción en "Preguntas abiertas" de `PLAN.md`.
> Marcas: **[REGLA]** viene de CLAUDE.md/libreta. **[SUPUESTO]** lo propongo yo y debe confirmarlo el dueño. No convertir un [SUPUESTO] en código sin confirmación.

## 0. Principios transversales

- Toda acción que cambia stock, precio, costo, permisos o dinero produce un registro en `auditoria` y, si afecta stock, un movimiento de kardex inmutable [REGLA].
- Toda pantalla operativa funciona con teclado (mostrador) y con touch (celular/tablet) [SUPUESTO].
- Toda mutación crítica es idempotente (clave de idempotencia): un doble clic o un reintento por mala red no duplica una venta [SUPUESTO, recomendado].
- Estados siempre explícitos y con transiciones permitidas definidas (máquinas de estado abajo). Cualquier transición no listada se rechaza en el backend.
- El frontend nunca decide permisos: solo los refleja. El backend valida siempre.

## 1. Mapa de actores y permisos (resumen)

| Actor | Puede | No puede por defecto |
|---|---|---|
| Admin | Todo: configuración, usuarios, roles, costos, márgenes, auditoría, ajustes, anulaciones | — |
| Empleado (vendedor) | Buscar, vender, ver stock (cantidad) de otras sucursales, solicitar transferencias | Ver costos/márgenes, ajustar stock, vender bajo margen, anular |
| Empleado (almacenista) | Recibir/enviar transferencias, registrar ingresos, mover ubicación | Vender, ver costos |
| Cliente final | Nada en el sistema (no hay e-commerce en MVP) | — |

Roles editables desde UI. Permisos granulares: `producto.ver_costo`, `venta.crear`, `venta.descuento`, `venta.bajo_margen`, `venta.anular`, `venta.devolver`, `stock.ajustar`, `transferencia.solicitar|enviar|recibir`, `compra.crear`, `atributo.gestionar`, `usuario.gestionar`, `auditoria.ver`, `reporte.ver`.

## 2. Flujos

### F1. Acceso y sesión
1. Login (usuario + contraseña) → si el usuario tiene 2FA obligatorio (admin siempre), pide TOTP.
2. Selección de sucursal activa (si pertenece a varias). La sucursal activa fija desde dónde se descuenta stock.
3. Sesión: access token corto + refresh rotativo; cierre por inactividad configurable; "cerrar todas las sesiones" disponible.
4. Fallos: bloqueo progresivo tras N intentos, aviso al admin en intentos sospechosos.
- Salida: sesión con permisos efectivos por sucursal cargados.

### F2. Configuración inicial (solo Admin, una vez)
Organización → sucursales (+ marcar la central) → ubicaciones por sucursal (pasillo/estante/nivel) → roles y permisos → usuarios → categorías/marcas → atributos configurables → margen mínimo (global; luego por categoría/producto) → tipo de cambio USD→BOB → reglas de prorrateo por defecto.
- Dependencia: sin sucursal y ubicación no se puede dar de alta stock [REGLA].

### F3. Catálogo (alta de producto)
1. Admin/rol con `producto.crear` crea producto: SKU interno, nombre, marca, categoría, unidad, precio base, margen mínimo opcional, atributos (según categoría).
2. Agrega códigos: OEM, proveedor, EAN (normalizados automáticamente).
3. Agrega compatibilidad (vehículo/rango de años) y equivalencias (simétricas; el sistema crea ambos sentidos).
4. Estado del producto: ACTIVO / DESCONTINUADO (nunca se borra si tiene movimientos).
- Importación masiva (Excel/CSV): subir → validar en seco → reporte de errores por fila → confirmar → aplicar en lote con rollback si falla. Reversible por lote.

### F4. Buscar un repuesto (flujo estrella)
1. Un cuadro de búsqueda; el sistema detecta si es código (normaliza) o texto/vehículo.
2. Lista de resultados: nombre, marca, precio, stock por sucursal, **ubicación exacta**, badge de compatibilidad.
3. Si stock = 0 en mi sucursal: muestra stock en otras sucursales + botón "Solicitar transferencia".
4. Si stock = 0 en todas: muestra **equivalentes con stock** (IDENTICO primero, ALTERNATIVO después) y dónde están.
5. Acciones desde el resultado: agregar a venta, solicitar transferencia, ver detalle.
- Empleado sin `producto.ver_costo` nunca recibe costo en la respuesta (el campo no viaja).

### F5. Ingreso de mercadería (compra)
Estados: BORRADOR → CONFIRMADA → (ANULADA con permiso).
1. Crear compra: proveedor, moneda (BOB/USD), tipo de cambio del día, ítems con cantidad y costo.
2. Agregar costos adicionales (flete, aduana, otros) y elegir prorrateo: por valor / por unidad / por peso [SUPUESTO: por valor por defecto].
3. Vista previa del costo real por ítem antes de confirmar.
4. Confirmar → genera movimientos de entrada en inventario **central** con ubicación obligatoria por ítem → recalcula costo promedio ponderado → guarda historial de costo.
5. Anular compra: solo si el stock ingresado sigue íntegro; genera movimiento inverso.
- Una compra confirmada es inmutable; se corrige con anulación + nueva compra.

### F6. Transferencia entre sucursales
Estados: SOLICITADA → APROBADA (opcional) → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL | CANCELADA.
1. Sucursal destino solicita (o central envía de oficio).
2. Origen prepara y marca ENVIADA → descuenta del origen y pasa a "en tránsito" (no es stock vendible en ningún lado).
3. Destino confirma recepción por ítem con cantidad real y ubicación destino (obligatoria) → ingresa stock.
4. Diferencia (faltante/sobrante) → genera incidencia, queda auditada; el admin resuelve (ajuste o reclamo).
- Cancelar después de ENVIADA no existe: se recibe y se devuelve con otra transferencia.

### F7. Venta rápida
Estados de venta: BORRADOR → COMPLETADA → ANULADA | (con devoluciones parciales).
1. Buscar → agregar ítems (cantidad, precio sugerido editable según permiso).
2. Cliente: opcional (CRM) — vender sin cliente debe ser posible [SUPUESTO].
3. Alerta de margen en vivo por ítem y total (solo visible para quien tiene permiso de ver margen; los demás ven solo semáforo "OK / requiere autorización").
4. Si margen < mínimo: bloqueo suave → pide autorización (rol con `venta.bajo_margen` o PIN de admin) → queda registrado quién, cuándo, motivo.
5. Cobro: método (efectivo, QR, transferencia, tarjeta) [SUPUESTO: lista a confirmar]; opción crédito solo si el dueño lo confirma.
6. Confirmar: descuenta stock de **mi sucursal** con control de concurrencia; congela `costo_real_snapshot`; asigna número interno.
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
- El conteo inicial por sucursal es prerrequisito del arranque (PLAN.md, riesgos).

### F10. Clientes (CRM, v1.1 — definición pendiente)
Cliente → vehículos del cliente → historial de compras → interacciones. Alcance real depende de la pregunta abierta "¿qué significa CRM?".

### F11. Reportes y auditoría
- Auditoría: filtrar por usuario/entidad/fecha; ver antes/después; exportar. Solo `auditoria.ver`.
- Reportes (v1.1): ventas, margen, rotación, stock mínimo, diferencias de transferencia.

### F12. Administración de seguridad
Alta/baja de usuarios (baja = desactivar, nunca borrar), reseteo de contraseña, ver/cerrar sesiones activas, cambios de permisos auditados con aprobación de otro admin cuando existan ≥2 admins [SUPUESTO].

## 3. Huecos detectados en los documentos actuales

1. **Cierre de caja / arqueo**: no existe en ningún flujo; casi seguro hará falta si hay efectivo [probable]. Pregunta abierta ya registrada; sin respuesta no se construye.
2. **Cotizaciones y reservas de producto**: no hay flujo; típico en repuestos [probable].
3. **Precios mayorista/minorista**: afectan F4 y F7; sin definir.
4. **Proveedores** como entidad: referenciados en códigos y compras, pero sin módulo de gestión.
5. **Pedidos de reposición / stock mínimo**: solo en reportes v1.1, sin flujo de compra sugerida.
6. **Pérdida/rotura/garantía de proveedor**: sin flujo.
7. **Notificaciones** (transferencia pendiente, stock bajo): v2 en PLAN, pero F6 las necesita para funcionar bien en la práctica [probable].
8. **Offline**: PLAN.md lo manda a v2. Si cae internet en mostrador, la venta se detiene. Decisión crítica de semana 0.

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

## 6. Web hoy, app móvil después

- Ruta recomendada: **PWA** (instalable, responsive, mobile-first) → si hace falta tienda de apps, envolver con **Capacitor** reutilizando el mismo frontend [probable].
- Evitar desde el día 1 lo que rompe la migración: dependencias del DOM sin abstracción para cámara/escáner, almacenamiento solo en localStorage, layouts solo-escritorio.
- Escáner de código de barras por cámara (celular) y por lector USB (mostrador) como dos entradas al mismo componente de búsqueda.
- React Native/Flutter solo si el dueño exige rendimiento nativo; implica reescribir el frontend [seguro].
- Offline real (cola de ventas locales + sincronización con resolución de conflictos de stock) es complejo y de alto riesgo; no mezclar con el MVP sin decisión explícita [probable].

## 7. Realidad Bolivia (contexto)

Santa Cruz de la Sierra, varias sucursales, moneda BOB con USD de referencia, factura física, pagos frecuentes por QR/transferencia [SUPUESTO], conectividad variable, dispositivos mixtos (PC + celular). Todo lo marcado [SUPUESTO] debe pasar por la semana 0.

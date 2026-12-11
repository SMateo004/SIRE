# CLAUDE.md — Sistema para tienda de repuestos de autos

> Lee este archivo completo al iniciar cada sesión. Es la fuente de verdad del contexto. Si algo aquí contradice una instrucción puntual del usuario, pregunta antes de actuar.
>
> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md` > `PLAN_DE_TRABAJO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.

## 1. Qué es este proyecto

Software de gestión para una tienda de repuestos de autos en Bolivia (Santa Cruz de la Sierra), con varias sucursales. Objetivo: ser la mejor herramienta del rubro para **encontrar el repuesto correcto rápido, saber dónde está físicamente, vender con control de margen y mantener inventario confiable**.

Plazo objetivo del MVP: **~1 mes** (según notas del dueño). Todo lo que no esté en el MVP va a backlog, pero la arquitectura no debe impedirlo.

Documentos complementarios: `PLAN.md` (fases), `ESTADO.md` (estado actual), `FLUJOS.md` (flujos end-to-end, estados, seguridad y UX/UI), `PLAN_DE_TRABAJO.md` (hitos y decisiones del dueño D-01…D-09) y `docs/` (auditoría, inventario de implementación, alcance, arranque, equivalencias de nombres y ADR). La precedencia entre ellos está al inicio de este archivo.

**Estado actual (2026-12-08):** MVP funcional en la rama `mvp/completo` (catálogo y buscador, inventario multisucursal con transferencias, compras y costo real, ventas, caja, importador, usuarios, roles y 2FA, auditoría), sin piloto con datos reales y sin desplegar; Docker y Render no se probaron. **No construido:** estaciones con PIN por vendedor (D-06) y CRM. Detalle en `ESTADO.md` y `docs/cierre-plan.md` (criterios de `PLAN.md` contrastados con los informes).

Operación y usuarios: `docs/manuales/` (`manual-admin.md`, `manual-vendedor.md`), `docs/runbooks/runbook-operacion.md`, `docs/despliegue.md`, `docs/glosario.md` y `docs/cuestionario-dueno.md` (preguntas pendientes para el dueño).

## 2. Notas originales del dueño (transcripción de libreta, lectura con incertidumbre)

Página izquierda (estructura):
- 2 perfiles: **ADMIN** y **Empleado** (el admin controla qué puede hacer el empleado).
- **Multisucursales** → **CRM**.
- **Facturación física** (no se factura desde el sistema).
- Plazo: **1 mes**.

Página derecha ("Sistema de Repuestos de Autos"):
1. **Buscador multicódigo**: código interno, código OEM/original, código del proveedor, compatibilidad del vehículo (marca/modelo/año).
2. **Ubicación física exacta**. Política: cada producto debe tener un campo de ubicación obligatorio; el sistema debe mostrar la ubicación exacta.
3. **Equivalencias / intercambiabilidad**: caso frecuente: el cliente pide un repuesto y no lo tienes; el sistema debe poder indicar qué alternativas equivalentes sí hay en stock.
4. **Costos**: sumar costos asociados al ingreso de mercadería (flete, aduana, etc.) y **calcular el costo real** por producto.
5. **Venta rápida con alerta de margen**.

> ⚠️ La letra es difícil de leer. Los puntos 4 y 5 y la parte de compatibilidad son los menos seguros. **Confirmar con el dueño antes de construir.**
>
> Actualización 2026-10-25 (D-08 [DUEÑO]): el dueño confirmó la lectura de los puntos 4 (costo real) y 5 (venta rápida con alerta de margen). La compatibilidad de vehículos sigue sin confirmar.

## 3. Reglas de negocio (invariantes: nunca romperlas)

- **No hay facturación electrónica.** La factura es física/manual. El sistema registra la venta y puede imprimir/mostrar un comprobante interno, pero **no emite factura fiscal** ni se integra con el SIN en el MVP. Guardar un campo opcional `numero_factura_fisica` por venta para conciliación.
- **Inventario principal (central) → inventarios de sucursal.** El stock se mueve solo mediante **transferencias registradas**. Nunca editar saldos directamente.
- **Stock = suma de movimientos (kardex)**, no un número editable. Cada entrada, salida, transferencia, ajuste y venta es un movimiento inmutable con usuario, fecha y motivo.
- **Ubicación física obligatoria** por producto y por sucursal (ej. estante/pasillo/nivel). No se puede dar de alta stock sin ubicación.
  - Cada producto tiene **una sola ubicación por sucursal** [DUEÑO, D-07]. Muchos productos pueden compartir una zona.
  - Cambiar de zona es un movimiento `REUBICACION` con motivo y permiso `stock.reubicar`, auditado; nunca una edición de campo.
- **Stock inicial con costo:** el conteo inicial y el importador exigen **costo unitario** por ítem. No se carga stock sin costo, porque el costo promedio y la alerta de margen dependen de él.
- **Costo real** = costo de compra + costos de ingreso prorrateados (flete, aduana, otros). Se usa para calcular margen. Método de valoración: **costo promedio ponderado** (confirmar con el dueño).
- **Alerta de margen:** al vender, si el precio deja un margen menor al mínimo configurado (por producto/categoría/global), mostrar alerta; vender por debajo requiere permiso (rol o PIN de admin) y queda registrado.
  - **Margen mínimo aplicable:** se resuelve por especificidad, **producto > categoría > global** (niveles [DUEÑO, D-05]; orden [SUPUESTO]).
  - **Cargas tributarias:** IVA + IT, 16 % en total [DUEÑO, D-04]. Se guardan como configuración versionada y auditada, nunca como constante en el código. Cada línea de venta congela su costo real, las cargas aplicadas y el margen resultante.
  - **Margen = (precio × (1 − cargas) − costo real) / precio** [SUPUESTO: lectura A de D-04, la confirma el contador]. La lectura B (cargas sumadas al costo) da otro precio: con costo real de 100 Bs y margen del 20 %, A da 156,25 Bs y B da 145,00 Bs. La fórmula vive en un solo servicio de precios; el frontend no la recalcula.
- **Precio aprobado para vender:** el dueño fija precio y margen **después** de conocer el costo de importación [DUEÑO, D-05] (flujo F13). Un producto con costo pero sin precio aprobado está en `PRECIO_PENDIENTE`: aparece en la búsqueda, pero no se puede vender.
- **Anulaciones y devoluciones:** una venta nunca se borra. Se anula o se devuelve con un movimiento inverso en el kardex, motivo obligatorio y permiso específico (`venta.anular`, `venta.devolver`). La devolución repone stock en la sucursal y ubicación indicadas.
- **Admin configura, empleado opera.** El admin puede crear/quitar características (atributos) de productos y permisos de rol sin tocar código.
- **Auditoría total:** quién hizo qué y cuándo (ventas, ajustes, cambios de precio, cambios de permisos).
- Moneda principal: **Bolivianos (BOB)**. Soportar USD como referencia (tipo de cambio configurable) por si los costos de importación vienen en dólares.

## 4. Roles y permisos

- **Admin** (dueño/gerente): todo; configuración; ver costos y márgenes; usuarios; sucursales; reportes.
- **Empleado** (vendedor/almacenista): según permisos que el admin asigne. Los roles por defecto son provisionales hasta E-28 (ADR-006 §5):
  - **Vendedor:** `producto.ver`, `stock.ver`, `stock.ver_otras_sucursales` (solo cantidad), `venta.crear`, `cliente.gestionar`.
  - **Almacenista:** `producto.ver`, `stock.ver`, `stock.ver_otras_sucursales` (solo cantidad), `stock.reubicar`, `compra.recepcionar`.
  - Ninguno de los dos opera transferencias: hasta que el admin asigne esos permisos a un rol, las solicita, envía y recibe ADMIN.
  - **No ve costos ni márgenes** por defecto.
- Modelo: **RBAC con permisos granulares** (`producto.ver_costo`, `venta.descuento`, `stock.ajustar`, etc.), roles editables desde la UI. Usuario pertenece a una o más sucursales.
- Compras usan dos permisos separados de `producto.ver_costo`:
  - `compra.recepcionar`: registra cantidades recibidas y ubicación, **sin ver costos**.
  - `compra.registrar_costo`: carga costos de compra y adicionales, y ve la vista previa del costo real de esa compra.

  Ninguno de los dos da acceso a costos o márgenes fuera de la compra.
- Otros permisos con nombre fijo: `precio.editar` (precios y márgenes, con historial), `stock.reubicar` y `estacion.gestionar`.
- **Estaciones compartidas** [DUEÑO, D-06]: varios vendedores pueden usar la misma PC.
  - El admin registra cada estación. La sesión de la estación la abre un usuario con contraseña.
  - Cada venta se confirma con el **PIN del vendedor** y queda a su nombre, nunca al de quien abrió la sesión.
  - El PIN solo vale en estaciones registradas, con límite de intentos y auditoría de cada uso.

- **Varias tiendas** [DUEÑO, 2026-12-10, ADR-039]: el sistema se alquila. Por encima de cada tienda hay un
  **admin de plataforma** («admin supremo») con identidad propia, separada de los usuarios de tienda y con
  2FA obligatorio. Crea, suspende y reactiva tiendas, gestiona sus sucursales y usuarios, ve el estado del
  sistema y puede **entrar como soporte** (sesión corta con permisos de ADMIN, con motivo y auditada a su
  nombre). Una tienda nunca ve ni modifica nada de otra.

## 5. Decisiones de arquitectura

Principio rector: **monolito modular bien estructurado, no microservicios.** Escalar bien significa datos bien modelados, índices, caché y límites claros entre módulos, no distribuir el sistema desde el día 1.

Stack propuesto (confirmar con el dueño antes de fijarlo):
- **Backend:** TypeScript + NestJS (o Fastify) — API REST/JSON con OpenAPI.
- **Base de datos:** PostgreSQL (extensiones `pg_trgm` y `unaccent` para búsqueda tolerante a errores).
- **ORM/migraciones:** Prisma o Drizzle; toda estructura vía migraciones versionadas.
- **Frontend:** React + Vite (o Next.js) con UI optimizada para mostrador: teclado, pocas pulsaciones, rápido. **El MVP es web para navegador de PC**; móvil fuera del MVP (ver `FLUJOS.md` §6).
- **Búsqueda:** empezar con PostgreSQL (full-text + trigram + tabla de códigos normalizados). Pasar a Meilisearch/Typesense **solo si** las métricas lo piden.
- **Caché/colas:** Redis solo cuando haga falta (no en el MVP).
- **Despliegue:** Docker + un VPS o PaaS; backups diarios automáticos de la BD desde el día 1.
- **Multi-tenant** (ADR-039): varias tiendas en una instalación (`organizacion_id` en tablas principales).
  El aislamiento está en la aplicación y se prueba con dos tiendas; RLS y claves foráneas compuestas quedan
  como segunda barrera pendiente. Web en Vercel; API y PostgreSQL en Render.

Extensibilidad sin código (clave para "el admin añade o quita características"):
- Tabla de **atributos definidos por el admin** (nombre, tipo, obligatorio, filtrable, categoría a la que aplica) + valores por producto. **Preferir JSONB + catálogo de atributos validado** frente a EAV puro; documentar la decisión en un ADR.

Módulos (carpetas independientes, comunicándose por servicios, no por tablas ajenas):
`auth`, `usuarios-roles`, `sucursales`, `catalogo` (productos, categorías, marcas, atributos), `vehiculos` (marca/modelo/año/motor), `compatibilidad`, `equivalencias`, `inventario` (kardex, saldos, ubicaciones, transferencias), `compras` (ingresos + costos), `ventas`, `clientes` (CRM), `reportes`, `auditoria`, `configuracion`.

## 6. Modelo de datos núcleo (resumen)

- `organizacion`, `sucursal`, `usuario`, `rol`, `permiso`, `usuario_rol_sucursal`
- `producto` (sku interno, nombre, marca, categoría, unidad, precio_base, margen_minimo, atributos JSONB, estado_precio: PRECIO_PENDIENTE | VENDIBLE)
- `producto_sucursal` (producto_id, sucursal_id, ubicacion_id NOT NULL; único por producto y sucursal): la zona única del producto en cada sucursal
- `regla_tributaria` (nombre, tasa, base: VENTA | COSTO, vigente_desde, vigente_hasta, activa): versionada; un cambio crea una vigencia nueva, nunca sobrescribe
- `politica_margen` (nivel: PRODUCTO | CATEGORIA | GLOBAL, referencia, margen_minimo, prioridad)
- `precio_historial` (producto, precio, margen, aprobado_por, fecha) y `lote_precio` + `lote_precio_item` (F13: precios sugeridos y aprobación por lote)
- `estacion` (sucursal_id, nombre, activa): PC registrada por el admin
- `producto_codigo` (producto_id, tipo: INTERNO | OEM | PROVEEDOR | EAN | OTRO, codigo, codigo_normalizado, proveedor_id?) ← base del buscador multicódigo
- `vehiculo` (marca, modelo, generación, año_desde, año_hasta, motor, combustible)
- `producto_compatibilidad` (producto_id, vehiculo_id, notas)
- `producto_equivalencia` (producto_id, equivalente_id, tipo: IDENTICO | ALTERNATIVO, notas) — **relación simétrica**, evitar duplicados A↔B
- `ubicacion` (sucursal_id, codigo: pasillo/estante/nivel). Cada sucursal tiene además una ubicación virtual **EN_TRÁNSITO**, que crea el sistema y no admite ventas.
- `stock_saldo` (producto_id, sucursal_id, ubicacion_id, cantidad): derivado/cacheado del kardex, igual a la suma de movimientos por (producto, sucursal, ubicación). Con la ubicación única, cada (producto, sucursal) tiene a lo sumo una fila real con cantidad distinta de cero (su zona), más EN_TRÁNSITO (ADR-016).
- `movimiento_inventario` (tipo, producto_id, sucursal_id, **ubicacion_id**, cantidad, costo_unitario, motivo, referencia, usuario_id, fecha): **inmutable**; `ubicacion_id` y `motivo` obligatorios. La mercadería enviada y no recibida queda en EN_TRÁNSITO de la sucursal destino.
- `transferencia` + `transferencia_item` (estados: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo antes de ENVIADA)
- `compra` + `compra_item` + `compra_costo_adicional` (flete, aduana, etc., con regla de prorrateo)
- `venta` + `venta_item` (precio, costo_real_snapshot, cargas_snapshot, margen, numero_factura_fisica, vendedor_id, estacion_id, cliente_id?)
- `devolucion` + `devolucion_item` (venta_id, motivo, usuario_id, autorizado_por) y `venta.estado` (COMPLETADA | ANULADA)
- `cliente`, `cliente_vehiculo`, `cliente_interaccion` (CRM)
- `auditoria` (entidad, id, acción, antes/después, usuario, fecha)

Los nombres de esta sección son **conceptuales** (español). En la base y en el código van en inglés (§8); la correspondencia está en `docs/equivalencias-tablas.md` (ADR-014).

## 7. Buscador (el diferenciador del producto)

Debe responder en **< 300 ms** con catálogo de decenas de miles de ítems. **Excepción conocida (ADR-038):** con 50.000 productos, la búsqueda con faceta de atributo con palabras de 1–2 dígitos y una palabra con errata que coincide con todo el catálogo superan 300 ms de p95 (unos 320–330 y 400 ms); lo demás cumple. Requisitos:
- Un solo cuadro de búsqueda que reconoce: código interno, OEM, código de proveedor, nombre/descripción, y vehículo ("corolla 2010 filtro aceite").
- Normalización de códigos (quitar espacios, guiones, mayúsculas) y búsqueda tolerante a errores tipográficos y tildes.
- Resultado muestra: nombre, marca, precio, **stock por sucursal**, **ubicación física**, y badge de compatibilidad.
- Si el producto no tiene stock: **mostrar equivalentes con stock** (y en qué sucursal) con un clic.
- Filtros por atributos configurables, marca, categoría, vehículo.

## 8. Convenciones para Claude Code

- Idioma: **código y nombres técnicos en inglés; UI, mensajes y documentación en español (Bolivia).** Incluye tablas y columnas de la base. Las claves de permisos se escriben tal como las define este archivo (`producto.ver_costo`, `compra.recepcionar`…).
- Trabaja en **pasos pequeños y verificables**. Antes de cada fase: lee `PLAN.md`, propón el plan de la fase y espera confirmación si hay decisiones abiertas.
- Cada cambio de esquema = migración. Nunca modificar la BD a mano.
- Tests obligatorios para: kardex/saldos, transferencias, costo real, alerta de margen, permisos, búsqueda. Sin tests en estos módulos, la fase no está terminada.
- Dinero: usar `numeric/decimal`, **nunca float**.
- Datos de ejemplo (seed) realistas: ≥ 5.000 productos, 3 sucursales, para probar rendimiento de búsqueda.
- Decisiones relevantes → `docs/adr/NNN-titulo.md` (una página).
- No inventar reglas de negocio. Si falta información, añadirla a "Preguntas abiertas" en `PLAN.md` y preguntar.
- Seguridad: contraseñas con argon2/bcrypt, JWT de vida corta + refresh, validación de entrada en todos los endpoints, rate limiting en login.
- **Ningún test contiene contraseñas, tokens ni llaves literales:** se generan en tiempo de ejecución (`randomBytes`, generadores de llaves) en cada corrida. No se renombra una variable para esquivar gitleaks ni se agregan entradas a `.gitleaksignore` para eso.
- **`pnpm check:secrets`** corre gitleaks (la misma versión que CI) sobre el árbol: archivos versionados y nuevos no ignorados. El hook `pre-push` (`.githooks/pre-push`, que `pnpm install` activa con `core.hooksPath`) lo corre junto con los commits que se van a empujar; si falla, no se empuja.

## 9. Fuera de alcance del MVP (no construir aún)

Facturación fiscal/SIN, e-commerce, app móvil (nativa, PWA o empaquetada con Capacitor), escáner por cámara, modo offline, integración con proveedores/APIs de catálogos OEM, contabilidad, facturación del alquiler a las tiendas, otros tipos de negocio con funciones distintas (solo se guarda `business_type`), RLS, microservicios.

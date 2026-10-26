# PLAN.md — Plan de construcción con Claude Code

> Lee `CLAUDE.md` primero (y `FLUJOS.md` para los flujos). Este plan está pensado para ejecutarse **fase por fase**, con una sesión (o más) de Claude Code por fase. No avances de fase sin cumplir los criterios de aceptación.
>
> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.

## 0. Verdades incómodas (leer antes de empezar)

1. **"Escalabilidad absoluta" no existe.** Lo que sí se puede: un monolito modular con buen modelo de datos, índices, migraciones y límites claros entre módulos. [seguro]
2. **1 mes para todo lo de la libreta es agresivo.** Alcanzable solo con el alcance del MVP de abajo y con decisiones del dueño tomadas rápido. Con seguridad sofisticada + UI de lujo es muy improbable sin recortar. [probable]
3. **El mayor riesgo no es técnico: son los datos.** Sin catálogo limpio (códigos OEM, equivalencias, compatibilidad, ubicaciones), el "mejor buscador" no sirve. Cargar y curar datos puede costar más que programar. [probable]
4. **Equivalencias y compatibilidad de vehículos no se inventan.** Hay que decidir de dónde salen (carga manual, Excel del proveedor, catálogos de pago). [seguro]
5. **Si los empleados no usan el sistema en el mostrador, el inventario se corrompe** y todo lo demás pierde valor. La UX de venta rápida pesa tanto como la arquitectura. [probable]
6. **Lujo visual vs. velocidad de mostrador:** las animaciones nunca pueden alargar el flujo de venta (ver `FLUJOS.md` §5). [seguro]

## 1. Preguntas abiertas (resolver con el dueño en la semana 0)

- [ ] ¿Cuántas sucursales hay hoy y cuántas habrá en 12 meses? ¿Hay un almacén central físico?
- [ ] ¿Cuántos productos (SKU) existen? ¿Dónde están hoy (Excel, cuaderno, otro sistema)?
- [ ] ¿Tienen códigos OEM y de proveedor registrados? ¿Y compatibilidades/equivalencias?
- [ ] Método de costeo: ¿promedio ponderado o último costo?
- [ ] ¿Qué costos de ingreso se prorratean y cómo (por valor, por peso, por unidad)?
- [ ] Margen mínimo: ¿global, por categoría o por producto?
- [ ] ¿Quién puede vender bajo el margen mínimo?
- [ ] Ubicación física: ¿formato real (pasillo-estante-nivel)? ¿Un producto puede estar en varias ubicaciones?
- [ ] Comprobante interno: ¿imprimir nota de venta? ¿Formato?
- [ ] ¿Hay conexión a internet estable en todas las sucursales? (define si hace falta modo offline)
- [ ] ¿Qué significa exactamente "CRM" para el dueño? (¿historial de clientes y vehículos, o seguimiento/marketing?)
- [ ] ¿Dispositivos en mostrador (PC, tablet, celular)? ¿Lector de código de barras?
- [ ] Confirmar lectura de las notas manuscritas (puntos 4 y 5 en particular).
- [ ] Nueva: ¿cómo se manejan anulaciones y devoluciones hoy?
- [ ] Nueva: ¿se vende a crédito, se hacen cotizaciones o cierre de caja diario?
- [ ] Nueva: ¿existen precios mayorista y minorista?
- [ ] Nueva: ¿quién programa, quién prueba y cuál es el presupuesto?
- [ ] Nueva: confirmar la definición de margen adoptada como [SUPUESTO]: (precio sin IVA − costo real) / precio sin IVA. ¿Los precios de mostrador incluyen IVA? ¿Qué tasa se aplica?
- [ ] Nueva: ¿quién recepciona las compras (`compra.recepcionar`) y quién registra sus costos (`compra.registrar_costo`)? ¿En qué orden?
- [ ] Nueva: ¿existe el costo unitario de la mercadería actual? Sin él no se puede cargar el conteo inicial.

## 2. Alcance del MVP vs. después

**MVP (4 semanas):** aplicación web para navegador de PC: login + 2 roles con permisos granulares, sucursales, catálogo con atributos configurables, buscador multicódigo, ubicación física, stock central + por sucursal con kardex, transferencias, compras con costo real, venta rápida con alerta de margen, anulaciones y devoluciones de venta, auditoría básica, importación masiva por Excel/CSV (con costo unitario cuando incluye stock). Móvil (PWA, app o Capacitor) fuera del MVP.

**v1.1 (mes 2):** CRM básico (clientes + vehículos + historial), equivalencias avanzadas, reportes (ventas, margen, rotación, stock mínimo), etiquetas/QR de ubicación.

**v2 (mes 3+):** modo offline, versión móvil (PWA o app; requiere ADR), notificaciones, integración con catálogos de pago, garantías avanzadas, evaluación de facturación electrónica, métricas de rendimiento y posible motor de búsqueda dedicado.

## 3. Fases

### Fase 0 — Fundaciones (días 1–3)
Entregables:
- Repo monorepo (`/apps/api`, `/apps/web`, `/docs`), Docker Compose con PostgreSQL, linter, formateo, CI mínimo.
- `CLAUDE.md` en la raíz; carpeta `docs/adr/`.
- Migraciones iniciales, seed de datos de prueba (≥ 5.000 productos, 3 sucursales).
- Auth (login, refresh), usuarios, roles, permisos granulares, middleware de autorización.

Criterios de aceptación:
- `docker compose up` levanta todo desde cero.
- Test: empleado sin `producto.ver_costo` no recibe costos en ninguna respuesta.
- ADR-001 (monolito modular), ADR-002 (atributos JSONB), ADR-003 (stock por kardex).

Prompt de arranque:
> Lee CLAUDE.md y PLAN.md. Ejecuta la Fase 0. Antes de escribir código, propón la estructura de carpetas y el esquema de migraciones iniciales, y espera mi confirmación.

### Fase 1 — Catálogo y buscador (días 4–10)
Entregables:
- Productos, categorías, marcas, `producto_codigo` (interno/OEM/proveedor), atributos configurables por el admin.
- Vehículos y compatibilidad; equivalencias simétricas.
- Buscador unificado (pg_trgm + unaccent + códigos normalizados) con filtros.
- Importador Excel/CSV con validación y reporte de errores. Las filas con stock exigen costo unitario y ubicación.
- UI de búsqueda en mostrador.

Criterios de aceptación:
- p95 < 300 ms con 50.000 productos de prueba.
- Buscar "0 986-AF 0143" y "0986AF0143" devuelve el mismo producto.
- Un producto sin stock muestra equivalentes con stock.
- Admin crea un atributo nuevo desde la UI y aparece en formulario y filtros sin deploy.

### Fase 2 — Inventario multisucursal (días 11–17)
Entregables:
- Ubicaciones físicas por sucursal (obligatorias).
- Kardex inmutable con ubicación en cada movimiento; saldos derivados por (producto, sucursal, ubicación); ajustes con motivo y permiso.
- Carga del conteo inicial con cantidad, ubicación y costo unitario por ítem.
- Inventario central → sucursales vía transferencias: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo antes de ENVIADA.
- Vista de stock por sucursal con ubicación exacta.

Criterios de aceptación:
- Tests de concurrencia: dos ventas simultáneas del último ítem → una falla limpiamente.
- Saldo = suma de movimientos (test de invariante).
- Transferencia incompleta (RECIBIDA_PARCIAL) manejada y auditada; cancelar una transferencia ENVIADA es rechazado.
- No se puede cargar stock inicial sin costo unitario.

### Fase 3 — Compras y costo real (días 18–21)
Entregables:
- Ingreso de mercadería con costos adicionales y prorrateo configurable; recepción (`compra.recepcionar`) y registro de costos (`compra.registrar_costo`) con permisos separados.
- Cálculo de costo promedio ponderado.
- Historial de costos por producto.

Criterios de aceptación:
- Test con casos numéricos conocidos (flete + aduana prorrateados) coinciden al centavo.
- Costos visibles solo con permiso: quien solo tiene `compra.recepcionar` no recibe costos en ninguna respuesta.

### Fase 4 — Venta rápida y margen (días 22–26)
Entregables:
- Pantalla de venta por teclado: buscar → agregar → cobrar.
- Alerta de margen con margen = (precio sin IVA − costo real) / precio sin IVA [SUPUESTO]; venta bajo margen con autorización de admin (rol o PIN) registrada.
- Campo `numero_factura_fisica`; comprobante interno imprimible.
- Descuento de stock automático desde la sucursal del vendedor.
- Anulación y devolución de ventas con movimiento inverso en el kardex, motivo y permiso.

Criterios de aceptación:
- Una venta típica de 3 ítems se completa en < 30 s por teclado.
- Venta bajo margen sin permiso es rechazada; con permiso queda en auditoría.
- Costo real se congela en la venta (snapshot).
- Una devolución repone el stock exacto en la sucursal y ubicación indicadas, y una venta anulada no se puede anular dos veces.

### Fase 5 — Pulido y puesta en marcha (días 27–30)
Entregables:
- Auditoría visible para admin, respaldos automáticos + prueba de restauración.
- Capacitación corta a vendedores, manual de 2 páginas.
- Piloto en **una** sucursal antes de las demás.
- Monitoreo básico (logs, errores, uptime).

Criterios de aceptación:
- Restauración de backup probada.
- Una semana de piloto sin discrepancias de stock no explicadas.

## 4. Backlog posterior (v1.1+)

CRM (clientes, vehículos, historial, recordatorios de servicio), reportes (margen, rotación, ABC, stock mínimo/reposición), devoluciones y garantías, QR/etiquetas, versión móvil y offline, motor de búsqueda dedicado, facturación electrónica si la ley o el negocio lo exigen, multi-tenant real.

## 5. Cómo trabajar con Claude Code (reglas de sesión)

- Una fase = una rama; PRs pequeños; revisar el diff antes de aceptar.
- Pedir siempre primero el **plan** de la fase y los **tests** antes del código.
- Después de cada fase, pedir: "Revisa lo construido contra los criterios de aceptación de PLAN.md y lista lo que falta".
- Cuando se tome una decisión nueva, actualizar `CLAUDE.md` o crear un ADR en el mismo PR.
- Mantener `CLAUDE.md` bajo ~300 líneas; mover detalles a `docs/`.

## 6. Riesgos y mitigaciones

| Riesgo | Probabilidad | Mitigación |
|---|---|---|
| Catálogo sucio o incompleto | Alta | Importador con validación; empezar con los productos de mayor rotación |
| Alcance crece sin control | Alta | Todo lo nuevo va a backlog salvo decisión explícita del dueño |
| Vendedores no registran movimientos | Media | UX rápida; auditoría; piloto con acompañamiento |
| Inventario inicial inexacto | Alta | Conteo físico inicial por sucursal antes del arranque |
| Internet inestable | Media | Decidir en semana 0; offline en v2 si hace falta |
| Dependencia de una persona | Media | ADRs, README, `CLAUDE.md` y backups documentados |
| Seguridad + UI de lujo no caben en 30 días | Alta [probable] | Estimar en `docs/alcance-realista.md` y recortar sin tocar las reglas inviolables |

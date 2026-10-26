# PLAN_DE_TRABAJO.md — Plan único de trabajo del MVP web

> Precedencia de documentos: CLAUDE.md > PLAN.md > FLUJOS.md > ESTADO.md > este archivo. Este plan **propone** cambios a los anteriores (ver HITO 1); hasta que se apliquen y se aprueben, ante contradicción gana el documento de la izquierda.
> Marcas: [seguro] [probable] [especulando]. [SUPUESTO] = mío, falta confirmar. [DUEÑO] = decisión ya dada por el dueño el 2026-10-25.

## 0. Cómo leer este plan

- Cubre **todo el MVP web** en un solo plan, pero se ejecuta por **hitos con puerta de salida**. No se empieza un hito sin cerrar el anterior (salvo los marcados "en paralelo").
- No hay fechas de calendario: no se conoce quién programa ni cuántas horas por semana. Hay esfuerzo en días-persona y escenarios (sección 7).
- Estado real hoy: Fase 0A a medias (0A.0–0A.3 con commit; 0A.4 sin commit y con 3 verificaciones pendientes; 0A.5 y 0B sin iniciar).

## 1. Decisiones confirmadas por el dueño

| ID | Decisión | Efecto |
|---|---|---|
| D-01 [DUEÑO] | Los datos de productos aún no existen; llegarán por importaciones | El importador pasa a ser el camino principal de carga; no hay migración de datos antiguos |
| D-02 [DUEÑO] | Con internet está bien | Offline fuera del MVP y sin reservar espacio en el diseño más allá de no impedirlo |
| D-03 [DUEÑO] | Hay almacén central y sucursales | Se confirma el modelo central → sucursales con transferencias |
| D-04 [DUEÑO] | Se implementa IVA + IT (16 % en total) | Nueva configuración de cargas tributarias (sección 3.1) |
| D-05 [DUEÑO] | El dueño fija precio y margen **después** de conocer el costo de importación; margen global, por tipo de producto o más personalizado | Nuevo flujo de precios (F13) y política de margen jerárquica |
| D-06 [DUEÑO] | Varios vendedores pueden compartir una PC; el dueño edita todo eso | Estaciones de trabajo + PIN + cambio rápido de usuario (sección 3.3) |
| D-07 [DUEÑO] | Cada producto tiene **una sola zona** de estante por sucursal, salvo que se cambie | Ubicación única por producto y sucursal (sección 3.2) |
| D-08 [DUEÑO] | Se mantiene la lectura de costo real y venta con alerta de margen | Se cierra esa incertidumbre de la libreta |
| D-09 [DUEÑO] | "Haz el trabajo bien, no importa quién" | El calendario se fija con escenarios hasta saber el equipo |

## 2. Lo que no estoy seguro de haber entendido (confirmar antes del HITO 5)

**D-04 es ambigua y mueve el precio.** Dijiste "el 16 % adicional al costo". En Bolivia el IVA (13 %) y el IT (3 %) son impuestos sobre la **venta**, no se suman al costo de compra [probable; verificar con el contador]. Ejemplo con costo real 100 Bs y margen deseado 20 % sobre el precio:

- Lectura A (16 % sobre el precio de venta): precio = 100 / (0,84 − 0,20) = **156,25 Bs**.
- Lectura B (16 % sumado al costo): costo cargado 116, precio = 116 / 0,80 = **145,00 Bs**.

Diferencia: 11,25 Bs por cada 100 de costo. Si se elige mal, todas las alertas de margen son falsas. No construyo la fórmula hasta que el contador responda. Por eso el sistema guarda las cargas como **configuración versionada** y no como constante en el código.

Preguntas nuevas que bloquean (no las 38 de la auditoría, solo estas):

1. Contador: ¿el 16 % se calcula sobre el precio de venta o se suma al costo? ¿Todas las ventas llevan factura? ¿El IVA de compras con factura es crédito fiscal? [bloquea HITO 5]
2. ¿Qué costos de importación hay (flete, aduana, arancel, otros) y cómo se reparten (valor, peso, unidad)? [bloquea HITO 4]
3. ¿El precio es único para todas las sucursales? ¿Existe precio mayorista y minorista? [bloquea HITO 5]
4. ¿Se vende a crédito, hay cotizaciones o cierre de caja diario? Si hay efectivo, el cierre de caja es casi seguro [probable]. [bloquea HITO 6]
5. Venta sin factura: ¿se aplican igual IVA e IT en el cálculo de margen? [bloquea HITO 5]

## 3. Cambios al diseño por las decisiones del dueño

### 3.1 Cargas tributarias configurables (D-04)
- Tabla `tax_rule` (nombre, tasa, base: VENTA | COSTO, vigente_desde, vigente_hasta, activa). El admin la edita; cada cambio se audita y es versionado, nunca sobrescribe.
- Cada línea de venta guarda un **snapshot**: costo real, cargas aplicadas y margen resultante. Un cambio de tasa no altera ventas pasadas.
- Margen, con la lectura A como hipótesis de trabajo [SUPUESTO]: `margen = (precio × (1 − cargas) − costo_real) / precio`. Un solo lugar del código calcula esto (servicio de pricing); nadie lo recalcula en el frontend.

### 3.2 Ubicación única por producto y sucursal (D-07)
- `product_branch` (producto, sucursal, `ubicacion_id` NOT NULL, único por par). Muchos productos pueden compartir una zona; un producto tiene una sola por sucursal.
- Cambiar de zona = movimiento `REUBICACION` con motivo y permiso `stock.reubicar`, auditado. No es edición de campo.
- Consecuencia a reconciliar: la otra sesión puso `ubicacion_id` en `movimiento_inventario` y una ubicación virtual `EN_TRÁNSITO`. Se mantiene en el movimiento por trazabilidad, pero el saldo operativo queda por (producto, sucursal) más la fila `EN_TRÁNSITO`. Requiere ADR de revisión antes de crear las tablas de stock.
- Riesgo: un producto con mucho stock no cabe en una sola zona. Se acepta en el MVP; "zona de desborde" va a backlog [probable].

### 3.3 Estaciones compartidas y PIN (D-06)
- `workstation` (sucursal, nombre, registrada por admin). La sesión de la estación la abre un usuario con contraseña; cada **acción de venta** se confirma con el PIN del vendedor (6 dígitos, argon2id, bloqueo tras 5 intentos, bloqueo por inactividad configurable).
- La venta queda atribuida al usuario del PIN, nunca al dueño de la sesión de la estación.
- El admin configura estaciones, PIN, tiempos de bloqueo y quién puede usar cada estación.
- Tensión con "seguridad sofisticada" [seguro]: un PIN es más débil que una contraseña. Mitigación: PIN válido solo en estaciones registradas, con límite de intentos, auditoría de cada uso y bloqueo remoto por el admin. Passkeys quedan para v2.

### 3.4 Política de margen y precio (D-05)
- Resolución por especificidad: **producto > categoría > global**. Motor genérico ordenado por prioridad para poder añadir "marca" después sin reescribir.
- Producto con costo pero sin precio aprobado = estado `PRECIO_PENDIENTE`: se ve en búsqueda, **no se puede vender**.
- Cambios de precio y de margen: permiso `precio.editar`, historial y auditoría.

### 3.5 Nuevo flujo F13 — Fijar precio tras la importación
1. Compra confirmada (F5) → costo real calculado y productos en `PRECIO_PENDIENTE`.
2. El sistema muestra al dueño una **lista de precios sugeridos** por producto: costo real, cargas, margen resuelto por la política, precio sugerido.
3. El dueño ajusta masivamente (por categoría) o uno a uno y **aprueba** el lote.
4. Aprobado → producto `VENDIBLE`; queda historial de precio. Re-importar a otro costo no cambia el precio aprobado; avisa si el margen cae bajo el mínimo.
5. Un costo nuevo que desvíe el promedio ponderado más de un umbral configurable genera alerta para revisar precios [SUPUESTO].

## 4. Hitos (orden y dependencias)

Esfuerzo en días-persona: rangos del `docs/alcance-realista.md` de la otra sesión [probable] más mi ajuste por las decisiones nuevas [especulando]. Los números por hito son orientativos; el total sale de sumar los rangos de ese documento.

### HITO 0 — Cerrar la Fase 0A (puerta: todo verificado y en remoto)
- Verificar a mano: API sin `DATABASE_URL` no arranca (con build limpio), `docker compose up --build` desde cero con `/health/ready` por el proxy, `pnpm dev`.
- Revisar y aprobar o revertir las 2 vulnerabilidades aceptadas en `osv-scanner.toml`; sacar `extraImports` y `@sisrep/db/testing` del build de producción.
- Commitear 0A.4 por temas; crear remoto en GitHub; el CI corre de verdad.
- Puerta: CI verde **en GitHub**, no solo en Windows.

### HITO 1 — Documentos alineados con este plan (sin código)
- Aplicar D-01…D-09 a CLAUDE/PLAN/FLUJOS/ESTADO; añadir F13; reconciliar nombres de tablas (inglés en código vs. español en §6: elegir uno o añadir tabla de equivalencias).
- ADR nuevos (no editar los aceptados): cargas tributarias, ubicación única + EN_TRÁNSITO, política de margen/precio, estaciones y PIN, nombres de tablas.
- Puerta: diff revisado por ti; commit solo con documentos.

### HITO 2 — Fase 0B: seguridad de base (en paralelo con HITO 3)
- Login con argon2id, access corto + refresh rotativo con detección de reutilización, rate limiting y bloqueo progresivo.
- RBAC denegar-por-defecto con permisos granulares y roles editables; permisos nuevos: `compra.recepcionar`, `compra.registrar_costo`, `precio.editar`, `stock.reubicar`, `estacion.gestionar`.
- 2FA TOTP para admin; estaciones y PIN (3.3); auditoría inmutable; cabeceras seguras; validación de entrada por esquema; backups cifrados con restauración probada.
- Puerta: empleado sin `producto.ver_costo` no recibe costos en ninguna respuesta (test); PIN bloquea tras 5 fallos (test); restauración de backup probada.

### HITO 3 — Sistema de diseño y cascarón de la web (en paralelo con HITO 2)
- Tokens, modo claro/oscuro, componentes base, layout de mostrador, paleta de comandos, estados vacío/carga/error.
- Animaciones con presupuesto: ≤ 200 ms en mostrador, `prefers-reduced-motion`, modo "mostrador rápido" sin animaciones.
- Puerta: ninguna animación aparece en el flujo de venta medido (venta de 3 ítems < 30 s).

### HITO 4 — Catálogo, importador y buscador
- Productos, categorías, marcas, atributos configurables (JSONB), códigos (interno/OEM/proveedor/EAN), vehículos, compatibilidad, equivalencias simétricas.
- Importador Excel/CSV (productos, y luego stock **con costo obligatorio**): validar en seco → reporte por fila → confirmar → aplicar en lote reversible.
- Buscador unificado (`pg_trgm` + `unaccent` + códigos normalizados) con equivalentes con stock.
- Puerta: p95 < 300 ms con 50.000 productos; "0 986-AF 0143" = "0986AF0143"; atributo nuevo sin deploy.
- Bloquea: respuesta 2 de la sección 2 para la parte de costos de importación.

### HITO 5 — Inventario, compras y costo real
- Ubicaciones, `product_branch` con zona única, kardex inmutable con `ubicacion_id`, saldos derivados, EN_TRÁNSITO, `REUBICACION`.
- Transferencias: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo desde SOLICITADA.
- Ajustes y conteo físico con motivo y permiso.
- Compras: recepción (`compra.recepcionar`, sin costos) y registro de costos (`compra.registrar_costo`), prorrateo, costo promedio ponderado, historial.
- Puerta: dos ventas del último ítem → una falla limpio; saldo = suma de movimientos; flete + aduana prorrateados coinciden al centavo; recepción parcial auditada.

### HITO 6 — Precios, margen y venta rápida
- `tax_rule`, motor de margen jerárquico, F13 (lista sugerida, aprobación por lote), estado `PRECIO_PENDIENTE`/`VENDIBLE`.
- Venta por teclado con PIN, alerta de margen en vivo, autorización bajo margen (rol o PIN de admin), snapshot de costo/cargas/margen, comprobante interno, `numero_factura_fisica`.
- Anulación y devolución con movimiento inverso, motivo y permiso.
- Puerta: venta de 3 ítems < 30 s por teclado; bajo margen sin permiso se rechaza; anular dos veces es imposible; devolución repone el stock en la ubicación indicada; la fórmula de margen coincide con casos numéricos validados por el contador.
- Bloquea: respuestas 1, 3, 4 y 5 de la sección 2.

### HITO 7 — Puesta en marcha
- Auditoría visible para admin, monitoreo y logs, conteo físico inicial por sucursal, capacitación y manual de 2 páginas.
- Piloto en **una** sucursal una semana; las demás después.
- Puerta: restauración de backup probada y una semana de piloto sin discrepancias de stock no explicadas.

## 5. Fuera del MVP

Móvil/PWA/Capacitor, escáner por cámara, offline, facturación fiscal/SIN, e-commerce, CRM completo (v1.1), reportes avanzados (v1.1), RLS en PostgreSQL (v1.1), zona de desborde, passkeys, pentest externo antes de producción (recomendado, fuera del plazo).

## 6. Riesgos principales

| Riesgo | Prob. | Mitigación |
|---|---|---|
| Fórmula de margen mal definida (D-04) | Alta | Contador valida casos numéricos antes del HITO 6; cargas configurables y versionadas |
| Datos aún inexistentes (D-01) | Alta | Importador sólido y plantilla de Excel entregada al dueño en el HITO 4, no después |
| PIN compartido debilita seguridad | Media | Estaciones registradas, límites, auditoría, bloqueo remoto |
| Una sola zona por producto no refleja la realidad | Media | Reubicación auditada; zona de desborde en backlog |
| Alcance + lujo visual + seguridad en poco tiempo | Alta | Puertas por hito; recortar acabado visual antes que reglas inviolables |
| Fase 0A "pasó" sin verificar | Alta | HITO 0 con CI real en GitHub antes de seguir |

## 7. Calendario por escenarios (hasta conocer el equipo)

Base de la otra sesión: ≈ 89–149 días-persona con el recorte [probable]. Mi ajuste por F13, impuestos y estaciones: ≈ +6 a +12 [especulando]. Total ≈ 95–160 días-persona.

| Equipo | Piloto vendiendo en una sucursal |
|---|---|
| 1 persona a tiempo completo (~22 días hábiles/mes) | ≈ 4,5 a 7,5 meses [especulando] |
| 2 personas a tiempo completo | ≈ 2,5 a 4,5 meses [especulando] |
| Tiempo parcial | Escala proporcional; sin horas semanales no hay fecha |

Calibrar con la velocidad real del HITO 0 y del HITO 2.

## 8. Prompt para Claude Code (HITOS 0 y 1, sin código nuevo)

> Lee CLAUDE.md, PLAN.md, FLUJOS.md, ESTADO.md, docs/auditoria-flujos.md y PLAN_DE_TRABAJO.md. Precedencia: CLAUDE > PLAN > FLUJOS > ESTADO > PLAN_DE_TRABAJO. No avances a 0A.5 ni a 0B.
> Paso 1 (HITO 0): verifica 0A.4 (API sin DATABASE_URL con build limpio, docker compose up --build desde cero con /health/ready por el proxy, pnpm dev); lista las 2 vulnerabilidades aceptadas en osv-scanner.toml con paquete, severidad, ruta de explotación y vencimiento, y márcalas pendientes de mi aprobación; propón cómo sacar extraImports y @sisrep/db/testing del build de producción; propón cómo dividir 0A.4 en commits por tema. Reporta cada resultado antes del siguiente y no des por probado lo que la terminal no pudo ejecutar.
> Paso 2 (HITO 1): propón el diff de documentos que incorpora D-01…D-09, el flujo F13, las cargas tributarias configurables como hipótesis [SUPUESTO] (lectura A), la ubicación única por producto y sucursal, las estaciones con PIN y la política de margen producto > categoría > global. No edites ADR aceptados: escribe ADR nuevos. Reconcilia nombres de tablas (inglés en código, español en CLAUDE §6) proponiendo una tabla de equivalencias. Muéstrame el diff y espera mi aprobación antes de commitear.

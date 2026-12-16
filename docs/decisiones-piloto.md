# Decisiones del piloto

Valores por defecto para poder avanzar. Cada fila es [SUPUESTO] hasta que el dueño o el contador la confirmen en la última columna. **Respuestas del dueño del 2026-11-14:** marcadas como **[DUEÑO, 2026-11-14]**. Las decisiones del responsable del proyecto que el dueño todavía no confirmó están en su propia sección.

| # | Tema | Valor por defecto [SUPUESTO] | Pendiente de | Confirmación |
|---|---|---|---|---|
| 1 | Tienda piloto | La central, si vende al público | Dueño | **[DUEÑO, 2026-11-14]** La central es una sucursal que vende. Sigue abierto cuántas sucursales abren en el piloto |
| 2 | Identificación del vendedor | **El PIN entra al piloto** (PC compartida): la venta se confirma con el PIN y queda a nombre de quien lo puso | Dueño | |
| 3 | Crédito | Fuera del piloto | Dueño | |
| 4 | Cierre de caja | **Mínimo:** ventas del día por método de pago y moneda, efectivo contado a mano y diferencia visible | Dueño | **[DUEÑO, 2026-11-14]** Cierre de caja diario, dentro del piloto |
| 5 | Cotizaciones | **Mínimas:** imprimibles, sin reservar stock y convertibles en venta | Dueño | **[DUEÑO, 2026-11-14]** Cotizaciones impresas, dentro del piloto |
| 6 | Moneda | **BOB y USD**, con tipo de cambio configurable | Dueño | **[DUEÑO, 2026-11-14]** El cobro principal es en bolivianos; los registros también se llevan en dólares; el tipo de cambio es diario y editable |
| 7 | Costos de importación | Lista de conceptos editable; reparto **por valor** como defecto | Dueño y contador | **[DUEÑO, 2026-11-14]** El reparto de los costos de importación lo configura el admin. Falta un ejemplo real de compra |
| 8 | Valoración del inventario | Costo promedio ponderado | Dueño y contador | **[DUEÑO, 2026-11-15]** Costo promedio ponderado |
| 9 | Margen mínimo | Global con excepciones: producto > categoría > global | Dueño | **[SUPUESTO, 2026-11-15]** Margen mínimo por producto, por categoría y global; manda el más específico: producto > categoría > global. **Corrección (2026-11-16, C-3):** los tres niveles vienen del dueño (D-05, 2026-10-25: "margen global, por tipo de producto o más personalizado"). La precedencia producto > categoría > global no aparece como palabra del dueño en el registro de D-05: es [SUPUESTO] hasta que la confirme |
| 10 | Venta bajo margen | Autorización por **permiso que asigna el admin**, con motivo y auditoría | Dueño | |
| 11 | Cargas tributarias | Versionadas y configurables, con compra con factura y crédito fiscal (ver abajo) | Contador | **[DUEÑO, 2026-11-14]** IVA 13 % e IT 3 %, editables. Falta la validación del contador |
| 12 | Catálogo inicial | — | Dueño | **[DUEÑO, 2026-11-14]** El catálogo empieza vacío y se carga por Excel |
| 13 | SKU | — | Dueño | **[DUEÑO, 2026-11-14]** Si el producto no trae SKU, lo genera el sistema |
| 14 | Códigos del producto | — | Dueño | **[DUEÑO, 2026-11-14]** Hay un código propio y el código OEM del proveedor |
| 15 | Búsqueda sin coincidencia exacta | — | Dueño | **[DUEÑO, 2026-11-14]** Se muestran productos parecidos cuando no hay exactos |
| 16 | Ubicaciones | — | Dueño | **[DUEÑO, 2026-11-14]** Configurables; un producto está en un solo lugar |
| 17 | Infraestructura de la tienda | — | Dueño | **[DUEÑO, 2026-11-14]** Internet estable y PC; lector de código de barras en el futuro |
| 18 | CRM | — | Dueño | **[DUEÑO, 2026-11-14]** El CRM es importante, con código de cliente |
| 19 | Formato del SKU generado | `SIS-0000001` [SUPUESTO de ADR-027 §1] | Dueño | **[DUEÑO, 2026-11-15]** `SIS-0000001` |
| 20 | Coincidencias parciales en la búsqueda | Ocultas con 20 o más exactas [SUPUESTO de ADR-027 §8] | Dueño | **[DUEÑO, 2026-11-15]** Las parciales se muestran **siempre**, debajo de las exactas. Elimina el supuesto de ADR-027 §8. Impacto en "Regla de parciales: impacto" |
| 21 | Compatibilidad de vehículos al importar | — | Dueño | **[DUEÑO, 2026-11-15]** Opcional: un producto se puede importar sin vehículos compatibles |
| 22 | Interruptor de la venta bajo margen | Fuera del piloto mínimo [SUPUESTO del responsable, 2026-11-14] | Dueño | **[DUEÑO, 2026-11-15]** Dentro del piloto mínimo, desactivado por defecto (confirma R-3) |
| 23 | Dedicación del responsable del proyecto | 12 horas por semana | Responsable del proyecto | **Pendiente de confirmar.** Están confirmadas 12 horas por semana. También se dijo "18", sin unidad: no se sabe si son horas por semana ni desde cuándo. El calendario sigue con 12 |
| 24 | Facetas de la búsqueda | Solo con las exactas [SUPUESTO de "Regla de parciales: impacto"] | Dueño | **[DUEÑO, 2026-11-15]** Sí: las facetas cuentan solo las exactas; las parciales no cuentan |
| 25 | Moneda de las compras | — | Dueño | **[DUEÑO, 2026-11-15]** Las compras y el reparto de sus costos se registran en BOB. Cierra P-6 |
| 26 | Estructura de la compatibilidad de vehículos | — | Dueño | **Lectura pendiente de confirmar (2026-11-15):** marca, modelo y año. No incluye generación ni motor |
| 27 | Qué significa "personalizable" | — | Dueño | **Pendiente de confirmar (2026-11-15):** el admin edita valores (tasas, márgenes, conceptos, listas), no estructuras (tablas, campos, flujos) |
| 28 | Moneda de la plantilla de Excel | — | Responsable del proyecto | **[SUPUESTO del responsable, 2026-11-15]** La columna `Moneda` queda fija en BOB. Cierra C-1 y C-2: las compras y su reparto son en BOB (decisión 25) |
| 29 | Códigos internos repetidos en el importador | — | Responsable del proyecto | **[SUPUESTO del responsable, 2026-11-16]** Se comparan normalizados, con la misma regla que `normalize_code` (sin mayúsculas, espacios, guiones, puntos ni barras): `A-1`, `a 1` y `A1` son el mismo código, y el mensaje lo dice. Es más estricto que la hoja `Validación` de la plantilla, que compara el texto tal cual. Riesgo hasta el PR 4: la copia en TypeScript (`normalizeCode`) no se comparó todavía con la función de PostgreSQL. PR #69 |
| 30 | Números escritos como texto en el importador | — | Responsable del proyecto | **[SUPUESTO del responsable, 2026-11-16]** El texto numérico se acepta en xlsx y en CSV, con punto decimal. La coma decimal es ambigua y se rechaza pidiendo punto: `12,5`, `1.234,56` y `1,234.56` dan error, en costo y en cantidad. Riesgo anotado: `1.000` se lee como 1. PR #69 |
| 31 | Moneda escrita en minúsculas | — | Responsable del proyecto | **[SUPUESTO del responsable, 2026-11-16]** Se acepta sin distinguir mayúsculas y se guarda como `BOB`: `bob` es válido. PR #69 |
| 32 | Tope de descompresión del importador | 100 MiB (ADR-037, primera versión) | Responsable del proyecto | **[SUPUESTO del responsable, 2026-11-16]** 128 MiB. El peor caso medido con 50.000 filas (textos largos y las fórmulas de la plantilla copiadas en `Compatibilidad`) descomprime 101,4 MiB, y con 100 MiB se rechazaba. Medición en ADR-037, "Medición del tope de 128 MiB". PR #66 |

**Fusionado sin CI (2026-11-17):** #67, que cambia el formato de la columna J de la plantilla a `0.0000` para que el CSV de Excel conserve 4 decimales, se fusionó el 2026-11-17 sin CI. GitHub no arrancó los trabajos por un problema de facturación de la cuenta ("recent account payments have failed or your spending limit needs to be increased"), ni en el PR ni en `main` después de fusionarlo (corrida 44070848950). Se verificó solo en local, con Excel. Cuando vuelva el CI hay que correrlo sobre `main`.

**Preguntas abiertas de la decisión 6:** ¿se cobra en dólares o solo se muestra el equivalente? ¿Quién fija el tipo de cambio?

**Respuesta parcial (2026-11-14):** el cobro principal es en bolivianos, los registros se llevan también en dólares y el tipo de cambio es diario y editable. Sigue sin respuesta si se acepta un pago en dólares y quién edita el tipo de cambio [SUPUESTO: el admin].

## Decisiones del responsable del proyecto, pendientes de confirmación del dueño (2026-11-14)

| # | Tema | Decisión | Confirmación del dueño |
|---|---|---|---|
| R-1 | 2FA, app móvil y segundo ADMIN | Se mantiene el 2FA del único ADMIN. La app móvil y el segundo ADMIN pasan a la fase 2 | |
| R-2 | CRM en el piloto | CRM mínimo: código de cliente, ficha e historial de ventas. Los recordatorios pasan a la fase 2 | |
| R-3 | Venta bajo el margen mínimo | Se construye completa, con un interruptor del ADMIN que viene **desactivado** por defecto | **[DUEÑO, 2026-11-15]** Confirmada y dentro del piloto mínimo (decisión 22) |
| R-4 | Estructura de ubicaciones | Sucursal → zona → estante → nivel | |
| R-5 | Transferencias | Entran al piloto. Los permisos de transferencia vuelven a los roles Vendedor y Almacenista | |

## Qué es configurable y qué no

**Configurable, y nada más:**

| Qué | Quién |
|---|---|
| Tasas de impuestos, versionadas | Admin, con lo que indique el contador |
| Conceptos de costo y su reparto | Admin |
| Márgenes mínimos | Admin |
| Monedas y tipo de cambio | Admin |
| Roles y permisos | Admin |
| Atributos de producto (`CLAUDE.md` §3 y ADR-027) | Admin |
| Plantillas de impresión | Admin |

**El flujo de las operaciones es fijo.** Compra, recepción, precio aprobado, venta, autorización bajo margen, anulación, devolución, cotización y cierre de caja siguen siempre los mismos pasos: se cambian con desarrollo, no con configuración.

## Modelo de impuestos

Todas las cargas están **pendientes de contador**. No usa las lecturas A ni B de `CLAUDE.md` §3.

**Datos:**
- Cada compra lleva el campo **compra con factura** (sí o no).
- Las cargas se guardan versionadas por vigencia: un cambio crea una vigencia nueva y nunca sobrescribe.
- Tasas de partida [SUPUESTO, pendiente de contador]: IVA 13 % incluido en el precio, IT 3 % sobre el precio. Suman el 16 % de D-04.
- Cada línea de venta congela su costo, sus cargas, su crédito fiscal y su margen.

**Cálculo:**

| Paso | Fórmula |
|---|---|
| Crédito fiscal de la compra | Con factura: importe × tasa de IVA. Sin factura: 0 |
| Costo neto | Importe de compra − crédito fiscal |
| Débito fiscal de la venta | Precio × tasa de IVA |
| IT de la venta | Precio × tasa de IT |
| Margen | (Precio − débito fiscal − IT − costo neto) ÷ precio |

**Caso de prueba** (obligatorio en los tests de la fórmula): venta de 100 Bs con factura, compra por 60 Bs.

| | Compra con factura | Compra sin factura formal |
|---|---|---|
| Débito fiscal | 13,00 | 13,00 |
| IT | 3,00 | 3,00 |
| Crédito fiscal | 7,80 | 0,00 |
| Costo neto | 52,20 | 60,00 |
| Queda para el negocio | 31,80 | 24,00 |
| **Margen** | **31,8 %** | **24,0 %** |

Los resultados esperados son [SUPUESTO] hasta que el contador los valide en la sesión C. **Sin validar:** el régimen tributario, la venta sin factura, si el IT se compensa con otro impuesto, y cómo mezclar compras con y sin factura en el costo promedio (aquí se promedia el costo neto).

## Enmiendas que esto pide (no aplicadas)

| Documento | Qué cambia |
|---|---|
| `CLAUDE.md` §3 y ADR-015 | La fórmula de margen (lectura A) y su ejemplo pasan a este modelo |
| `CLAUDE.md` §6 | La compra suma "compra con factura" y la venta, crédito fiscal en su snapshot |
| `docs/ruta-urgente.md` DP-2 y DP-3 (en la rama `docs/ruta-urgente`) | El PIN vuelve al piloto; cierre de caja y cotizaciones mínimos entran |
| `docs/adr/004` | Se define si se cobra en USD |

## Piloto mínimo (elegido por el dueño, 2026-11-14)

**Elección del dueño [DUEÑO, 2026-11-14]:** piloto mínimo ahora, completo después. Lo que queda fuera del mínimo pasa a la **etapa 2, pedida por el dueño**: no se descarta, va después del piloto.

| Dentro del piloto mínimo | Etapa 2, pedido por el dueño |
|---|---|
| Catálogo, con SKU generado si falta (decisión 13) y código propio más OEM (decisión 14) | Transferencias (R-5) |
| Importador de Excel, con el catálogo vacío al empezar (decisión 12) | CRM, también el mínimo (R-2) |
| Buscador multicódigo, con productos parecidos (decisión 15) | Cierre de caja (decisión 4) |
| Una sola sucursal: la central, que vende (decisión 1) | USD: no se cobra ni se registra en dólares (decisión 6) |
| Kardex, con ubicación única por producto en formato plano, como en ADR-016 | Ubicaciones jerárquicas (R-4) |
| Compras con costo real y reparto configurable por el admin (decisión 7) | |
| Venta con alerta de margen, IVA 13 % e IT 3 % editables, y autorización bajo margen | |
| Cotización impresa (decisión 5) | |

### Etapa 2, pedido por el dueño

Lo que el dueño pidió y queda para después del piloto mínimo, con la decisión de la que sale:

| Pospuesto | Sale de |
|---|---|
| Transferencias entre sucursales, con sus permisos para Vendedor y Almacenista | R-5 |
| CRM con código de cliente, ficha e historial de ventas. Los recordatorios ya estaban en la fase 2 | Decisión 18 y R-2 |
| Cierre de caja diario | Decisión 4 |
| Cobro y registros en USD, con tipo de cambio diario editable | Decisión 6 |
| Ubicaciones jerárquicas: sucursal → zona → estante → nivel | Decisión 16 y R-4 |

Las decisiones 4, 6 y 18 siguen confirmadas: lo que cambió es la etapa en que se construyen, no la decisión.

**Fuera del mínimo sin que lo pidiera el dueño** [SUPUESTO del responsable del proyecto, a confirmar]: no son "etapa 2, pedido por el dueño". Sus esquemas también se preparan, como se ve en "Reglas de crecimiento".

- **PIN y estaciones:** cada vendedor usa su propia sesión.

El interruptor de la venta bajo margen estaba en esta lista. **Desde el 2026-11-15 está dentro del mínimo** por decisión del dueño (decisión 22).

**Se mantiene, porque sin esto no se puede poner en marcha:** seguridad del staging (HITO 2), pantallas de administración (HITO 3) y puesta en marcha (HITO 7).

### Reestimación del piloto mínimo

Días-persona (dp) de una persona con Claude Code, con tests y revisión. Solo trabajo pendiente desde el 2026-11-14.

**Cómo se calculó:**

- **Base:** las estimaciones sin factor del plan de la ruta urgente, menos lo ya fusionado en `main` (0B.3b a 0B.6, el esquema del catálogo con su benchmark en #28 y los bloques 1 a 10b del cascarón).
- **Factores medidos en el cascarón:** **1,4 central** y **1,6 techo** para el desarrollo, y **3** para las correcciones.
- **[SUPUESTO] Los factores se aplican a días:** se midieron en líneas revisables, no en tiempo.
- **[SUPUESTO] Lo no delegable va sin factor.**
- **El rango:** va del extremo bajo × 1,4 al extremo alto × 1,6. El resultado no se ajustó.

| Hito | Qué queda | Base (dp) | Central ×1,4 | Techo ×1,6 |
|---|---|---|---|---|
| 2 | Respaldo de las llaves del 2FA 0,5–0,75; TLS del staging privado 0,5–0,75; nivel 2 de exposición (cabeceras, respaldos con restauración, purga de intentos, ZAP) 3,25–5 | 4,25 – 6,5 | 5,95 – 9,1 | 10,4 |
| 3 | Bloque 11 del cascarón sin las correcciones 1,5; pantallas de usuarios, roles y configuración 1,5–2,5; visor de auditoría 0,5–1; atajos del POS 0,5–1 | 4 – 6 | 5,6 – 8,4 | 9,6 |
| 4 | Catálogo, importador y buscador 20–32,5, menos benchmark y seed ya hechos 1,5–3 [SUPUESTO]; SKU generado 0,25–0,5; productos parecidos 0,5–1 | 19,25 – 31 | 26,95 – 43,4 | 49,6 |
| 5 | Inventario y compras 15,5–23,5, sin tipo de cambio (−0,5); método de reparto configurable 0,5–1 | 15,5 – 24 | 21,7 – 33,6 | 38,4 |
| 6 | Precios y venta 21–38, sin doble moneda (−1,5 a −3) ni cierre de caja (−2 a −4). Incluye cotizaciones 2–3,5, plantillas de impresión 1–2 e impuestos con crédito fiscal 1–2 | 17,5 – 31 | 24,5 – 43,4 | 49,6 |
| 7 | Puesta en marcha 15–31,5, menos lo no delegable (8,5–20,5) | 6,5 – 11 | 9,1 – 15,4 | 17,6 |
| **Desarrollo** | | **67 – 109,5** | **93,8 – 153,3** | **175,2** |

| Otras partidas | dp |
|---|---|
| Correcciones conocidas con factor 3: W-34 y W-35, de 0,25 cada una | 1,5 |
| No delegable, sin factor: datos del dueño 3–10, capacitación 0,5–1,5, piloto 3–5, reuniones 2–4 y prueba con lector de pantalla 0,5 | 9 – 21 |

| | Bajo | Central alto | Techo |
|---|---|---|---|
| Desarrollo | 93,8 | 153,3 | 175,2 |
| Correcciones | 1,5 | 1,5 | 1,5 |
| No delegable | 9 | 21 | 21 |
| **Total (dp)** | **104,3** | **175,8** | **197,7** |

**Total del piloto mínimo: 104,3 – 197,7 dp** (central: 104,3 – 175,8). Comparado con el piloto con todo lo que pidió el dueño, calculado con el mismo método y la misma fecha, ahorra unos 17 dp en el extremo bajo y 33 en el techo: de 121,45 – 230,5 dp pasa a 104,3 – 197,7.

### Calendario con 12 horas semanales de una sola persona

Supuestos: 8 horas por dp y 4,33 semanas por mes. La revisión humana ocupa el 25 % de las horas de desarrollo en el extremo bajo y el 50 % en los altos [SUPUESTO, sin medir]. La escritura es el resto y la hace el agente. Las horas de desarrollo incluyen las correcciones.

| Concepto, en horas | Bajo | Central alto | Techo |
|---|---|---|---|
| Desarrollo (factor aplicado + correcciones) | 762,4 | 1.238,4 | 1.413,6 |
| **Revisión humana** | 190,6 | 619,2 | 706,8 |
| **Escritura** (la hace el agente) | 571,8 | 619,2 | 706,8 |
| Trabajo que no se delega | 72 | 168 | 168 |

| Escenario, con 12 horas por semana | Bajo | Central alto | Techo |
|---|---|---|---|
| **La persona solo revisa y hace lo no delegable** | 262,6 h: **21,9 semanas, 5,1 meses** | 787,2 h: **65,6 semanas, 15,2 meses** | 874,8 h: **72,9 semanas, 16,8 meses** |
| La persona también escribe todo | 834,4 h: 69,5 semanas, 16,1 meses | 1.406,4 h: 117,2 semanas, 27,1 meses | 1.581,6 h: 131,8 semanas, 30,4 meses |

No incluye esperas externas (datos del dueño, respuesta del contador, cotización y ejecución de la prueba de penetración externa) ni correcciones que todavía no se conocen.

### Ajuste por las decisiones del 2026-11-15

Las tablas de arriba son las del 2026-11-14 y no se tocaron. Las decisiones 20 y 22 suman trabajo al piloto mínimo:

| Partida | Base (dp) | Fuente |
|---|---|---|
| Interruptor de la venta bajo margen, dentro del mínimo (HITO 6) | 0,25 – 0,5 | Decisión 22. Misma partida que en el piloto completo |
| Parciales siempre visibles: rehacer la consulta del buscador y su prueba de rendimiento, y volver a medir en CI (HITO 4) | 1 – 2 | [SUPUESTO, sin medir]. Ver "Regla de parciales: impacto" |
| Parciales siempre visibles: la pantalla muestra dos grupos, exactas y parecidas (HITO 4) | 0,25 – 0,5 | [SUPUESTO] |
| **Total agregado** | **1,5 – 3** | |

Mismo método que arriba: el desarrollo pasa de 67 – 109,5 a 68,5 – 112,5 dp de base.

| | Bajo | Central alto | Techo |
|---|---|---|---|
| Desarrollo con factor | 95,9 | 157,5 | 180 |
| Correcciones | 1,5 | 1,5 | 1,5 |
| No delegable | 9 | 21 | 21 |
| **Total (dp)** | **106,4** | **180** | **202,5** |
| Solo revisa, a 12 h por semana | 266,8 h: 22,2 semanas, 5,1 meses | 804 h: 67 semanas, 15,5 meses | 894 h: 74,5 semanas, 17,2 meses |
| También escribe todo, a 12 h por semana | 851,2 h: 70,9 semanas, 16,4 meses | 1.440 h: 120 semanas, 27,7 meses | 1.620 h: 135 semanas, 31,2 meses |

**Si la dedicación fuera de 18 horas por semana** (decisión 23, sin confirmar): el escenario "solo revisa" daría 14,8, 44,7 y 49,7 semanas. Es solo una cuenta y no reemplaza el calendario de 12 horas.

## Regla de parciales: impacto (2026-11-15)

**La decisión 20:** las coincidencias parciales se muestran siempre, debajo de las exactas. ADR-027 §8 las ocultaba cuando había 20 o más exactas, y esa regla se eligió por rendimiento.

### En el rendimiento medido (`docs/rendimiento-buscador.md`)

| Medición | Qué mostró | Qué implica la decisión 20 |
|---|---|---|
| Primera corrida en CI, con exactas y parciales unidas por un `OR` en una sola consulta | Falló. p95 total de 386,9 ms. Texto: 357 ms. Facetas: 601 ms. Vehículo con texto: 412 ms. "filtro de aceite" traía 5.750 filas, casi todas parciales | Mostrar siempre las parciales con esa forma de consulta vuelve a este resultado. Hay que escribir la consulta de otra manera |
| Búsqueda en dos niveles (vigente): el trigrama solo corre si las exactas no llenan la página | Texto bajó de 295 a unos 70 ms de p95, y facetas de 505 a unos 75 ms, con 2 CPU en local | Con la decisión 20 el segundo nivel corre **en toda búsqueda de texto**, no solo cuando hay menos de 20 exactas. Se pierde la mayor parte de esa mejora en las búsquedas con muchas exactas |
| Trigrama por palabra (vigente) | La clase de tipeo, que es la que más se parece a una búsqueda de parciales, tiene un p95 de 101 – 151 ms con 2 CPU en local. "filtro aseite" pasó de 5.750 a 1.456 filas | Es la mejor referencia del costo de agregar parciales siempre, pero **no está medido** sumado a las exactas, con stock y con facetas |
| Margen con stock (variante D, la que se eligió) | p95 de 143 ms, con 157 ms de margen | Si el costo de las parciales se acerca al de la clase de tipeo, el margen se puede consumir casi entero [SUPUESTO, sin medir] |

**Cómo mostrar siempre las parciales sin pasar de 300 ms** [SUPUESTO, a medir; no es una decisión]:

- **Las parciales no cuentan en las facetas.** Las facetas siguen saliendo solo de las exactas, como hoy cuando hay 20 o más. Así se evita el caso de 601 ms. Hay que confirmar con el dueño que las facetas pueden ignorar las parciales.
- **Las parciales van con tope y aparte.** Son una lista corta debajo de las exactas, por ejemplo 20, con el trigrama por palabra que ya se usa, y nunca se mezclan con la página de exactas en el mismo orden.
- **Si aun así no entra en 300 ms:** las parciales llegan en una segunda petición, después de mostrar las exactas. El límite de 300 ms se cumple para la primera respuesta, y las parciales aparecen un momento después. Siguen siendo "siempre visibles", pero hay que definir cuánto pueden tardar.

**Qué hay que volver a medir:** la prueba de rendimiento de CI (`catalog-search.perf.test.ts` y el job `search-performance`) tiene que pasar a la regla nueva, con 50.000 productos, 4 búsquedas a la vez y una clase con muchas exactas, como "filtro de aceite". La regla de evaluación sigue igual: mediana de 3 corridas y límite de 300 ms. Hasta que se mida, no se sabe si la decisión 20 entra en el límite.

### En la estimación

- **Suma:** 1,25 a 2,5 dp de base al HITO 4 [SUPUESTO], incluidos en "Ajuste por las decisiones del 2026-11-15".
- **Si la medición falla:** hace falta la segunda petición, que agrega trabajo en la API y en la pantalla. Esta estimación no lo incluye.
- **La medición de CI se vuelve parte de la ruta crítica del HITO 4:** el buscador no se cierra sin pasar el límite con la regla nueva.

### Documentos que esto cambia (no aplicado)

- **ADR-027 §8** (propuesto, se puede editar): el supuesto de ocultar las parciales con 20 o más exactas queda reemplazado por la decisión 20. También cambian la tabla de ejemplos y la nota de decisión pendiente del dueño.
- **`docs/rendimiento-buscador.md`:** la "Consecuencia funcional" de la primera corrida deja de valer.
- **`PLAN.md` línea 51:** la pregunta sobre las parciales queda respondida.

## Reglas de crecimiento (2026-11-14)

El esquema del piloto mínimo tiene que poder crecer hacia la etapa 2 **sin migraciones destructivas**. Valen estas reglas desde la primera migración de los HITOS 4 a 6:

1. **La etapa 2 solo agrega.** Puede crear tablas, columnas que admitan nulo o con valor por defecto, valores nuevos en un enum, índices nuevos, y claves foráneas sobre columnas que hoy quedan en nulo.
2. **Lo que la etapa 2 no puede hacer:** borrar o renombrar tablas o columnas, cambiar el tipo de una columna, volver obligatoria una columna que ya tiene datos, ni reinterpretar datos viejos (por ejemplo, que una columna pase a significar otra cosa).
3. **Ninguna consulta ni bloqueo de stock asume una sola sucursal:** `branch_id` va siempre explícito, aunque en el piloto haya una sola.
4. **Lo que el mínimo no usa se guarda igual con su valor neutro:** la moneda en `BOB`, la estación en nulo y el cliente en nulo. Así el pasado queda completo cuando llegue la etapa 2.
5. **Cada PR de esquema de los HITOS 4 a 6** dice en su descripción qué columna de la tabla de abajo agrega, y comprueba que existe. Hoy esa comprobación es manual. Volverla automática es una tarea de código que no está escrita.

**Tarea CR-1: automatizar la regla 5 con un chequeo de migraciones destructivas en CI** (2026-11-15, pendiente, sin estimar). Va antes de la primera migración del HITO 5.

| Qué | Detalle |
|---|---|
| Qué revisa | Las migraciones nuevas del PR, en `packages/db/migrations/`, comparadas con la rama base |
| Falla si encuentra | `DROP TABLE`, `DROP COLUMN`, `RENAME`, `ALTER COLUMN … TYPE`, `SET NOT NULL` sobre una columna existente, `DROP TYPE` o un valor de enum quitado, y `TRUNCATE` o `DELETE` sin filtro |
| Excepción | Una migración destructiva pasa solo con una marca explícita en el archivo, con el motivo y el ADR que la aprueba. La marca se ve en la revisión del PR |
| Hecho cuando | Un trabajo de CI falla con una migración de prueba que borra una columna y pasa con una que solo agrega. El test principal falla al romper el chequeo |
| Qué no cubre | Reinterpretar datos viejos, el segundo punto de la regla 2: no se detecta leyendo SQL. Tampoco comprueba que el PR agregue la columna de preparación que le toca, que es la otra mitad de la regla 5. Las dos cosas siguen siendo revisión manual |

La forma de la marca y la herramienta son [SUPUESTO, a decidir en la tarea]: un script propio que lea el SQL, o una herramienta existente, que sería una dependencia nueva y llevaría su motivo.

"Existe" quiere decir que ya está en `main` (migraciones 0000 a 0013). "A crear" quiere decir que entra con el piloto mínimo, en el hito indicado, y todavía no existe. Los nombres de las tablas que faltan coinciden con los de `docs/equivalencias-tablas.md`, salvo `cash_closing`, que ese documento todavía no tiene [SUPUESTO: nombre propuesto aquí].

| Pospuesto | Qué lo prepara | Estado | Qué agrega la etapa 2, solo sumando |
|---|---|---|---|
| **Transferencias** | `branch.is_central`, con una sola central por organización | Existe (0001) | Tablas `transfer` y `transfer_item`, con los estados de `CLAUDE.md` §6 |
| | Permisos `transferencia.solicitar`, `enviar`, `recibir` y `cancelar` en el catálogo | Existen; por defecto solo los tiene ADMIN (0012, ADR-006) | Asignarlos a Vendedor y Almacenista es un cambio de datos en `role_permission` (ADR-036 propuesto), no de esquema |
| | Ubicación EN_TRÁNSITO creada por el sistema en cada sucursal, desde el alta de la sucursal | A crear (HITO 5) | Nada: ya existe en cada sucursal |
| | `stock_movement` con `branch_id` y `location_id` obligatorios, y una referencia genérica al documento (tipo e id) | A crear (HITO 5) | Movimientos que apuntan a la transferencia, sin columnas nuevas |
| | Enum de tipos de movimiento con los de transferencia ya reservados | A crear (HITO 5) | Nada, o un valor más si hiciera falta |
| **CRM** | `sale.customer_id`, que admite nulo y queda en nulo en todo el piloto | A crear (HITO 6) | Tablas `customer` (con código único por organización [SUPUESTO]), `customer_vehicle` y `customer_interaction`. La clave foránea de `sale.customer_id` a `customer` se agrega después; como todas las filas están en nulo, no hay que tocar datos |
| | Permiso `cliente.gestionar` | Existe; Vendedor lo tiene por defecto (0012) | Nada |
| **Cierre de caja** | `sale_payment`: un registro por pago, con método, moneda e importe | A crear (HITO 6) | Tabla `cash_closing` (sucursal, fecha, usuario, efectivo contado y diferencia) que lee los pagos del día, sin cambiar la venta |
| | `sale.branch_id`, la fecha con zona horaria y el usuario de la sesión | A crear (HITO 6) | Nada |
| **USD** | Cada importe en `numeric`, con una columna `currency` por documento (compra, costo adicional, venta, pago y cotización), por defecto `BOB` | A crear (HITOS 5 y 6) | Tabla `exchange_rate` (fecha, tasa, quién la cargó) y, en cada documento, una columna que admite nulo con el tipo de cambio congelado. ADR-004 ya pide guardar la moneda y el importe originales |
| | `organization_setting` (clave y valor JSON) para la moneda principal | Existe (0001) | Una clave más, sin migración |
| **Ubicaciones jerárquicas** | `location` con `branch_id`, `code`, un `parent_id` que admite nulo y un `kind` para el nivel | A crear (HITO 5). En el mínimo todas las filas quedan planas: `parent_id` en nulo | Filas de zona y estante como padres, completando `parent_id`. `product_branch.location_id` y los movimientos no cambian, porque siguen apuntando a la misma fila (ADR-033 propuesto) |
| | `product_branch` con una sola ubicación por producto y sucursal (ADR-016) | A crear (HITO 5) | Nada: la regla de un solo lugar sigue igual |
| **PIN y estaciones** (supuesto del responsable) | `workstation`, `workstation_user`, `user_pin` y `auth_session.workstation_id` | Existen (0003) | Nada de esquema; falta construir la verificación del PIN (0B.8) |
| | `sale.seller_user_id`, `sale.session_user_id` y `sale.workstation_id`, que admite nulo | A crear (HITO 6) | Nada: con el PIN, `seller_user_id` deja de coincidir siempre con el de la sesión |
| | La confirmación de la venta recibe una autorización con método (`SESSION` en el mínimo) | A crear (HITO 6), en el contrato de la API | El método `PIN`; es un valor nuevo del enum o del contrato |
| **Interruptor de la venta bajo margen** (supuesto del responsable) | `organization_setting` | Existe (0001) | Una clave más, sin migración |
| | Snapshot de costo, cargas y margen en `sale_item`, y el registro de la autorización (quién, método y motivo) | A crear (HITO 6) | Nada |

**Lo que el mínimo agrega para que esto funcione:** el `parent_id` y el `kind` de `location`, la `currency` de cada documento, `sale.customer_id`, `sale.workstation_id` y la referencia genérica de `stock_movement`. Son columnas que el mínimo deja con su valor neutro. Las estimaciones del piloto mínimo no las cuentan aparte [SUPUESTO: caben en las partidas de los HITOS 5 y 6].

## Documentos que quedan contradichos (2026-11-14)

Revisé `CLAUDE.md`, `FLUJOS.md`, `PLAN.md`, `PLAN_DE_TRABAJO.md`, los ADR, `docs/alcance-realista.md`, `docs/diseno-importador.md` y esta página contra las respuestas del dueño y las decisiones R-1 a R-5. Los números de línea son los de `main` al 2026-11-14 y los comprobé uno por uno. **No se editó ningún documento:** esto es solo la lista. Los ADR aceptados no se editan; se reemplazan con un ADR nuevo.

Algunos documentos que se citan aquí no están en `main`: `docs/ruta-urgente.md`, ADR-028 y ADR-029 viven solo en la rama `docs/ruta-urgente`, y son propuestas sin aceptar.

### ADR aceptados

| ADR | Línea | Qué dice | Lo contradice | Qué hacer |
|---|---|---|---|---|
| 006, autorización | 62 y 74 | En la reducción del 2026-11-09 (B6-21) se les quitaron los permisos de transferencia a Vendedor y Almacenista: "por defecto solo ADMIN opera transferencias" | R-5: los permisos de transferencia vuelven a esos dos roles | ADR-036 propuesto. El código coincide con el ADR (`DEFAULT_ROLE_PERMISSIONS` en `packages/shared/src/permissions.ts` y la migración 0012), así que el cambio también toca código y una migración |
| 006, autorización | 72 | `cliente.gestionar` es de una función de v1.1 | R-2: CRM mínimo en el piloto | ADR-034 propuesto |
| 015, cargas y margen (aceptado con condición) | 8, 12-13, 45 | Una sola carga del 16 % y las lecturas A y B, con los casos de 156,25 y 145,00 Bs | Decisión 11: IVA 13 % e IT 3 %, editables | Lo reemplaza ADR-028 (propuesto, en `docs/ruta-urgente`), que separa las tasas y modela el crédito fiscal. Falta que el contador lo valide (P-5) |
| 004, dinero y moneda | 8, 31 | El USD es referencia, y un documento en USD es una compra o un costo adicional | Decisión 6, si "registros también en dólares" incluye ventas y pagos | ADR-032 propuesto, después de responder la pregunta pendiente de la decisión 6 |
| 016, ubicación única | 8 | "una sola zona de estante por sucursal" | R-4: sucursal → zona → estante → nivel | ADR-033 propuesto. La regla de un solo lugar por sucursal no cambia (decisión 16) |
| 018, estaciones y PIN | 25 | La autorización bajo margen con PIN siempre está disponible | R-3: interruptor del ADMIN, desactivado por defecto | Se resuelve editando ADR-029, que todavía es propuesta; ver abajo |

**ADR que se esperaba contradicho y no lo está:** ADR-017 (margen y precio) trata del margen mínimo y de la aprobación de precios (F13), no de vender bajo el margen. El interruptor de R-3 no lo contradice.

### ADR propuestos (se pueden editar)

| ADR | Dónde está | Qué dice | Lo contradice | Qué hacer |
|---|---|---|---|---|
| 029, autorización bajo margen por permiso | Rama `docs/ruta-urgente`, línea 21 | Autoriza quien tenga `venta.bajo_margen`, sin excepción del ADMIN | R-3 | Editarlo antes de aceptarlo: agregar el interruptor del ADMIN, desactivado por defecto. Con el interruptor apagado no se autoriza ninguna venta bajo margen, ni por permiso ni por PIN |
| 028, impuestos con crédito fiscal | Rama `docs/ruta-urgente`, línea 28 | IVA 13 % e IT 3 % como [SUPUESTO] | Nada: coincide con la decisión 11 | Marcar las tasas como confirmadas por el dueño; sigue pendiente el contador |
| 027, catálogo | `main`, líneas 15 y 31 | SKU generado "pendiente de confirmar"; si los parecidos se ocultan cuando hay 20 o más exactos | Nada: la decisión 13 lo confirma | Marcar el SKU generado y su formato `SIS-0000001` como confirmados (decisión 19). **La decisión 20 contradice §8:** las parciales se muestran siempre, también con 20 o más exactas |

### Documentos que no son ADR

| Documento | Líneas | Qué dice | Lo contradice |
|---|---|---|---|
| `CLAUDE.md` §3 | 44 | Vender bajo margen requiere "rol o PIN de admin" | R-3 |
| `CLAUDE.md` §3 | 46-47 | IVA + IT, 16 % en total; la fórmula de la lectura A y su ejemplo de 156,25 Bs | Decisión 11 |
| `CLAUDE.md` §3 | 52 | USD "como referencia", por los costos de importación | Decisión 6 |
| `CLAUDE.md` §3 y §6 | 39, 107 | La ubicación es un código plano "pasillo/estante/nivel" | R-4 |
| `CLAUDE.md` §4 | 58-60 | Vendedor y Almacenista no operan transferencias por defecto | R-5 |
| `FLUJOS.md` | 21-22 (§1) | El vendedor y el almacenista no operan transferencias por defecto | R-5 |
| `FLUJOS.md` | 47 (F2) | Ubicaciones "pasillo/estante/nivel" | R-4 |
| `FLUJOS.md` | 104 (F7.3), 185 (§7) | Lectura A del 16 %; "IVA + IT (16 % en total)"; "BOB con USD de referencia" | Decisiones 6 y 11 |
| `FLUJOS.md` | 106 (F7.4) | Autorización por "rol con `venta.bajo_margen` o PIN de admin" | R-3 |
| `FLUJOS.md` | 125 (F10) | "Clientes (CRM, v1.1 — definición pendiente)" | Decisión 18 y R-2 |
| `FLUJOS.md` | 151-152 (§3) | El cierre de caja y las cotizaciones no existen en ningún flujo | Decisiones 4 y 5 |
| `PLAN.md` §1 | 22, 26 | Lectura A o B del 16 %; la pregunta sobre cotizaciones y cierre de caja | Decisiones 4, 5 y 11 (la pregunta ya tiene respuesta) |
| `PLAN.md` §1 | 28 | "¿El empleado opera transferencias por defecto? No" | R-5 |
| `PLAN.md` §2 | 57, 59 | El MVP no trae cotizaciones, cierre de caja ni CRM; el CRM básico va en v1.1 | Decisiones 4, 5 y 18, y R-2 |
| `PLAN.md` | 143 | Venta bajo margen con autorización de admin "rol o PIN" | R-3 |
| `PLAN_DE_TRABAJO.md` | 19, 30-31 | D-04: 16 % en total y lecturas A y B | Decisión 11 |
| `PLAN_DE_TRABAJO.md` | 40, 116 | La pregunta sobre cotizaciones y cierre de caja; autorización "rol o PIN de admin" | Decisiones 4 y 5, y R-3 |
| `docs/alcance-realista.md` | 206 (§4.2) | El CRM pasa a v1.1 | R-2 |
| Esta página | Decisión 10 | Autorización por permiso, sin interruptor | R-3 |
| `docs/ruta-urgente.md` (solo en la rama `docs/ruta-urgente`; es una propuesta) | 27, 45, 84, 97, 109, 111, 113-114, 118, 134, 136, 138, 214, 216, 231, 243, 253, 256-258, 260-261, 323 | Pospone transferencias, CRM, cotizaciones y cierre de caja; usa el 16 % con lectura A o B y el "BOB + USD de referencia" | Decisiones 4, 5, 6, 11 y 18, y R-2 y R-5 |

**Contradicciones más débiles, solo de redacción:** "almacén central" en `PLAN_DE_TRABAJO.md`:18, `PLAN.md`:32 y `FLUJOS.md`:185 sugiere que la central no vende, y la decisión 1 dice que sí vende. `docs/alcance-realista.md` (líneas 8 y 136) deja el lector USB dentro del MVP, y la decisión 17 lo deja para el futuro.

**Preguntas de `PLAN.md` que estas respuestas resuelven:** la línea 50 (SKU generado y su formato: decisiones 13 y 19) y la línea 51 (parciales con 20 o más exactas: la decisión 20 dice que se muestran siempre).

**Sin contradicciones:** `docs/diseno-importador.md`. Las decisiones 12 a 15 coinciden con los documentos actuales: el catálogo se carga por importador (D-01), hay código propio, OEM y de proveedor, y ADR-027 ya muestra coincidencias parciales.

### ADR nuevos propuestos

Son solo propuestas: ninguno está escrito ni aceptado.

| ADR propuesto | Qué reemplaza | Qué decide |
|---|---|---|
| ADR-032: moneda de cobro y de registro | ADR-004, líneas 8 y 31 | Se cobra en BOB. Ventas, compras y costos se registran también en USD con el tipo de cambio del día. El tipo de cambio es diario, editable y versionado por fecha, y cada documento congela el que usó. Antes de escribirlo hay que saber si se acepta un pago en dólares |
| ADR-033: ubicaciones jerárquicas | ADR-016, solo la definición de "zona"; el lugar único y EN_TRÁNSITO no cambian | Sucursal → zona → estante → nivel, configurables por el admin. Cada producto ocupa un solo lugar por sucursal, en el último nivel de la jerarquía [SUPUESTO: falta confirmar si un producto puede quedar en una zona o un estante sin nivel] |
| ADR-034: CRM mínimo en el piloto | ADR-006, línea 72, solo en lo que dice de `cliente.gestionar` | Código de cliente, ficha e historial de ventas en el piloto; los recordatorios van en la fase 2. El código de cliente es único por organización [SUPUESTO] |
| ADR-035: alcance del piloto | La lista de "fuera del MVP" de `CLAUDE.md` §9 y `PLAN.md` §2, en lo que toca al piloto | Piloto mínimo ahora y completo después, como eligió el dueño el 2026-11-14 (ver "Piloto mínimo"), con lo pospuesto como etapa 2 y las reglas de crecimiento de esta página |
| ADR-036: permisos de transferencia por defecto | ADR-006 §5, la reducción B6-21 (líneas 62 y 74) | Vendedor recibe `transferencia.solicitar`. Almacenista recibe `solicitar`, `enviar` y `recibir`. `cancelar` sigue solo para ADMIN [SUPUESTO]. Solo hace falta si las transferencias entran al piloto |
| ADR-028 (ya propuesto) | ADR-015 | IVA 13 % e IT 3 % por separado, con crédito fiscal. Se acepta cuando el contador lo valide |
| ADR-029 (ya propuesto, a editar antes de aceptarlo) | `CLAUDE.md` §3, en la frase sobre la venta bajo margen, y ADR-018 línea 25 en ese punto | Agrega el interruptor del ADMIN, desactivado por defecto |

## Contradicciones abiertas (2026-11-15)

No se editó ningún documento ni la plantilla. **Estado al 2026-11-16:** C-1 y C-2 cerradas por la decisión 28; C-3 resuelta en la decisión 9, y la enmienda de `CLAUDE.md` §3 aplicada en #64.

| # | Qué choca | Con qué | Qué falta |
|---|---|---|---|
| ~~C-1~~ | **Cerrada el 2026-11-16 (decisión 28): la plantilla queda fija en BOB.** **Plantilla de Excel** (`docs/plantillas/plantilla-productos.xlsx`): la hoja `Productos` tiene la columna K, `Moneda`, con un ejemplo en USD (K3), y la hoja `Instrucciones` dice en B22 "Moneda: BOB o USD, la moneda de ese costo". La tarea IMP-08 de `docs/plan-importador.md` acepta BOB y USD | Decisión 25: todo en BOB | Que el dueño diga si la columna se quita, se deja fija en BOB o se mantiene para la etapa 2. La plantilla no se toca hasta esa respuesta |
| ~~C-2~~ | **Cerrada el 2026-11-16 (decisión 28).** Decisión 6 (2026-11-14): "los registros también se llevan en dólares" | Decisión 25: compras y reparto en BOB | Si la decisión 25 vale solo para el piloto mínimo, la etapa 2 no podrá reconstruir los importes en USD de las compras pasadas (es el riesgo que planteaba P-6) |
| ~~C-3~~ | **Cerrada el 2026-11-16.** `PLAN_DE_TRABAJO.md` §1 registra D-05 [DUEÑO, 2026-10-25] como "margen global, por tipo de producto o más personalizado". El orden producto > categoría > global aparece después, en §3.4, sin marca [DUEÑO]: lo escribió quien redactó el plan. `CLAUDE.md` §3 lo marcaba como [DUEÑO, D-05]; desde #64 dice "niveles [DUEÑO, D-05]; orden [SUPUESTO]" | Decisión 9, registrada como [SUPUESTO] | Nada: la decisión 9 y `CLAUDE.md` dicen lo mismo. El orden sigue siendo [SUPUESTO] hasta que lo confirme el dueño |

## Supuestos del HITO Venta (2026-11-17)

Decisiones de la sesión de implementación del módulo de ventas (rama `feat/ventas`, integrada en `feat/inventario-ventas`; migración 0015). Cada fila es **[SUPUESTO del responsable, 2026-11-17]** hasta que el dueño, el contador o el responsable la confirmen. El detalle y los tests están en `docs/informes/ventas.md`.

| # | Tema | Supuesto | Por qué / con qué choca |
|---|---|---|---|
| V-1 | Rutas | `/ventas` y `/cotizaciones`, en español | Pedido explícito del responsable. `CLAUDE.md` §8 pide nombres técnicos en inglés; el resto de la API usa inglés. Renombrar es mecánico |
| V-2 | Dinero | `decimal.js`, 4 decimales, mitad hacia arriba al cerrar cada cálculo; `numeric(18,4)` en la base. La impresión redondea a 2 decimales | Pedido del responsable. ADR-004 pedía `numeric(14,2)` para importes y `(18,6)` para costos unitarios |
| V-3 | IVA, IT e interruptor | Claves `sales.taxes` (`{"iva": "0.13", "it": "0.03"}`) y `sales.below_margin_requires_authorization` (booleano) en `organization_setting`. Si faltan o están mal guardadas: IVA 13 %, IT 3 % e interruptor apagado | Pedido del responsable. ADR-015 pedía una tabla `tax_rule` versionada: aquí no hay vigencias, pero cada línea de venta congela las tasas que usó. No hay endpoint para editarlas todavía |
| V-4 | Comparación con el mínimo | Con el margen exacto, no con el redondeado: un costo de 64,0001 sobre un precio de 100 deja 0,199999, se muestra como 0,2000 y está bajo el 20 % | Sin esto, el redondeo escondería ventas bajo el mínimo |
| V-5 | Sin margen global | La venta se rechaza (`MARGIN_POLICY_MISSING`) en lugar de suponer un mínimo | ADR-017 exige exactamente un global por organización |
| V-6 | Autorización bajo margen | Con el interruptor encendido, quien confirma la venta necesita `venta.bajo_margen` y un motivo; queda en `sale.below_margin_authorized` con el aprobador. Método `SESSION` (sin PIN, piloto mínimo). Apagado: solo alerta | Decisiones 10 y 22. Con PIN (etapa 2) el aprobador puede ser otra persona |
| V-7 | Qué ve el empleado | Sin `producto.ver_costo` no viajan costo ni margen; el margen pide además `margen.ver`. El semáforo `belowMinimum` lo ven todos | Pedido del responsable; FLUJOS F7 paso 3 |
| V-8 | Anulación | **Cambiada el 2026-11-17 (pedido del responsable): se anula en cualquier fecha.** Sigue sin anularse una venta con devoluciones previas: se devuelve el resto. La anulación repone el kardex con `CANCELLATION` de cada salida, al mismo costo | FLUJOS F8 decía "misma jornada"; el pedido la quita. Queda abierto si una anulación tardía necesita otro permiso o aprobación |
| V-9 | Devolución | Se pide `venta.devolver` en la sucursal donde se repone; la ubicación tiene que ser la del producto en esa sucursal (ADR-016). Reembolso prorrateado por unidad, con el redondeo acumulado para que la suma dé el neto exacto. No hay nota de crédito ni límite de antigüedad | FLUJOS F8 deja la política de reembolso y la antigüedad abiertas |
| V-10 | Cantidades | Unidades enteras | D-14 (productos fraccionables) sin respuesta; la base guarda `numeric(14,3)` para no cerrar la puerta |
| V-11 | Cobro | Un pago por venta, en BOB, con método efectivo, QR, transferencia o tarjeta; vuelto solo en efectivo; los demás, exacto | FLUJOS F7 paso 5 deja la lista a confirmar |
| V-12 | Precio y descuento | Se vende al precio aprobado vigente, sin editarlo; el descuento es un importe por línea, con `venta.descuento`, menor que el bruto | FLUJOS F7 habla de "precio aprobado editable según permiso": no hay permiso para eso en el catálogo |
| V-13 | Cotizaciones | Usan `venta.crear`; vencen a los 15 días; al convertir se respetan el precio y el descuento cotizados, y el stock, el costo y el margen se calculan en ese momento, en la sucursal activa | No hay clave de permiso propia ni vigencia definida |
| V-14 | Ver una venta | Con `venta.crear` en la sucursal de la venta; si no, 404 | Sin permiso de consulta propio |
| V-15 | Producto repetido | Un producto dos veces en la misma venta se rechaza: se suma en una línea | Simplifica el stock y el snapshot |
| V-16 | Numeración | Número interno global (`identity`), no por sucursal | Sin pedido del dueño |
| V-17 | Impresión | HTML autocontenido, sin scripts, con política de contenido estricta; muestra IVA incluido e IT | Decisión 5. No es factura |
| V-18 | Dependencias | **Actualizada el 2026-11-17:** la venta mueve el kardex real del módulo de inventario (`StockService`: `SALE_EXIT`, `CANCELLATION`, `RETURN`). No quedan respuestas 503. El precio aprobado (F13) todavía no se guarda en ninguna tabla: el catálogo lo devuelve nulo y la venta responde 409 `PRODUCT_NOT_SELLABLE` hasta que exista | El inventario llegó con la rama `feat/inventario-compras`; F13 sigue sin construir |
| V-19 | Precio aprobado (F13) | **[SUPUESTO del responsable, 2026-11-18]** El precio se fija producto por producto con `precio.editar` (`POST /productos/:id/precio`); el vigente es la última fila de `price_history`, que es de solo inserción. Fijarlo vuelve vendible al producto y deja `price.changed` en la auditoría. El historial (`GET /productos/:id/precios`) se ve con `producto.ver`. El historial **no guarda margen**: el costo es por sucursal y el precio es de la organización. El lote de aprobación con precios sugeridos (`price_batch`, ADR-017 §3) queda para después; se agrega sin cambiar esta tabla | ADR-017 y CLAUDE.md §6 piden el lote y el margen en el historial |

## Supuestos del catálogo: alta y edición (2026-11-19)

Decisiones de la sesión que cerró la API de alta y edición de productos, categorías, marcas, margen mínimo e interruptor (módulo `apps/api/src/modules/catalog`, migración 0018). Cada fila es **[SUPUESTO del responsable, 2026-11-19]** hasta que el dueño o el responsable la confirmen.

| # | Tema | Supuesto | Por qué / con qué choca |
|---|---|---|---|
| P-1 | SKU | Se fija al dar de alta (informado o generado `SIS-0000001`) y no se edita | El código INTERNAL lo crea un trigger solo al insertar (0013); editarlo dejaría el buscador desincronizado |
| P-2 | Códigos en la edición | Se agregan (`addCodes`) y se quitan (`removeCodes`); primero se quitan. Quitar uno que no está es 422 `CODE_NOT_FOUND`; agregar uno que ya tiene, 422 | Pedido explícito del usuario (2026-11-19), en lugar de reemplazar la lista completa |
| P-3 | Atributos por categoría | Un atributo sin categorías aplica a todos; uno con categorías, solo a esas: un valor de otra categoría se rechaza y un obligatorio de otra no se exige | ADR-027 §6 deja la regla al servicio |
| P-4 | Límites entre módulos | El catálogo escribe directamente `margin_policy` (ventas), el ajuste del interruptor (configuración) y `location`/`product_branch` (inventario) | CLAUDE.md §5 pide pasar por servicios; ninguno lo expone y esos archivos son de otras sesiones. Moverlo cuando existan |
| P-5 | Ubicación inicial | Se fija en el alta o en la edición mientras la sucursal no tenga una; la misma no cambia nada; otra es reubicación (409 `LOCATION_MISMATCH`, con `stock.reubicar`, fuera de esta API). Sucursal inactiva o ajena: 422. La ubicación virtual de tránsito no se asigna | D-07 y ADR-016 |
| P-6 | Margen mínimo del producto | Se fija en el alta o la edición con `precio.editar` además de `producto.crear` o `producto.editar`; deja `margin_policy.changed`, no entra en `product.updated` | CLAUDE.md §4: precios y márgenes son de `precio.editar` |
| P-7 | Nombres únicos | Marca y categoría (en el mismo nivel y padre) únicas sin distinguir mayúsculas (migración 0018). Categorías de dos niveles (CAT-03) | Si una base ya tiene "Bosch" y "BOSCH", 0018 falla y hay que unificarlas antes |
| P-8 | Interruptor visible solo con `margen.ver` | `belowMarginRequiresAuthorization` viaja solo con `margen.ver`: quien tiene `configuracion.gestionar` sin `margen.ver` lo cambia pero no ve su valor | El barrido B6-13 trata todo nombre con "margin" como sensible; no se renombra para esquivarlo. Revisar con el dueño |
| V-20 | Interruptor de la alerta | Lo cambia `configuracion.gestionar`, no `precio.editar` | Es configuración de la organización, no política de precios |

## Preguntas del importador (Q-1 a Q-8, `docs/plan-importador.md` §2)

**Al 2026-11-15 seguían sin respuesta las 8.** El 2026-11-16 el responsable decidió Q-1, Q-2, Q-4 y Q-7 como supuestos, y dejó Q-3, Q-5, Q-6 y Q-8 como propuestas pendientes. **Ninguna tiene todavía respuesta del dueño.**

| # | Tema | Estado al 2026-11-16 |
|---|---|---|
| Q-1 | Sucursal del lote | **[SUPUESTO del responsable, 2026-11-16]** Se define por configuración, sin columna en la plantilla. El piloto abre con una sucursal, la central |
| Q-2 | OEM repetido en la hoja `Compatibilidad` | **[SUPUESTO del responsable, 2026-11-16]** Se rechaza la fila y se reporta, sin adivinar el producto |
| Q-3 | Fila sin código interno con un OEM que ya existe | **Propuesta pendiente:** crear el producto con SKU generado y marcarlo como posible duplicado en el reporte |
| Q-4 | Vehículo que no existe | **[SUPUESTO del responsable, 2026-11-16], corregido el mismo día** La estructura de vehículo es la existente: marca, modelo y año (decisión 26, lectura sin confirmar). Si el vehículo no existe, se rechaza solo esa compatibilidad y se reporta; el producto se conserva. Reemplaza el supuesto anterior, que rechazaba la fila entera. **Reemplazada el 2026-11-26 por PD-14:** el importador lista los vehículos nuevos y los crea si se aceptan |
| Q-5 | Decimales del costo leído de Excel | **[SUPUESTO del responsable, 2026-11-16]** Se guarda con 4 decimales y se muestra con 2 en pantalla. **Propuesta rechazada:** redondear a 2 decimales al importar y avisar. **Desde C-6 (2026-11-18), el redondeo es mitad hacia arriba** |
| Q-6 | Permiso para revertir un lote | **Propuesta pendiente:** solo el ADMIN puede revertir un lote |
| Q-7 | Ubicación en texto frente a la jerarquía de R-4 | **[SUPUESTO del responsable, 2026-11-16]** La ubicación se importa como texto plano; la jerarquía queda para la etapa 2 |
| Q-8 | Unidad del producto | **Propuesta pendiente:** columna de unidad opcional, por defecto "unidad" |

Estado anterior, al 2026-11-15:

| # | Tema | Estado al 2026-11-15 |
|---|---|---|
| Q-1 | Sucursal del lote | Sin respuesta. El piloto mínimo tiene una sucursal, pero P-2 (cuántas abren) sigue abierta |
| Q-2 | OEM compartido en la hoja `Compatibilidad` | Sin respuesta. La decisión 21 hace opcional la compatibilidad, pero no dice a qué producto va un OEM repetido |
| Q-3 | Fila sin código interno con un OEM que ya existe | Sin respuesta |
| Q-4 | Alta de vehículos desde el importador | Sin respuesta del dueño. La decisión 26, si se confirma, quita la generación de la estructura, que era parte del problema. **2026-11-26:** PD-14 la resuelve como [SUPUESTO]: el rango de años hace de generación y los vehículos nuevos se crean si el admin los acepta |
| Q-5 | Decimales del costo leído de Excel | Sin respuesta |
| Q-6 | Permiso para revertir una importación | Sin respuesta |
| Q-7 | Ubicación en texto frente a la jerarquía de R-4 | Sin respuesta. R-4 sigue sin confirmar |
| Q-8 | Unidad del producto | Sin respuesta |

## Inventario y compras: supuestos del responsable (2026-11-17)

Decisiones tomadas durante la implementación del HITO "Inventario y compras" (rama `feat/inventario-compras`, informe en `docs/informes/inventario-compras.md`), donde los documentos no decían nada o se contradecían con el pedido. Todas son [SUPUESTO del responsable, 2026-11-17] hasta que el dueño o el contador las confirmen. Se numeran IC-n para no chocar con las decisiones 29 a 32, que esperan en #70.

| # | Tema | Supuesto |
|---|---|---|
| IC-1 | Reparto de los costos adicionales | **Resuelta el 2026-11-17 (C-4): método del mayor resto de ADR-004.** La parte exacta de cada ítem se trunca al centavo y los centavos que faltan van a los mayores restos; con empate, al primer ítem. Antes: residuo al ítem de mayor valor |
| IC-2 | Redondeo | **Resuelta el 2026-11-17 (C-5): mitad hacia arriba, como pide ADR-004.** Costo unitario real y costo promedio con 4 decimales, guardados en `numeric(18,6)`. El reparto ya no redondea importes: trunca al centavo (IC-1) |
| IC-3 | Método de reparto | Por valor o por unidad, elegido en **cada** costo adicional (flete, aduana, otros). El reparto por peso de ADR-004 no se hizo |
| IC-4 | Estado de la compra | Nace **confirmada**, sin borrador. Exige `compra.crear` (ruta), `compra.registrar_costo` y `compra.confirmar` (organización) y `compra.recepcionar` en la sucursal |
| IC-5 | Proveedor | Texto libre (nombre y documento): no hay tabla de proveedores todavía |
| IC-6 | Cantidades | Enteras, sin productos fraccionables, hasta que el dueño responda D-14. Las columnas admiten 3 decimales (ADR-004) |
| IC-7 | Ubicación | Texto plano (Q-7), sin espacios sobrantes y en mayúsculas: `z-01` y `Z-01` son la misma. Se guarda en `location`, por sucursal, y cada producto tiene una sola por sucursal (ADR-016, `product_branch`). Una entrada con otra ubicación se rechaza (`LOCATION_MISMATCH`): la reubicación no entró en este hito |
| IC-8 | Tipos de movimiento | Los cinco pedidos: compra, venta, ajuste, devolución y anulación. Reubicación, inventario inicial y transferencias se agregan después al enum, sin migración destructiva |
| IC-9 | EN_TRÁNSITO | No se crea todavía (no hay transferencias). El saldo disponible ya cuenta solo las ubicaciones de tipo zona |
| IC-10 | Costo de cada movimiento | La venta y los ajustes salen y entran al **promedio vigente**. Un ajuste trae costo propio solo en la primera entrada de un producto sin costo en la sucursal, y con `compra.registrar_costo` (hallazgo de la revisión de seguridad). La devolución entra al costo que indique la venta o, si no, al promedio |
| IC-11 | Anulación | Movimiento inverso, al mismo costo, una sola vez por movimiento; una anulación no se anula. Anular una **salida** la devuelve a su costo (como entrada: promedio ponderado; si no hubo movimientos en el medio, el promedio no cambia). Anular una **entrada** la retira **a su costo original**: (saldo × promedio − cantidad × costo) / (saldo − cantidad), 4 decimales mitad hacia arriba (C-4, C-6). **No** se intenta volver al promedio histórico: si hubo movimientos en el medio, ese valor ya no corresponde al inventario que queda, y esta regla es la que mantiene el valor del inventario igual a la suma del kardex. Con saldo restante 0 el promedio no cambia. Si el promedio daría negativo (parte de lo anulado ya salió valorado a un promedio menor) la anulación se rechaza con 409 `COST_REVERSAL_IMPOSSIBLE` y hay que registrar un ajuste. Revisado el 2026-11-17 (antes: anular una entrada no recalculaba). Solo existe en el servicio, sin endpoint |
| IC-12 | Ajustes | Sin aprobación (`stock.ajuste.aprobar` no se usa) y sin tabla `stock_adjustment`: el ajuste es el movimiento, con motivo obligatorio y auditoría |
| IC-13 | `GET /stock` | Muestra solo las sucursales donde el usuario tiene `stock.ver`. Ver la cantidad en otras sucursales (`stock.ver_otras_sucursales`) queda para después |
| IC-14 | `GET /compras/:id` | Con `compra.crear`. Quien no tiene `compra.registrar_costo` necesita además `compra.recepcionar` en la sucursal de la compra. Los costos viajan solo con `producto.ver_costo` |
| IC-15 | Auditoría | Sin costos en el evento: la auditoría la ve quien tiene `auditoria.ver`, que no implica `producto.ver_costo` |
| IC-16 | Promedio con saldo 0 | Si el saldo es 0 o el producto nunca tuvo costo, el promedio arranca en el costo de la entrada |
| IC-17 | IMP-21 (aplicar el lote del importador a stock inicial) | **Hecho el 2026-11-22** (MW-15): `import_batch` (migración 0021) y el movimiento `INITIAL_STOCK`, que es el `INVENTARIO_INICIAL` del plan. Sin endpoints |
| IC-18 | `GET /stock` sin producto (2026-11-20) | **[SUPUESTO del responsable]** Paginado por cursor: orden total (nombre e id del producto, nombre e id de la sucursal), `limit` de 1 a 200 con 100 por defecto, `nextCursor` opaco (`null` en la última página). Con `productId` no se pagina: todas sus sucursales, y `cursor` o `limit` dan 422. Un cursor ilegible es 422 `INVALID_CURSOR` | Antes devolvía hasta 500 filas sin aviso de que había más. Cambia la respuesta: agrega `nextCursor` |

### Contradicciones abiertas de este hito

| # | Qué choca | Con qué | Qué falta |
|---|---|---|---|
| ~~C-4~~ | **Resuelta el 2026-11-17: se vuelve al mayor resto de ADR-004.** IC-1: residuo al ítem de mayor valor | ADR-004 (aceptado): método del mayor resto | Nada. Casos numéricos en `costing.test.ts` y en `docs/informes/inventario-compras.md` §2 |
| ~~C-5~~ | **Resuelta el 2026-11-17: todo el costeo, mitad hacia arriba (ADR-004).** IC-2: importes del reparto mitad al par | ADR-004: importes en BOB mitad hacia arriba | Nada para el costeo. Queda C-6 |
| ~~C-6~~ | **Resuelta el 2026-11-18: el importador también redondea mitad hacia arriba (ADR-004).** Q-5 del importador: el costo leído de Excel se redondeaba mitad al par | ADR-004 y C-5 | Nada. `roundDecimalHalfUp` reemplaza a `roundDecimalHalfEven`; casos en `normalize-row.test.ts` (1,23445 → 1,2345; 0,00005 → 0,0001) |

## Mostrador web y buscador: supuestos del responsable (2026-11-21)

Decisiones de la rama `feat/mostrador-web` (informe en `docs/informes/mostrador-web.md`) donde los documentos no decían nada. Todas son [SUPUESTO del responsable, 2026-11-21] hasta que el dueño las confirme. Se numeran MW-n.

| # | Tema | Supuesto |
|---|---|---|
| MW-1 | Cursor del buscador | Desplazamiento dentro de las exactas. Las parciales (hasta 10) van solo en la primera página. Un producto que se agrega entre dos páginas puede correr una fila |
| MW-2 | Stock en el buscador | Cada sucursal donde el usuario tiene `stock.ver` se ve con ubicación. Las demás, con `stock.ver_otras_sucursales` en la sucursal activa, solo con la cantidad; la ubicación de esas, con `stock.ver_ubicacion_otras`. Esto adelanta IC-13 solo en el buscador: `GET /stock` no cambia |
| MW-3 | Costo en el buscador | `realCost` es el costo promedio de la sucursal activa (nulo sin sucursal activa). `margin` viaja nulo: el costo es por sucursal y la fórmula vive en ventas |
| MW-4 | Exactas y parciales | El contrato suma `match` (`EXACT` o `PARTIAL`). Si el texto tiene un dígito se prueba primero como código: el código completo es exacto y el prefijo es parcial. Sin coincidencias de código se busca como texto (ADR-027 §8). No se detecta el vehículo dentro del texto |
| MW-5 | Permisos en `/auth/me` | La respuesta suma `branches` y `permissions` (los de sucursal, en la sucursal activa). La web los usa solo para ordenar el menú y las pantallas; quien hace cumplir es la API |
| MW-6 | Venta bajo el margen con el interruptor encendido | La API solo acepta autorización de la propia sesión. Si el vendedor no tiene `venta.bajo_margen`, la web bloquea y ofrece guardar la venta como cotización; un ADMIN la convierte en venta desde su sesión, con motivo. No hay PIN de admin en el mostrador (D-06 sigue pendiente) |
| MW-7 | Pantalla de compra | Se ofrece con `compra.crear`, `compra.registrar_costo` y `compra.confirmar`, que son los permisos que exige la API (IC-4). La vista previa y el costo real guardado se muestran con `producto.ver_costo` o `compra.registrar_costo` (C-7, resuelta el 2026-11-22) |
| MW-8 | Precio de venta | Se aprueba desde la edición del producto con `precio.editar` (F13). El margen mínimo propio se escribe en porcentaje y viaja como tasa con 4 decimales |
| MW-9 | Cotización imprimible | La vista imprimible la arma la web con los datos de `GET /cotizaciones/:id` y CSS de impresión. No usa el HTML de `/cotizaciones/:id/imprimir` |
| MW-10 | Total en pantalla | La venta muestra un total estimado (precio × cantidad) mientras se arma. El total que vale, con descuentos e impuestos, es el de la respuesta de la API |
| MW-11 | Historial de impuestos y tipo de cambio | **Impuestos: resuelto el 2026-11-22.** IVA e IT están en `tax_rule` (migración 0019, ADR-015), versionados con vigencia: un cambio es una vigencia nueva, desde ya o programada, nunca en el pasado. Hay a lo sumo un cambio programado y se anula con motivo antes de que empiece; la base no deja editar ni borrar una vigencia. El fin de una vigencia es el comienzo de la siguiente (no se guarda `valid_to`). Cada venta y cotización congela la tasa vigente en su instante; una cotización convertida da una venta con la tasa del momento de la venta. No se congela el id de la regla en la línea, solo la tasa. **Tipo de cambio:** sigue en `organization_setting`, con el historial en la auditoría |
| MW-12 | Tipo de cambio | Solo de referencia: bolivianos por 1 USD, 4 decimales, con `tipo_cambio.gestionar`. Ningún cálculo lo usa todavía (las compras son en BOB, decisión 25) |
| MW-13 | Caja del día | El reporte es de solo lectura; el cierre se registra aparte (MW-14). El día es el de Bolivia por la fecha de la venta. Una venta anulada se lista, pero no suma. Desde la migración 0020, cada devolución guarda su forma de reintegro y solo las de efectivo se restan del efectivo esperado; las devoluciones anteriores quedaron en efectivo (respuesta del responsable, 2026-11-22). `reporte.ver` es de organización: permite ver cualquier sucursal activa |
| MW-14 | Cierre de caja | `POST /caja/cierres` con `caja.cerrar` (permiso nuevo, de sucursal, solo ADMIN por defecto; respuesta del responsable, 2026-11-22). La API calcula el esperado y guarda lo contado, la diferencia (contado menos esperado) y la caja por forma de pago. Con diferencia, el motivo es obligatorio; sin diferencia, opcional. Un día se cierra una vez por sucursal; corregir es otro cierre que apunta al vigente, siempre con motivo. El cierre es inmutable (trigger y REVOKE). Se puede cerrar un día pasado, no uno futuro. Cerrar no bloquea ventas: el reporte avisa si el esperado cambió después del cierre |
| MW-15 | Importador: aplicación | Sin endpoints (respuesta del responsable, 2026-11-22). La sucursal del lote la decide quien llama (Q-1). Un código interno que ya existe: la fila no crea producto ni stock (advertencia). Sin código interno, un OEM o código de proveedor que ya existe crea un producto nuevo con SKU generado y queda como posible duplicado (Q-3, propuesta pendiente). Sin unidad (Q-8). Los vehículos compatibles no se importan (P-1). Marcas y categorías nuevas: se aceptan al aplicar y piden `marca.gestionar` o `categoria.gestionar`. Ubicaciones nuevas (Q-7, texto plano): el lote en seco las lista y aplicar exige aceptarlas, sin pedir `ubicacion.gestionar` (la compra tampoco lo pide). Una sola auditoría por lote (`import.applied`); los productos del lote no dejan `product.created` |
| MW-16 | Importador: validación | Moneda solo BOB; vacía es error. Cantidad: entero de 0 o más; vacía es error. Costo mayor que 0 después de redondear a 4 decimales. Una fila es de ejemplo si algún código empieza con EJEMPLO. Un código sin letras ni números es error |
| MW-17 | Importador: endpoints | Pedidos por el responsable el 2026-11-23; reemplazan el «sin endpoints» de MW-15. `POST /importaciones` recibe el archivo crudo (CSV o xlsx), con un parser de 20 MB solo en esa ruta. Sin `branchId`, el lote va a la sucursal central (Q-1). Aceptar ubicaciones nuevas es un paso propio y queda guardado en el lote; aplicar exige que estén todas aceptadas. Todo pide `importacion.ejecutar`. Auditoría: `import.uploaded`, `import.locations_accepted`, `import.applied` e `import.reverted`. El total valorizado (`totalCost`) solo viaja con `producto.ver_costo` |
| MW-18 | Importador: reversión | `importacion.revertir`, de organización y solo ADMIN (Q-6, respuesta del responsable del 2026-11-23). Anula cada stock inicial con un movimiento `CANCELLATION`, nunca borra. Los productos quedan `DISCONTINUED` y el lote, `REVERTED`, con motivo obligatorio. Se rechaza si algún producto del lote tuvo otro movimiento. Las marcas, categorías y ubicaciones creadas quedan |
| MW-19 | Importador: aplicación por bloques | Pedido por el responsable el 2026-11-23: menos de 3 minutos para 50.000 filas. Bloques de 1.000 filas dentro de la misma transacción, sin segundo plano: el lote sigue siendo todo o nada. El stock inicial en bloque (`recordInitialStock`) solo acepta productos sin historia en la sucursal (409 `INITIAL_STOCK_NOT_NEW`). El saldo lo sigue llevando el trigger del kardex. Medido: 94,3 s para 50.000 filas (antes 2.612,7 s). La reversión sigue siendo fila por fila (informe `docs/informes/importador-bloques.md`) |
| MW-20 | Importador: aplicación en segundo plano | Pedido por el responsable el 2026-11-24. `POST /importaciones/:id/aplicar` responde 202 con el trabajo (`import_apply_job`, migración 0024), y `GET /importaciones/:id/aplicacion` da estado y progreso. Lo que el lote no cumple sigue siendo 409 en el acto, por un ensayo previo. Hay un solo trabajo en curso por lote (índice único parcial). `SUCCEEDED` se escribe en la transacción de la aplicación. **Supone una sola instancia de la API:** un trabajo en curso que no corre en este proceso se da por interrumpido. La reversión sigue síncrona: con 50.000 filas tardó 413,2 s (informe `docs/informes/importador-segundo-plano.md`) |
| MW-21 | Importador: reversión en segundo plano | Pedido por el responsable el 2026-11-25. `POST /importaciones/:id/revertir` responde 202 con el trabajo, y `GET /importaciones/:id/reversion` (`importacion.revertir`) da estado y progreso. Usa la misma tabla que la aplicación, con la columna `kind` (`APPLY` o `REVERT`, migración 0025): hay un solo trabajo en curso por lote, de cualquier tipo. Lo que impide revertir sigue siendo 409 en el acto, por un ensayo previo que **no toma cerrojos**; la reversión real toma el del lote y el de costo de cada producto, y una venta que llegue entre el ensayo y el trabajo lo deja `FAILED` con `IMPORT_REVERT_BLOCKED`, sin anular nada. `SUCCEEDED` se escribe en la transacción de la reversión. **Supone una sola instancia de la API**, como MW-20. La pantalla no retoma una reversión en curso al volver a abrirse (informe `docs/informes/reversion-y-pr.md`) |

### Contradicciones abiertas de este trabajo

| # | Qué choca | Con qué | Qué falta |
|---|---|---|---|
| ~~C-7~~ | **Resuelta el 2026-11-22 según `CLAUDE.md` §4.** El pedido del 2026-11-21 mostraba el costo real de la compra solo con `producto.ver_costo` | `CLAUDE.md` §4: `compra.registrar_costo` ve la vista previa del costo real de esa compra | Nada. `POST /compras` y `GET /compras/:id` muestran los costos con cualquiera de los dos permisos (`@SensitiveFields` acepta una lista); el stock y el kardex siguen pidiendo `producto.ver_costo`. La web usa `canSeePurchaseCost`. Mutaciones M-C7 y W-05 |

## Preparación de la demo y del CI: supuestos del responsable (2026-11-26)

Decisiones de la rama `demo/preparacion` (informe en `docs/informes/preparacion-demo.md`) donde los documentos no decían nada. Todas son [SUPUESTO del responsable, 2026-11-26] hasta que el dueño o el responsable las confirmen. Se numeran PD-n.

| N.º | Tema | Decisión | Por qué |
|---|---|---|---|
| PD-1 | Plazo para abrir una conexión a la base | El pool de la API espera hasta 15 s por una conexión nueva; el chequeo de salud sigue respondiendo "down" a los 2 s con su propio temporizador. Antes los dos usaban 2 s | En el ensayo de la demo, un checkpoint de PostgreSQL en una PC con disco lento demoró la apertura de conexiones y el importador respondió 500 con el Excel de la plantilla. Test `database.module.test.ts` y mutación DB-01 |
| PD-2 | Arranque de la base en Docker Compose | El chequeo de salud de `db` tiene `start_period: 300s` (con `start_interval: 5s`): durante el primer arranque los fallos no cuentan | En un clon limpio, el primer `docker compose up` dejÃ³ `db` como no sana: la inicializaciÃ³n del volumen tardÃ³ mÃ¡s de los 100 s que daban `interval` por `retries`, y `migrate` no arrancÃ³ |
| PD-3 | Tests que dependen del tiempo | Los tests de trabajos del importador esperan hasta 60 s por un plazo con fecha lÃ­mite (`JOB_WAIT_MS`), no por un nÃºmero de vueltas; el plazo por test de integraciÃ³n sube de 30 s a 120 s; el test de tiempos del login compara 31 pares en vez de 15 | `import-revert-job` y `auth.int` fallaron de forma intermitente con la mÃ¡quina cargada: la espera por vueltas dependÃ­a de la velocidad de la PC, y con 15 pares la mediana quedaba a merced de la carga |
| PD-4 | Plazos del CI | Cada job tiene `timeout-minutes`: calidad 20, integraciÃ³n 45, E2E 30, rendimiento 25 (secretos y dependencias ya tenÃ­an 10). La integraciÃ³n corre con `SISREP_TEST_DB_STARTUP_MS=300000`. Las mutaciones no corren en el CI de cada PR; la propuesta (un job nocturno repartido por suites) estÃ¡ en el informe | Sin tope, un cuelgue gasta las 6 h por defecto de GitHub. Los topes salen de lo medido en local con margen; 300 s cubren varios PostgreSQL arrancando a la vez en el runner |
| PD-5 | Resumen de un lote con errores | En el resumen, una cantidad o un costo ilegible cuenta como 0: unidades y total valorizado suman solo lo legible. Antes, una cantidad como Â«2,5Â» hacÃ­a responder 500 a la validaciÃ³n de todo el archivo | El lote con errores no se puede aplicar; el resumen solo informa, y cada fila ilegible ya tiene su incidencia en el reporte. Test en `import-batch.int.test.ts` y mutaciÃ³n C-M22 |
| PD-6 | Llaves en la demostraciÃ³n | El arranque rÃ¡pido fija las llaves del 2FA y de los tokens en `.env` antes de levantar, con los generadores dentro de la imagen de la API (no hace falta Node). La recuperaciÃ³n documentada es `reset-mfa` mÃ¡s `reset-password` | En el ensayo, un reinicio de la API sin llaves dejÃ³ al admin sin poder entrar (Â«El secreto se cifrÃ³ con una llave que ya no estÃ¡ configuradaÂ»), y `reset-mfa` solo no alcanzaba: el 2FA se enrola en la sesiÃ³n que cambia la contraseÃ±a temporal |
| PD-7 | OrganizaciÃ³n del seed de demostraciÃ³n | `seed:demo` crea su propia organizaciÃ³n, Â«Repuestos Demo (piloto)Â», con una sola sucursal central. Se niega si la base ya tiene otra organizaciÃ³n, incluida la del seed de desarrollo: los dos no conviven en una base | El pedido era una sola sucursal central; mezclar las tres sucursales del seed de desarrollo confundirÃ­a la demostraciÃ³n |
| PD-8 | ContraseÃ±as de los usuarios de demostraciÃ³n | Una contraseÃ±a temporal para `admin` y `vendedor`, generada en cada corrida (o tomada de `SEED_DEMO_PASSWORD`), mostrada una sola vez y con cambio obligatorio al entrar. Ninguna queda escrita en el repositorio | El pedido decÃ­a Â«contraseÃ±as temporales documentadasÂ»; se documenta cÃ³mo se obtienen, no su valor, por la regla de no dejar contraseÃ±as literales |
| PD-9 | Precios de los productos de demostraciÃ³n | Precio = el que deja el margen mÃ­nimo de su categorÃ­a (o el global) mÃ¡s 8 puntos, con IVA mÃ¡s IT del 16 % y redondeado hacia arriba al boliviano | Precios vendibles que no disparan la alerta de margen en la demostraciÃ³n, salvo cuando el guion la provoca con una compra con flete |
| PD-10 | Equivalencias del seed | Se insertan directo en `product_equivalence`, sin servicio, con el orden canÃ³nico del par y `on conflict do nothing` | No hay API de equivalencias todavÃ­a; el resto del seed usa los servicios reales (productos, stock inicial, precios, mÃ¡rgenes) |
| PD-11 | CÃ³digos OEM y de proveedor de la demostraciÃ³n | Son ilustrativos: tienen el formato de cÃ³digos reales del rubro, pero no se verificaron contra catÃ¡logos | Solo sirven para mostrar la bÃºsqueda multicÃ³digo; no deben tomarse como datos de catÃ¡logo |
| PD-12 | Autor de una venta convertida desde una cotizaciÃ³n | La venta queda a nombre de quien armÃ³ la cotizaciÃ³n (`seller_user_id`). Quien la convierte queda como sesiÃ³n (`session_user_id`) y, si la venta estÃ¡ bajo el margen, como autorizador (`authorized_by_user_id`). Vale tambiÃ©n si la cotizaciÃ³n se convierte en otra sucursal del mismo usuario | D-06: Â«cada venta queda a su nombre, nunca al de quien abriÃ³ la sesiÃ³nÂ». En la demo, la venta autorizada por el admin aparecÃ­a como del admin. Tests en `sales.service.test.ts` y mutaciones B-M22 y B-M23 |
| PD-13 | Pantalla Â«Anular o devolverÂ» | La venta se busca por su nÃºmero (`GET /ventas?numero=`, con `venta.crear` en su sucursal, como verla por id). La pantalla pide `venta.crear` y ademÃ¡s `venta.anular` o `venta.devolver`, y muestra solo el formulario que el permiso permite. La devoluciÃ³n es de una lÃ­nea por vez: repone en la sucursal de la venta y en la ubicaciÃ³n de esa lÃ­nea, con forma de reintegro (por defecto, la del pago) y motivo. Anular pide motivo y una confirmaciÃ³n; una venta con devoluciones ya no se anula (regla de la API) | La API ya tenÃ­a las dos operaciones y solo faltaba la pantalla (demo del piloto). Devolver de a una lÃ­nea evita enviar ubicaciones distintas en un solo pedido, que la API no admite. Tests de pantalla, E2E con axe y mutaciones W-41 a W-43 y B-M24 |
| PD-14 | Hoja Compatibilidad del importador | **[SUPUESTO autorizado por el responsable el 2026-11-26, sin confirmaciÃ³n del dueÃ±o: decisiÃ³n 26 y pregunta 7 de la demo.]** Cada fila asigna un vehÃ­culo (marca, modelo, aÃ±o desde y aÃ±o hasta; sin Â«hastaÂ», un solo aÃ±o) a un producto del archivo, por su cÃ³digo interno, OEM o de proveedor. CÃ³digo inexistente o que tienen varios productos (Q-2), vehÃ­culo incompleto, aÃ±os fuera de 1900-2100 o al revÃ©s, y la fila de ejemplo: error de la hoja. El rango de aÃ±os es la `generation` del vehÃ­culo. Los vehÃ­culos que no existen se listan y **aplicar exige aceptarlos**, como las marcas: esto reemplaza a Q-4 (Â«no crea vehÃ­culosÂ»), que dejaba la hoja sin efecto porque no hay otra forma de crearlos. Solo se vinculan los productos que crea el lote; un producto que ya existe recibe una advertencia. La columna Â«VehÃ­culos compatiblesÂ» de Productos sigue sin importarse | El responsable pidiÃ³ importar marca, modelo y aÃ±o desde la plantilla. MigraciÃ³n 0026 (`new_vehicles`), tests unitarios y de integraciÃ³n, mutaciones C-M23 a C-M25 |
| PD-15 | VehÃ­culo dentro del texto de bÃºsqueda | **[SUPUESTO, como PD-14.]** Sin un vehÃ­culo elegido, el buscador busca un modelo conocido entero dentro del texto (sin mayÃºsculas, tildes ni signos); si hay varios, gana el mÃ¡s largo. Un nÃºmero de 4 cifras entre 1900 y 2099 es el aÃ±o. Se quitan del texto el modelo, las palabras de su marca y el aÃ±o; lo que queda se busca en el nombre. Solo salen productos compatibles con algÃºn rango de ese modelo que incluya el aÃ±o (sin aÃ±o, cualquier rango). La respuesta trae `detectedVehicle` y la pantalla lo dice | Â«corolla 2010 filtro aceiteÂ» no encontraba nada en la demo. Tests unitarios, de integraciÃ³n y de pantalla; mutaciones S-09 a S-11 |
| PD-16 | ImÃ¡genes de Docker de la API y de `migrate` | Una etapa instala solo dependencias de producciÃ³n; la imagen final copia esas dependencias y los `dist/`, sin `--chown`. El almacÃ©n de pnpm vive en una cachÃ© de BuildKit compartida (`sisrep-pnpm-store`) | La capa `COPY --chown` de todo `/app` tardaba 33 minutos en la PC del ensayo. Las imÃ¡genes bajan de 627 a 342 MB (API) y de 550 a 271 MB (`migrate`). MediciÃ³n en `docs/informes/post-demo.md` Â§1 |
| PD-17 | `TRUST_PROXY=hops:N` | AdemÃ¡s de `false` y las IP exactas, `TRUST_PROXY` acepta `hops:1` a `hops:3`: la API confÃ­a en los N proxies mÃ¡s cercanos sin mirar su IP. `true`, rangos, nombres y un nÃºmero suelto siguen rechazados. En Render, `hops:1` (su balanceador). **Solo donde la API no recibe trÃ¡fico que esquive ese proxy**: en Render, todo el trÃ¡fico de un servicio web pasa por el balanceador. ExcepciÃ³n a la regla de `ESTADO.md` (Â«nunca `true` ni rangosÂ»), que sigue valiendo para Compose y un VPS | Render no publica la IP de su balanceador: no hay IP exacta que poner. N se confirma en el primer despliegue (`docs/despliegue.md`). Test con Fastify: `trust-hops.test.ts` |
| PD-18 | Roles en una base administrada | `pnpm db:bootstrap` (`packages/db/src/bootstrap.ts`) crea o actualiza `app_owner` y `app_rw` con un usuario que puede crear roles y es dueÃ±o de la base, sin ser superusuario. Sin contraseÃ±a, `app_owner` es NOLOGIN, y las migraciones entran con `DATABASE_ADMIN_URL` y pasan a `app_owner` (`options=-c role=app_owner`). Sin `DATABASE_URL`, la API y los comandos arman la de `app_rw` con `DATABASE_ADMIN_URL` y `APP_RW_PASSWORD`. **Riesgo aceptado:** en Render, el entorno de la API contiene la URL del administrador de la base, porque el pre-despliegue la necesita y comparte las variables del servicio | Render crea un solo usuario y no corre `infra/postgres/init`. Sin esto, las migraciones fallan (piden `app_owner` y `app_rw`). Sirve tambiÃ©n para desarrollar con una base remota. Test de integraciÃ³n que simula esa base (`bootstrap.int.test.ts`): pendiente de CI |
| PD-19 | Un solo origen en Render | La API, construida desde `apps/api/Dockerfile`, sirve tambiÃ©n la web compilada cuando hay `WEB_ROOT` (`@fastify/static` 10.1.11): `index.html` para las rutas de la web, `assets/` con cachÃ© de un aÃ±o, y `/api` y `/health` nunca caen en la web. Un solo servicio web pÃºblico. En docker-compose no se fija `WEB_ROOT` y sigue Caddy | La cookie `__Secure-sisrep_rt` (`SameSite=Strict`) y el chequeo de origen de `/auth` funcionan sin CORS ni proxy, con un solo salto hasta la API. Tests unitarios (`serve-web.test.ts`, `app.test.ts`); el E2E en producciÃ³n (`single-origin.spec.ts`) y la imagen, pendientes de CI |
| PD-20 | IntegraciÃ³n y E2E en el CI | El CI corre la integraciÃ³n en serie, como la regresiÃ³n local (un archivo y un PostgreSQL por vez), repartida en cuatro jobs paralelos (la base y la API en tres partes, `--shard`). Agrega un E2E con la API sirviendo la web en producciÃ³n y un job que construye la imagen de Render. Todos con tope de tiempo | Con archivos en paralelo dentro de un job hubo tests intermitentes; en serie es lo que se corre antes de cada entrega. La imagen no se puede construir en la PC de desarrollo (sin Docker) |
| PD-21 | Suites de Testcontainers sin Docker | Si no hay Docker, las configuraciones de integraciÃ³n y de rendimiento no incluyen ningÃºn archivo: no fallan y avisan quÃ© omitieron y por quÃ©. Hay Docker con `SISREP_DOCKER=on`, en el CI, con `DOCKER_HOST` o, en Linux y Mac, si existe su socket. En Windows, solo con `SISREP_DOCKER=on`, porque abrir la tuberÃ­a de Docker ya es conectarse a Ã©l. Las mutaciones de esas suites quedan Â«OMITIDA (sin Docker)Â» en lugar de Â«sobreviveÂ» | Desarrollo sin Docker (pedido del responsable, 2026-11-28). Test: `docker-status.test.ts` |
| PD-22 | Mutaciones de integraciÃ³n de noche | Las mutaciones que se juzgan con suites de Testcontainers (unas 140) corren en `.github/workflows/mutaciones-nocturnas.yml`, todas las noches a las 03:00 de Bolivia y a mano. Hay un job por suite, `max-parallel: 5` y 180 minutos de tope. Cada mutaciÃ³n cae en el job de su primera suite de integraciÃ³n (`--suite`), asÃ­ ninguna corre dos veces. La lista sale del script (`--list-integration-suites`), no de una lista escrita a mano. Un ID o una suite que no existen son un error, no una corrida vacÃ­a. `SISREP_DOCKER=on`: ninguna queda omitida | No corrÃ­an en ningÃºn job: en el CI de cada PR tardarÃ­an horas. Test: `mutation-select.test.ts`. GitHub solo dispara los `schedule` de la rama por defecto: corre de noche reciÃ©n cuando el workflow estÃ¡ en `main` |

## Preguntas abiertas (2026-11-14)

| # | Pregunta | Para quién | Qué bloquea |
|---|---|---|---|
| P-1 | **Compatibilidad de vehículos:** el dueño dijo que la información existe, pero también que no hay registros. ¿Dónde está? ¿En papel, en la cabeza de los vendedores, en catálogos del proveedor? | Dueño | El diseño del importador de compatibilidades y si la búsqueda por vehículo entra al piloto con datos |
| P-2 | ¿Cuántas sucursales abren en el piloto? | Dueño | El alcance de las transferencias, el seed, la capacitación y el despliegue |
| P-3 | Con un solo ADMIN, ¿quién crea los usuarios? ¿Solo el ADMIN? ¿Hace falta delegarlo? | Dueño | El runbook del ADMIN único y la carga inicial de usuarios |
| P-4 | Un ejemplo real de una compra con costos de importación: factura, flete, aduana y otros, con montos y cómo se reparten hoy | Dueño | La puerta del HITO 5 (prorrateo con un caso real) |
| P-5 | ¿El contador valida el IVA del 13 % y el IT del 3 %, y el modelo de crédito fiscal de esta página? | Contador | La puerta del HITO 6 |
| ~~P-6~~ | **Cerrada el 2026-11-15 por la decisión 25: las compras y su reparto van en BOB.** Pregunta original: en el piloto mínimo, que deja fuera el USD, ¿las compras guardan la moneda original y el tipo de cambio de cada compra? Si los costos de importación vienen en dólares y solo se guarda el importe en bolivianos, el costo real no se puede revisar después, y la etapa 2 no puede reconstruir los registros en USD del pasado. La plantilla de Excel ya pide la moneda del costo (BOB o USD) | Dueño, y el contador para el tipo de cambio | El esquema de compras del HITO 5 (columnas `currency` y tipo de cambio congelado) y la puerta del HITO 5 |


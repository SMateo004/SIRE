# Decisiones del piloto

Valores por defecto para poder avanzar. **Todos son [SUPUESTO]** hasta que el dueño o el contador los confirmen en la columna vacía.

| # | Tema | Valor por defecto [SUPUESTO] | Pendiente de | Confirmación |
|---|---|---|---|---|
| 1 | Tienda piloto | La central, si vende al público | Dueño | |
| 2 | Identificación del vendedor | **El PIN entra al piloto** (PC compartida): la venta se confirma con el PIN y queda a nombre de quien lo puso | Dueño | |
| 3 | Crédito | Fuera del piloto | Dueño | |
| 4 | Cierre de caja | **Mínimo:** ventas del día por método de pago y moneda, efectivo contado a mano y diferencia visible | Dueño | |
| 5 | Cotizaciones | **Mínimas:** imprimibles, sin reservar stock y convertibles en venta | Dueño | |
| 6 | Moneda | **BOB y USD**, con tipo de cambio configurable | Dueño | |
| 7 | Costos de importación | Lista de conceptos editable; reparto **por valor** como defecto | Dueño y contador | |
| 8 | Valoración del inventario | Costo promedio ponderado | Dueño y contador | |
| 9 | Margen mínimo | Global con excepciones: producto > categoría > global | Dueño | |
| 10 | Venta bajo margen | Autorización por **permiso que asigna el admin**, con motivo y auditoría | Dueño | |
| 11 | Cargas tributarias | Versionadas y configurables, con compra con factura y crédito fiscal (ver abajo) | Contador | |

**Preguntas abiertas de la decisión 6:** ¿se cobra en dólares o solo se muestra el equivalente? ¿Quién fija el tipo de cambio?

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
| `docs/ruta-urgente.md` DP-2 y DP-3 | El PIN vuelve al piloto; cierre de caja y cotizaciones mínimos entran |
| `docs/adr/004` | Se define si se cobra en USD |

## Reestimación

Días-persona de una persona senior con Claude Code, con tests y revisión, sobre `docs/ruta-urgente.md` §6. Trabajo pendiente desde hoy. Las estimaciones no están medidas.

| Hito | Base | Cambios | Días-persona |
|---|---|---|---|
| 2 | 0B.6 y 0B.7 recortados 5–6,5; 0B.9 1,25–1,5; TLS 0,5–0,75; 0B.10 1,25–2,25; purga 0,25–0,5; llaves 0,5–0,75; 0B.11 1–1,5; cierre de los PR 0,5–1 | **PIN y estaciones 1,5–2,5** | 11,75 – 17,25 |
| 3 | Sistema de diseño y cascarón | — | 9 – 15 |
| 4 | Catálogo y buscador | Importador con lote reversible: 4–6,5 en vez de 2–3 | 20 – 32,5 |
| 5 | Inventario y compras | Conceptos de costo editables 0,5–1 | 15,5 – 23,5 |
| 6 | Precios y venta 13,5–23,5 | **Impuestos con crédito fiscal 1–2; doble moneda en venta y cobro 1,5–3; cierre de caja mínimo 2–4; cotizaciones mínimas 2–3,5; plantillas de impresión 1–2** | 21 – 38 |
| 7 | Puesta en marcha | No incluye la prueba de penetración externa | 15 – 31,5 |
| **Total** | | | **92 – 158** |

### Calendario con 12 horas semanales de una sola persona

Supuestos: 8 horas por día-persona. De ese total, 8,5 a 20,5 días-persona no se delegan (datos del dueño, capacitación, piloto y reuniones). En el resto (83,75 a 137,25), la revisión humana es entre el 25 % y el 50 % de las horas [SUPUESTO, sin medir].

| Concepto | Horas, extremo bajo | Horas, extremo alto |
|---|---|---|
| Trabajo que no se delega | 68 | 164 |
| **Revisión humana** del desarrollo | 167,5 | 549 |
| **Escritura** del desarrollo (la hace el agente) | 502,5 | 549 |

| Escenario, con 12 horas por semana | Semanas | Meses |
|---|---|---|
| **La persona solo revisa y hace lo no delegable** | **19,6 – 59,4** | **4,5 – 13,7** |
| La persona también escribe todo | 61,5 – 105,2 | 14,2 – 24,3 |

No incluye esperas externas: datos del dueño, respuesta del contador, cotización y ejecución de la prueba externa. La escritura del agente no consume esas 12 horas, pero no está medida a esta escala.

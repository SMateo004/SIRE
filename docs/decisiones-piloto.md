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
| 8 | Valoración del inventario | Costo promedio ponderado | Dueño y contador | |
| 9 | Margen mínimo | Global con excepciones: producto > categoría > global | Dueño | |
| 10 | Venta bajo margen | Autorización por **permiso que asigna el admin**, con motivo y auditoría | Dueño | |
| 11 | Cargas tributarias | Versionadas y configurables, con compra con factura y crédito fiscal (ver abajo) | Contador | **[DUEÑO, 2026-11-14]** IVA 13 % e IT 3 %, editables. Falta la validación del contador |
| 12 | Catálogo inicial | — | Dueño | **[DUEÑO, 2026-11-14]** El catálogo empieza vacío y se carga por Excel |
| 13 | SKU | — | Dueño | **[DUEÑO, 2026-11-14]** Si el producto no trae SKU, lo genera el sistema |
| 14 | Códigos del producto | — | Dueño | **[DUEÑO, 2026-11-14]** Hay un código propio y el código OEM del proveedor |
| 15 | Búsqueda sin coincidencia exacta | — | Dueño | **[DUEÑO, 2026-11-14]** Se muestran productos parecidos cuando no hay exactos |
| 16 | Ubicaciones | — | Dueño | **[DUEÑO, 2026-11-14]** Configurables; un producto está en un solo lugar |
| 17 | Infraestructura de la tienda | — | Dueño | **[DUEÑO, 2026-11-14]** Internet estable y PC; lector de código de barras en el futuro |
| 18 | CRM | — | Dueño | **[DUEÑO, 2026-11-14]** El CRM es importante, con código de cliente |

**Preguntas abiertas de la decisión 6:** ¿se cobra en dólares o solo se muestra el equivalente? ¿Quién fija el tipo de cambio?

**Respuesta parcial (2026-11-14):** el cobro principal es en bolivianos, los registros se llevan también en dólares y el tipo de cambio es diario y editable. Sigue sin respuesta si se acepta un pago en dólares y quién edita el tipo de cambio [SUPUESTO: el admin].

## Decisiones del responsable del proyecto, pendientes de confirmación del dueño (2026-11-14)

| # | Tema | Decisión | Confirmación del dueño |
|---|---|---|---|
| R-1 | 2FA, app móvil y segundo ADMIN | Se mantiene el 2FA del único ADMIN. La app móvil y el segundo ADMIN pasan a la fase 2 | |
| R-2 | CRM en el piloto | CRM mínimo: código de cliente, ficha e historial de ventas. Los recordatorios pasan a la fase 2 | |
| R-3 | Venta bajo el margen mínimo | Se construye completa, con un interruptor del ADMIN que viene **desactivado** por defecto | |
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
| `docs/ruta-urgente.md` DP-2 y DP-3 | El PIN vuelve al piloto; cierre de caja y cotizaciones mínimos entran |
| `docs/adr/004` | Se define si se cobra en USD |

## Reestimación anterior (2026-11-08, reemplazada por la de 2026-11-14)

Queda como registro. Días-persona de una persona senior con Claude Code, con tests y revisión, sobre `docs/ruta-urgente.md` §6. Trabajo pendiente desde esa fecha. Las estimaciones no están medidas.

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

## Reestimación del piloto (2026-11-14)

Días-persona (dp) de una persona con Claude Code, con tests y revisión. Solo trabajo pendiente desde hoy. Incluye transferencias, CRM mínimo, ubicaciones configurables, venta bajo margen con interruptor, cotizaciones y cierre de caja.

**Cómo se calculó:**

- **Base:** las estimaciones sin factor de esta página y de `docs/plan-0b6-y-staging.md`, menos lo ya fusionado (0B.3b a 0B.6, el esquema del catálogo con su benchmark en #28 y los bloques 1 a 10b del cascarón).
- **Factores medidos en el cascarón** (`docs/plan-detallado-0b6-y-cascaron.md`): **1,4 central** y **1,6 techo** para el desarrollo, y **3** para las tareas de corrección.
- **[SUPUESTO] Los factores se aplican a días:** se midieron en líneas revisables, no en tiempo. Aquí se aplican a días suponiendo que el tiempo crece como las líneas.
- **[SUPUESTO] Lo no delegable va sin factor:** datos del dueño, capacitación, piloto, reuniones y la prueba con lector de pantalla no son código, así que no se les aplica ninguno. Si se les aplicara 1,4 y 1,6, el total subiría 3,6 a 12,6 dp.
- **El rango:** va del extremo bajo × 1,4 al extremo alto × 1,6. El resultado no se ajustó.

### Desarrollo por hito

| Hito | Qué queda | Base (dp) | Central ×1,4 | Techo ×1,6 |
|---|---|---|---|---|
| 2 | Respaldo de las llaves del 2FA 0,5–0,75; TLS del staging privado 0,5–0,75; nivel 2 (cabeceras, respaldos con restauración, purga, ZAP) 3,25–5; PIN y estaciones (decisión 2) 1,5–2,5 | 5,75 – 9 | 8,05 – 12,6 | 14,4 |
| 3 | Bloque 11 sin las correcciones (topes de W-31, W-32, W-33, W-37 y W-39) 1,5; pantallas de usuarios, roles y configuración 1,5–2,5; visor de auditoría 0,5–1; atajos del POS 0,5–1 [SUPUESTO: el cascarón no cubre estas pantallas] | 4 – 6 | 5,6 – 8,4 | 9,6 |
| 4 | Base 20–32,5, menos benchmark y seed hechos en #28 1,5–3 [SUPUESTO]; SKU generado si falta 0,25–0,5; productos parecidos sin coincidencia exacta 0,5–1 | 19,25 – 31 | 26,95 – 43,4 | 49,6 |
| 5 | Base 15,5–23,5; transferencias 3–4; permisos de transferencia para Vendedor y Almacenista 0,25–0,5; ubicaciones sucursal → zona → estante → nivel configurables 1–1,5; método de reparto configurable 0,5–1; tipo de cambio diario con historial 0,25–0,5 | 20,5 – 31 | 28,7 – 43,4 | 49,6 |
| 6 | Base 21–38, que ya incluye cotizaciones 2–3,5, cierre de caja 2–4, doble moneda 1,5–3, impuestos con crédito fiscal 1–2 y plantillas 1–2; CRM mínimo 2–3,5; interruptor de venta bajo margen 0,25–0,5 | 23,25 – 42 | 32,55 – 58,8 | 67,2 |
| 7 | Base 15–31,5 menos lo no delegable (8,5–20,5) | 6,5 – 11 | 9,1 – 15,4 | 17,6 |
| **Desarrollo** | | **79,25 – 130** | **110,95 – 182** | **208** |

### Correcciones, con factor 3

| Tarea | Base (tope) | ×3 |
|---|---|---|
| W-34, desplazamiento de fondo con el diálogo abierto | 0,25 | 0,75 |
| W-35, Atrás después de iniciar sesión | 0,25 | 0,75 |
| **Correcciones** | **0,5** | **1,5** |

Solo están las correcciones ya conocidas. Las que aparezcan después no están estimadas.

### No delegable, sin factor

Datos del dueño 3–10, capacitación 0,5–1,5, piloto 3–5, reuniones 2–4 y la prueba con lector de pantalla (W-36) 0,5: **9 – 21 dp**.

### Total

| | Bajo | Central alto | Techo |
|---|---|---|---|
| Desarrollo | 110,95 | 182 | 208 |
| Correcciones | 1,5 | 1,5 | 1,5 |
| No delegable | 9 | 21 | 21 |
| **Total (dp)** | **121,45** | **204,5** | **230,5** |

**Total: 121,45 – 230,5 dp** (central: 121,45 – 204,5). La reestimación del 2026-11-08 daba 92 – 158 dp.

### Calendario con 12 horas semanales de una sola persona

Supuestos: 8 horas por dp y 4,33 semanas por mes. La revisión humana ocupa el 25 % de las horas de desarrollo en el extremo bajo y el 50 % en los altos [SUPUESTO, sin medir]. La escritura es el resto: la hace el agente y no consume las 12 horas, salvo en el segundo escenario. Las horas de desarrollo incluyen las correcciones.

| Concepto, en horas | Bajo | Central alto | Techo |
|---|---|---|---|
| Desarrollo (factor aplicado + correcciones) | 899,6 | 1.468 | 1.676 |
| **Revisión humana** | 224,9 | 734 | 838 |
| **Escritura** (la hace el agente) | 674,7 | 734 | 838 |
| Trabajo que no se delega | 72 | 168 | 168 |

| Escenario, con 12 horas por semana | Bajo | Central alto | Techo |
|---|---|---|---|
| **La persona solo revisa y hace lo no delegable** | 296,9 h: **24,7 semanas, 5,7 meses** | 902 h: **75,2 semanas, 17,4 meses** | 1.006 h: **83,8 semanas, 19,4 meses** |
| La persona también escribe todo | 971,6 h: 81 semanas, 18,7 meses | 1.636 h: 136,3 semanas, 31,5 meses | 1.844 h: 153,7 semanas, 35,5 meses |

No incluye esperas externas (datos del dueño, respuesta del contador, cotización y ejecución de la prueba externa) ni correcciones que todavía no se conocen. Tampoco suma lo que cambie con las preguntas abiertas, como más de una sucursal en el piloto o la carga de compatibilidades.

## Documentos que quedan contradichos (2026-11-14)

Revisé `CLAUDE.md`, `FLUJOS.md`, `PLAN.md`, `PLAN_DE_TRABAJO.md`, los ADR, `docs/ruta-urgente.md`, `docs/alcance-realista.md`, `docs/diseno-importador.md` y esta página contra las respuestas del dueño y las decisiones R-1 a R-5. **No se editó ningún documento:** esto es solo la lista. Los ADR aceptados no se editan; se reemplazan con un ADR nuevo.

### ADR aceptados

| ADR | Línea | Qué dice | Lo contradice | Qué hacer |
|---|---|---|---|---|
| 015, cargas y margen (aceptado con condición) | 8, 12-13, 45 | Una sola carga del 16 % y las lecturas A y B, con los casos de 156,25 y 145,00 Bs | Decisión 11: IVA 13 % e IT 3 %, editables | Lo reemplaza ADR-028 (propuesto), que ya separa las tasas y modela el crédito fiscal. Falta que el contador lo valide (P-5) |
| 004, dinero y moneda | 8, 31 | El USD es referencia, y un documento en USD es una compra o un costo adicional | Decisión 6, si "registros también en dólares" incluye ventas y pagos | ADR-032 propuesto, después de responder la pregunta pendiente de la decisión 6 |
| 016, ubicación única | 8 | "una sola zona de estante por sucursal" | R-4: sucursal → zona → estante → nivel | ADR-033 propuesto. La regla de un solo lugar por sucursal no cambia (decisión 16) |
| 006, autorización | 74 | `cliente.gestionar` es de una función de v1.1 | R-2: CRM mínimo en el piloto | ADR-034 propuesto |
| 018, estaciones y PIN | 25 | La autorización bajo margen con PIN siempre está disponible | R-3: interruptor del ADMIN, desactivado por defecto | Se resuelve editando ADR-029 (propuesto); ver abajo |

**ADR que se esperaban contradichos y no lo están:**

- **ADR-006 y los permisos de transferencia (R-5):** las líneas 62-63 ya dan `transferencia.solicitar` a Vendedor y Almacenista, y `enviar` y `recibir` a Almacenista. El código coincide: `DEFAULT_ROLE_PERMISSIONS` en `packages/shared/src/permissions.ts`. Ningún documento ni migración se los quitó. El único documento que saca las transferencias del piloto es `docs/ruta-urgente.md`, que sigue siendo una propuesta. En el código, que el almacenista solicite transferencias está marcado [SUPUESTO]; R-5 lo confirma cuando el dueño la acepte.
- **ADR-017, margen y precio (R-3):** trata del margen mínimo y de la aprobación de precios (F13), no de vender bajo el margen. El interruptor no lo contradice.

### ADR propuestos (se pueden editar)

| ADR | Línea | Qué dice | Lo contradice | Qué hacer |
|---|---|---|---|---|
| 029, autorización bajo margen por permiso | 21 | Autoriza quien tenga `venta.bajo_margen`, sin excepción del ADMIN | R-3 | Editarlo antes de aceptarlo: agregar el interruptor del ADMIN, desactivado por defecto. Con el interruptor apagado no se autoriza ninguna venta bajo margen, ni por permiso ni por PIN |
| 028, impuestos con crédito fiscal | 28 | IVA 13 % e IT 3 % como [SUPUESTO] | Nada: coincide con la decisión 11 | Marcar las tasas como confirmadas por el dueño; sigue pendiente el contador |
| 027, catálogo | 15, 31 | SKU generado "pendiente de confirmar"; si los parecidos se ocultan cuando hay 20 o más exactos | Nada: la decisión 13 lo confirma | Marcar el SKU generado como confirmado. El formato `SIS-0000001` sigue sin confirmar, y la decisión 15 no responde lo de los 20 exactos |

### Documentos que no son ADR

| Documento | Líneas | Qué dice | Lo contradice |
|---|---|---|---|
| `CLAUDE.md` §3 | 44 | Vender bajo margen requiere "rol o PIN de admin" | R-3 |
| `CLAUDE.md` §3 | 46-47 | IVA + IT, 16 % en total; la fórmula de la lectura A y su ejemplo de 156,25 Bs | Decisión 11 |
| `CLAUDE.md` §3 | 52 | USD "como referencia", por los costos de importación | Decisión 6 |
| `CLAUDE.md` §3 y §6 | 39, 103 | La ubicación es un código plano "pasillo/estante/nivel" | R-4 |
| `FLUJOS.md` | 47 (F2) | Ubicaciones "pasillo/estante/nivel" | R-4 |
| `FLUJOS.md` | 104 (F7.3), 185 (§7) | Lectura A del 16 %; "IVA + IT (16 % en total)"; "BOB con USD de referencia" | Decisiones 6 y 11 |
| `FLUJOS.md` | 106 (F7.4) | Autorización por "rol con `venta.bajo_margen` o PIN de admin" | R-3 |
| `FLUJOS.md` | 125 (F10) | "Clientes (CRM, v1.1 — definición pendiente)" | Decisión 18 y R-2 |
| `FLUJOS.md` | 151-152 (§3) | El cierre de caja y las cotizaciones no existen en ningún flujo | Decisiones 4 y 5 |
| `PLAN.md` | 22, 26 (§1) | Lectura A o B del 16 %; la pregunta sobre cotizaciones y cierre de caja | Decisiones 4, 5 y 11 (la pregunta ya tiene respuesta) |
| `PLAN.md` | 51, 53 (§2) | El MVP no trae cotizaciones, cierre de caja ni CRM; el CRM básico va en v1.1 | Decisiones 4, 5 y 18, y R-2 |
| `PLAN.md` | 137 (Fase 4) | Venta bajo margen con autorización de admin "rol o PIN" | R-3 |
| `PLAN_DE_TRABAJO.md` | 19, 30-31 | D-04: 16 % en total y lecturas A y B | Decisión 11 |
| `PLAN_DE_TRABAJO.md` | 40, 116 | La pregunta sobre cotizaciones y cierre de caja; autorización "rol o PIN de admin" | Decisiones 4 y 5, y R-3 |
| `docs/ruta-urgente.md` (propuesta) | 27, 45, 84, 97, 111, 113-114, 118, 134, 136, 138, 216, 231, 253, 256-261, 323 | Pospone transferencias, CRM, cotizaciones y cierre de caja; "no crear tablas de cliente ahora"; "en el piloto de una sucursal no hay transferencias" | Decisiones 4, 5 y 18, y R-2 y R-5 |
| `docs/ruta-urgente.md` (propuesta) | 109, 214, 243 | `tax_rule` "IVA + IT, 16 %"; base del 16 % con lectura A o B; "BOB + USD de referencia" | Decisiones 6 y 11 |
| `docs/alcance-realista.md` | 206 (§4.2) | El CRM pasa a v1.1 | R-2 |
| Esta página | 16 (decisión 10) | Autorización por permiso, sin interruptor | R-3 |

**Contradicciones más débiles, solo de redacción:** "almacén central" en `PLAN_DE_TRABAJO.md`:18, `PLAN.md`:31 y `FLUJOS.md`:185 sugiere que la central no vende, y la decisión 1 dice que sí vende. `docs/alcance-realista.md` (líneas 8 y 136) deja el lector USB dentro del MVP, y la decisión 17 lo deja para el futuro.

**Sin contradicciones:** `docs/diseno-importador.md`. Las decisiones 12 a 15 coinciden con los documentos actuales: el catálogo se carga por importador (D-01), ningún documento exige un SKU manual, hay código propio, OEM y de proveedor, y ADR-027 ya muestra coincidencias parciales.

### ADR nuevos propuestos

Son solo propuestas: ninguno está escrito ni aceptado.

| ADR propuesto | Qué reemplaza | Qué decide |
|---|---|---|
| ADR-032: moneda de cobro y de registro | ADR-004, líneas 8 y 31 | Se cobra en BOB. Ventas, compras y costos se registran también en USD con el tipo de cambio del día. El tipo de cambio es diario, editable y versionado por fecha, y cada documento congela el que usó. Antes de escribirlo hay que saber si se acepta un pago en dólares |
| ADR-033: ubicaciones jerárquicas | ADR-016, solo la definición de "zona"; el lugar único y EN_TRÁNSITO no cambian | Sucursal → zona → estante → nivel, configurables por el admin. Cada producto ocupa un solo lugar por sucursal, en el último nivel de la jerarquía [SUPUESTO: falta confirmar si un producto puede quedar en una zona o un estante sin nivel] |
| ADR-034: CRM mínimo en el piloto | ADR-006, línea 74, solo en lo que dice de `cliente.gestionar` | Código de cliente, ficha e historial de ventas en el piloto; los recordatorios van en la fase 2. El código de cliente es único por organización [SUPUESTO] |
| ADR-035: alcance del piloto | `docs/ruta-urgente.md` §2 (propuesta, no aceptada) y el ADR-026 que ese documento anunciaba y nunca se escribió | La central vende. Entran transferencias, cotizaciones impresas, cierre de caja diario y CRM mínimo. Pasan a la fase 2 la app móvil, el segundo ADMIN y los recordatorios |
| ADR-028 (ya propuesto) | ADR-015 | IVA 13 % e IT 3 % por separado, con crédito fiscal. Se acepta cuando el contador lo valide |
| ADR-029 (ya propuesto, a editar antes de aceptarlo) | `CLAUDE.md` §3, en la frase sobre la venta bajo margen, y ADR-018 línea 25 en ese punto | Agrega el interruptor del ADMIN, desactivado por defecto |

## Preguntas abiertas (2026-11-14)

| # | Pregunta | Para quién | Qué bloquea |
|---|---|---|---|
| P-1 | **Compatibilidad de vehículos:** el dueño dijo que la información existe, pero también que no hay registros. ¿Dónde está? ¿En papel, en la cabeza de los vendedores, en catálogos del proveedor? | Dueño | El diseño del importador de compatibilidades y si la búsqueda por vehículo entra al piloto con datos |
| P-2 | ¿Cuántas sucursales abren en el piloto? | Dueño | El alcance de las transferencias, el seed, la capacitación y el despliegue |
| P-3 | Con un solo ADMIN, ¿quién crea los usuarios? ¿Solo el ADMIN? ¿Hace falta delegarlo? | Dueño | El runbook del ADMIN único y la carga inicial de usuarios |
| P-4 | Un ejemplo real de una compra con costos de importación: factura, flete, aduana y otros, con montos y cómo se reparten hoy | Dueño | La puerta del HITO 5 (prorrateo con un caso real) |
| P-5 | ¿El contador valida el IVA del 13 % y el IT del 3 %, y el modelo de crédito fiscal de esta página? | Contador | La puerta del HITO 6 |


# ADR-028: Impuestos con crédito fiscal y fórmula de margen

- **Estado**: **Propuesto, pendiente de contador** (2026-11-08). No rige hasta que se acepte. Al aceptarse, reemplaza las partes de ADR-015 y de `CLAUDE.md` §3 que se listan abajo; ADR-015 no se edita.
- **Relacionado**: `docs/decisiones-piloto.md` (decisión 11 y "Modelo de impuestos"); ADR-004; ADR-015; ADR-017; `docs/prototipo/sesion-c-contador.md`

## Contexto

ADR-015 dejó como hipótesis la lectura A: `margen = (precio × (1 − cargas) − costo real) / precio`. Esa fórmula trata igual una compra con factura y una sin factura. Si el IVA de la compra da derecho a crédito fiscal, el costo de la compra con factura es menor y la lectura A subestima su margen. `docs/decisiones-piloto.md` adopta un modelo que distingue los dos casos y no usa las lecturas A ni B.

## Qué reemplaza

| Documento | Parte | Pasa a |
|---|---|---|
| ADR-015 | Decisión 1: columna `base` (`SALE` \| `COST`) | Columna `kind` (`IVA` \| `IT`), punto 2 |
| ADR-015 | Decisión 2: lectura A como hipótesis | Cálculo del punto 3 |
| ADR-015 | Decisión 4: contenido del snapshot | Se amplía en el punto 5 |
| ADR-015 | Decisión 5: casos numéricos de la puerta | Caso de prueba del punto 6 |
| ADR-015 | Consecuencias: pasar de A a B por configuración | Se elimina: cambiar la fórmula exige cambiar el servicio y sus tests |
| ADR-015 | Verificación: casos 156,25 y 145,00 Bs | Sección Verificación de este ADR |
| ADR-017 | Decisión 1: "fracción del precio según la fórmula de ADR-015" | La fórmula es la de este ADR |
| `CLAUDE.md` §3 | Fórmula de margen, ejemplo de lecturas A y B, definición de costo real | Diff propuesto, sin aplicar |

**Sigue vigente de ADR-015:** tasas versionadas y auditadas, nunca constantes (decisión 1, salvo `base`); un solo servicio calcula, `PricingService` (decisión 3); congelado por línea de venta (decisión 4); puerta del contador en el HITO 6 (decisión 5); dinero según ADR-004 (decisión 6).

## Decisión

1. **Cada compra lleva `has_invoice`** (conceptual `compra_con_factura`), obligatorio, sin valor por defecto. Lo carga quien tiene `compra.registrar_costo`.
2. **`tax_rule` cambia `base` por `kind`** (`IVA` | `IT`) [SUPUESTO]. Todas las reglas se aplican sobre el precio de venta, y `COST` solo existía para permitir la lectura B. `kind = IVA` es la tasa que además genera crédito fiscal. La tabla todavía no existe, así que no hay datos que migrar. Tasas de partida [SUPUESTO, pendiente de contador]: IVA 13 % incluido en el precio, IT 3 % sobre el precio; suman el 16 % de D-04.
3. **Cálculo**, solo en `PricingService`, con `decimal.js` y redondeo half-up solo al final (ADR-004):

   | Paso | Fórmula |
   |---|---|
   | Crédito fiscal de la compra | Con factura: importe × tasa de IVA. Sin factura: 0 |
   | Costo neto | Importe de compra − crédito fiscal |
   | Costo real | Costo neto + costos de ingreso prorrateados |
   | Débito fiscal de la venta | Precio × tasa de IVA |
   | IT de la venta | Precio × tasa de IT |
   | **Margen** | **(Precio − débito fiscal − IT − costo real) ÷ precio** |

   Las tasas son las vigentes en la fecha de cada documento: la de la compra para el crédito y la de la venta para el débito y el IT.

   El precio sugerido de F13 es el mismo cálculo despejado: `costo real ÷ (1 − IVA − IT − margen deseado)`.
4. **Costo promedio:** se promedia el costo real, ya neto de crédito, como dice `docs/decisiones-piloto.md`. El crédito por unidad se promedia con los mismos pesos, para poder congelarlo [SUPUESTO].
5. **Congelado por línea de venta:** `sale_item` guarda el costo real, las reglas aplicadas (id, tipo y tasa), el débito fiscal, el IT, el crédito fiscal por unidad y el margen. Un cambio de tasa no altera ventas pasadas.
6. **Caso de prueba obligatorio**, con venta de 100 Bs con factura y compra por 60 Bs:

   | | Compra con factura | Compra sin factura formal |
   |---|---|---|
   | Débito fiscal | 13,00 | 13,00 |
   | IT | 3,00 | 3,00 |
   | Crédito fiscal | 7,80 | 0,00 |
   | Costo neto | 52,20 | 60,00 |
   | **Margen** | **31,8 %** | **24,0 %** |

## Pendiente de contador

**Definiciones de este ADR que no vienen de `docs/decisiones-piloto.md`, todas [SUPUESTO]:** `kind` en lugar de `base` (punto 2), promedio del crédito por unidad (punto 4) y costos de ingreso sin crédito fiscal (abajo).

- El régimen tributario y las tasas (sesión C, preguntas 1 y 5).
- La venta sin factura: si lleva débito fiscal e IT, y cómo queda el margen (sesión C, preguntas 12 y 13).
- Si el IT se compensa con otro impuesto.
- Cómo mezclar compras con y sin factura en el costo promedio.
- Si los costos de ingreso con factura propia (flete, agencia) también generan crédito. Mientras no se confirme, no lo generan [SUPUESTO].
- En una importación, si el IVA pagado en aduana cuenta como crédito fiscal y sobre qué importe, porque el proveedor extranjero no emite factura boliviana (sesión C, pregunta 8).

## Alternativas descartadas

- **Mantener la lectura A:** ignora el crédito fiscal; el caso con factura daría 24,0 % en vez de 31,8 %. Sin factura coincide por construcción.
- **Lectura B, cargas sumadas al costo:** no representa impuestos calculados sobre la venta.
- **Conservar `base` sin uso:** deja en el esquema una opción que ninguna fórmula lee.

## Consecuencias

- La alerta de margen depende de que `has_invoice` esté bien cargado: marcarlo mal cambia el margen 7,8 puntos en el caso de prueba.
- Todo el cálculo sigue siendo [SUPUESTO] hasta la sesión C; la puerta del HITO 6 no cambia.
- `PLAN.md`, `FLUJOS.md` y `docs/ruta-urgente.md` siguen citando las lecturas A y B; se actualizan cuando este ADR se acepte.

## Verificación

- Unit: los dos caminos del caso de prueba, y el precio sugerido con redondeo al centavo.
- Unit: promedio de una compra con factura y otra sin factura, costo y crédito.
- Integración: cambiar una tasa crea una vigencia nueva y no altera el snapshot de ventas anteriores; una compra sin `has_invoice` se rechaza.
- Contrato: ninguna respuesta a un usuario sin `producto.ver_costo` incluye costo, crédito fiscal ni margen numérico.

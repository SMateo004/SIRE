# ADR-004: Dinero, moneda y cantidades

- **Estado**: Aceptado (2026-10-25). **Fórmula de margen** adoptada como [SUPUESTO], pendiente de confirmar E-01 y E-02 (revisión 2026-10-25); el **redondeo del cobro en efectivo** queda pendiente de D-10.
- **Relacionado**: `CLAUDE.md` §3 y §8; `docs/auditoria-flujos.md` E-01, E-02, E-09, E-10, D-10, D-14

## Contexto

`CLAUDE.md` exige `numeric`/`decimal` y nunca `float`. La moneda principal es BOB y el USD sirve de referencia, con tipo de cambio configurable. El costo real se calcula prorrateando costos adicionales, y `PLAN.md` F3 exige que el prorrateo cuadre "al centavo". Todavía no se sabe si hay productos fraccionables (D-14).

## Decisión

### Tipos en PostgreSQL

| Uso | Tipo |
|---|---|
| Importes en BOB (precios, totales, pagos, costos adicionales) | `numeric(14,2)` |
| Costos unitarios (de compra, prorrateado, promedio, snapshot) | `numeric(18,6)` |
| Tipo de cambio (BOB por 1 USD) | `numeric(18,6)` |
| Cantidades de stock | `numeric(14,3)`; la unidad tiene `allows_fraction` y, si es `false`, se valida que la cantidad sea entera |
| Porcentajes (margen mínimo) | `numeric(7,4)` (ej. `0.2500` = 25 %) |

### En TypeScript y JSON

- El dinero y las cantidades **viajan como `string`** en JSON (`"1234.50"`) y se operan con `decimal.js` a través de un módulo único, `packages/shared/money`.
- Una regla de lint prohíbe operar con `+ - * /` sobre valores tipados como dinero. Lo cubren los tipos marca (`Money`, `UnitCost`, `Qty`) y los tests.
- La web formatea con `Intl.NumberFormat('es-BO')`, que da por ejemplo `Bs 1.234,50`.

### Monedas

- **BOB es la moneda base**: todo saldo, costo promedio, margen y reporte se expresa en BOB.
- Un documento en USD (compra o costo adicional) guarda la **moneda original**, los **importes originales** y el **tipo de cambio usado**. El equivalente en BOB se calcula al confirmar y queda guardado; nunca se recalcula después.
- Los tipos de cambio se guardan por fecha en `exchange_rate`. La fuente del tipo de cambio la define el dueño (E-13b).

### Redondeo

- Importes en BOB: a 2 decimales, **half-up**, y **solo al final** de cada cálculo (total de línea, total de documento). Los cálculos intermedios van con la precisión completa de `decimal.js`.
- **Prorrateo** de costos adicionales con el **método del mayor resto**: primero se calcula la parte exacta de cada línea, después se trunca a centavos y los centavos sobrantes se asignan a las líneas con mayor resto (si hay empate, decide el orden de la línea). Así, la suma prorrateada es igual al total, sin un centavo de diferencia.
- Costo unitario prorrateado = (costo de la línea en BOB + prorrateo de la línea) / cantidad, a 6 decimales.
- Costo promedio ponderado (pendiente de confirmar, E-09): `(saldo × costo_promedio + cantidad_entrante × costo_entrante) / (saldo + cantidad_entrante)`, a 6 decimales, calculado con la fila de costo bloqueada (ADR-003).

### Margen

Revisión 2026-10-25: se adopta **margen = (precio sin IVA − costo real) / precio sin IVA** como [SUPUESTO] (`CLAUDE.md` §3), es decir, margen sobre el precio. Hasta que el dueño confirme E-01 y E-02:

- La fórmula vive en un solo lugar (`MarginPolicy`), con tests de tabla de casos, para que cambiarla sea un cambio acotado.
- Cómo se obtiene el "precio sin IVA" depende de dos respuestas: si el precio de mostrador incluye IVA y qué tasa aplicar. La tasa es configuración auditada, no una constante en el código.
- La Fase 4 no se da por terminada con el supuesto sin confirmar.

## Alternativas descartadas

- **Enteros en centavos**: sirven para importes, pero no para costos unitarios con más de 2 decimales ni para tipos de cambio.
- **`float` o `number`**: prohibido por `CLAUDE.md`.
- **Prorrateo con un "ajuste a la última línea"**: concentra el error de redondeo en un producto arbitrario y no se puede explicar si alguien pregunta.

## Consecuencias

- Hay algo de fricción en el código: no se puede usar `+` con dinero. Se acepta.
- Si el dueño confirma productos fraccionables, el esquema ya los soporta.
- El redondeo del cobro en efectivo (D-10) se agregará como un paso explícito del cobro, sin tocar los importes de línea.

## Verificación

- Unit: tabla de casos de prorrateo (por valor, por unidad y por peso) con resultados escritos a mano.
- Property-based (fast-check): para cualquier conjunto de líneas, la suma prorrateada es igual al total del costo adicional, y ninguna línea recibe un monto negativo.
- Integración: se escribe y se lee `numeric` sin perder precisión (`"0.000001"`, `"99999999.99"`).

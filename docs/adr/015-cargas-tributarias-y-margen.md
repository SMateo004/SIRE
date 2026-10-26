# ADR-015: Cargas tributarias configurables y fórmula de margen

- **Estado**: **Aceptado condicionado: fórmula de margen pendiente de contador** (2026-10-26). Rige el modelo (`tax_rule` versionada, snapshot por línea, cálculo en un solo servicio). La fórmula (lectura A) sigue como [SUPUESTO] hasta que el contador valide los casos numéricos (puerta del HITO 6). **Reemplaza la sección "Margen" de ADR-004**; el resto de ADR-004 (tipos, monedas, redondeo, prorrateo) sigue vigente.
- **Relacionado**: `CLAUDE.md` §3; `PLAN_DE_TRABAJO.md` D-04, D-05, §2 y §3.1; ADR-004; ADR-017

## Contexto

El dueño decidió aplicar IVA + IT, 16 % en total (D-04). Lo dijo como "16 % adicional al costo", pero en Bolivia el IVA (13 %) y el IT (3 %) se calculan sobre la venta [probable; lo confirma el contador]. Las dos lecturas dan precios distintos. Con costo real de 100 Bs y margen deseado del 20 % sobre el precio:

| Lectura | Cálculo | Precio |
|---|---|---|
| A: 16 % sobre el precio de venta | 100 / (1 − 0,16 − 0,20) | **156,25 Bs** |
| B: 16 % sumado al costo | (100 × 1,16) / (1 − 0,20) | **145,00 Bs** |

Si se elige mal, todas las alertas de margen son falsas.

## Decisión

1. **Tabla `tax_rule`** (conceptual `regla_tributaria`): `name`, `rate` (`numeric(7,4)`), `base` (`SALE` | `COST`), `valid_from`, `valid_to?`, `active`, por organización.
   - Es **versionada**: un cambio cierra la vigencia actual y abre otra, nunca sobrescribe. Cada cambio se audita (ADR-007).
   - El admin la edita; las tasas nunca son constantes en el código.
2. **Hipótesis de trabajo [SUPUESTO]: lectura A.**

   `margen = (precio × (1 − cargas_venta) − costo_real) / precio`

   `cargas_venta` es la suma de las tasas vigentes con `base = SALE`. La columna `base` permite pasar a la lectura B (`base = COST`, el costo cargado es `costo_real × (1 + cargas_costo)`) sin cambiar el esquema.
3. **Un solo lugar calcula:** `PricingService` en la API. El frontend nunca recalcula margen ni precio; recibe el semáforo y, si tiene permiso, el número.
4. **Snapshot por línea de venta:** `sale_item` guarda `real_cost_snapshot`, `tax_snapshot` (las reglas aplicadas: id, tasa y base) y el margen resultante. Un cambio de tasa no altera ventas pasadas.
5. **Puerta de validación:** el HITO 6 no se cierra hasta que el contador valide una tabla de casos numéricos (incluido el de arriba) y se quite el [SUPUESTO].
6. **Dinero:** rige ADR-004 (`numeric`, `decimal.js`, half-up solo al final).

## Alternativas descartadas

- **Constante 0,16 en el código:** imposible de corregir sin deploy y no deja historial de tasas.
- **Esperar al contador para modelar:** bloquearía los HITOS 4 y 5 sin necesidad; con `base` en la tabla, cualquiera de las dos respuestas cabe en el mismo esquema.
- **Calcular en el frontend para dar respuesta inmediata:** expondría costos y duplicaría la fórmula.

## Consecuencias

- La fórmula puede cambiar de A a B con un cambio de configuración más los tests, sin migración.
- Ventas sin factura (pregunta abierta del dueño): si no llevan cargas, harán falta dos juegos de reglas. Se decide con la respuesta del contador.

## Verificación

- Unit: tabla de casos con las dos lecturas (156,25 y 145,00 Bs) y redondeo al centavo.
- Integración: cambiar una tasa crea una vigencia nueva y no altera el `tax_snapshot` de ventas anteriores.
- Contrato: ninguna respuesta a un usuario sin `producto.ver_costo` incluye costo ni margen numérico.

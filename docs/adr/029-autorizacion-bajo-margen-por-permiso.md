# ADR-029: Autorización de venta bajo margen por permiso

- **Estado**: **Propuesto, pendiente de dueño** (2026-11-08). No rige hasta que se acepte. Al aceptarse, reemplaza la frase de `CLAUDE.md` §3 que se indica abajo.
- **Relacionado**: `docs/decisiones-piloto.md` (decisión 10); ADR-006; ADR-007; ADR-017; ADR-018 §6; `docs/ruta-urgente.md`

## Contexto

`CLAUDE.md` §3 dice que vender bajo el margen mínimo requiere "permiso (rol o PIN de admin)". La decisión 10 del piloto es más estricta y más simple: autoriza quien tenga el permiso que asigna el admin, con motivo y auditoría. "PIN de admin" sugiere una credencial propia del rol ADMIN, y ese camino ya no existe.

## Qué reemplaza

| Documento | Parte | Pasa a |
|---|---|---|
| `CLAUDE.md` §3 | "vender por debajo requiere permiso (rol o PIN de admin)" | Punto 1 |
| `FLUJOS.md`, `PLAN.md` y `PLAN_DE_TRABAJO.md` | "rol con `venta.bajo_margen` o PIN de admin" y variantes | Punto 1, cuando se acepte |

ADR-018 §6 sigue vigente y no se edita: ya dice que se usa el PIN de un usuario con `venta.bajo_margen`, sin exigir que sea ADMIN.

## Decisión

1. **Autoriza quien tenga `venta.bajo_margen`.** El admin lo asigna por rol desde la UI (ADR-006). No hay credencial ni excepción exclusiva del rol ADMIN.
2. **Motivo obligatorio** en toda venta bajo el mínimo, también si quien vende ya tiene el permiso.
3. **Cómo se identifica quien autoriza** [SUPUESTO]: con su propio PIN en una estación registrada (ADR-018 §6), porque el PIN entra al piloto (decisión 2). Si quien vende tiene el permiso, su PIN de confirmación ya lo identifica.
4. **Auditoría (ADR-007):** quién vendió, quién autorizó, cuándo, motivo, precio, margen resultante y margen mínimo aplicado.
5. **Vale para esa venta:** si cambian el precio, la cantidad o las líneas, hay que autorizar de nuevo.

**Sin validar:** quién autoriza cuando el dueño no está y cuánto puede esperar el cliente (sesión B, pregunta 6).

## Alternativas descartadas

- **PIN exclusivo del ADMIN:** obliga a compartir el PIN del dueño o a detener la venta cuando no está.
- **Autorización por sesión de otro usuario, sin PIN:** era la vía de `docs/ruta-urgente.md` cuando el PIN quedaba fuera del piloto.
- **PIN distinto para autorizar:** ADR-018 §6 lo deja abierto; no hace falta para el piloto.

## Consecuencias

- El dueño puede delegar autorizaciones sin entregar credenciales.
- Quien tenga el permiso puede autorizar sin límite de monto: el piloto no define tope.

## Verificación

- Integración: sin el permiso y sin autorización, la venta bajo el mínimo se rechaza en el servidor.
- Integración: un usuario no ADMIN con el permiso autoriza con su PIN; un ADMIN cuyo rol no lo tenga, no.
- Integración: sin motivo se rechaza, también con el permiso.
- Integración: autorizar y luego cambiar el precio invalida la autorización.
- La auditoría registra vendedor, autorizador y motivo.

# ADR-010: Sistema de diseño mínimo del cascarón web

- **Estado**: Propuesto (2026-11-08). Se acepta al fusionar el PR del bloque 2 del cascarón
- **Relacionado**: ADR-002; `FLUJOS.md` §5; `docs/ruta-urgente.md` HITO 3; `docs/plan-cascaron-web.md`

## Contexto

ADR-002 dejó el estilo y los tokens para este ADR. `docs/arranque.md` le pedía además temas claro y oscuro, primitivas accesibles y presupuestos de rendimiento. La ruta urgente pospuso después el modo oscuro y el pulido visual, y exige que un componente nunca lleve un color o una duración fijos.

El único aspecto visual que el dueño ha visto es el del prototipo de la rama `proto/dueno`.

## Decisión

1. **Tokens en variables CSS** en `apps/web/src/design/tokens.css`, con nombres semánticos. Es el único archivo con colores y duraciones literales.
2. **Paleta y tipografía del prototipo**, para no cambiar lo que el dueño ya vio. Se agrega `--color-border-control`, porque el borde del prototipo no llega al contraste 3:1 que AA exige para delimitar un campo.
3. **Solo tema claro.** El modo oscuro queda para después, y los tokens semánticos lo permiten sin tocar componentes.
4. **Movimiento** (W-05): 200 ms o menos, y duración 0 con `prefers-reduced-motion` y en mostrador.
5. **Accesibilidad comprobada con tests:** contraste AA calculado sobre los tokens, foco visible y errores anunciados. Los objetivos interactivos miden 44 px o más (`FLUJOS.md` §5).
6. **Sin colores ni duraciones literales en componentes:** lo hace cumplir un test sobre sus CSS, en lugar de una regla de lint, porque ESLint no analiza CSS en este repositorio.

## Fuera de esta decisión

- Presupuestos de JS, LCP e INP: siguen sin definir.
- Primitivas Radix (ADR-002): evaluadas en W-09, ver ADR-030.
- Paleta definitiva: la validará el dueño más adelante, según `docs/arranque.md`.

## Consecuencias

- Cambiar un color se hace en un solo archivo, y el test de contraste lo comprueba.
- La regla de no usar literales alcanza a los CSS del sistema de diseño y de las pantallas.

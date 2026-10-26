# ADR-014: Nombres conceptuales (español) y físicos (inglés)

- **Estado**: Aceptado (2026-10-26, HITO 1).
- **Relacionado**: `CLAUDE.md` §6 y §8; ADR-001; `docs/equivalencias-tablas.md`

## Contexto

`CLAUDE.md` §8 manda que el código y los nombres técnicos vayan en inglés. `CLAUDE.md` §6 describe el modelo de datos con nombres en español (`producto`, `movimiento_inventario`). ADR-001 ya fijó tablas en inglés, y las 17 tablas de la Fase 0A existen con esos nombres. Las dos reglas del mismo documento se contradicen, y no hay ninguna tabla que diga qué nombre físico corresponde a cada concepto.

## Decisión

1. **Físico en inglés:** tablas, columnas y valores de enums van en inglés y `snake_case` (enums en `UPPER_SNAKE`).
2. **Conceptual en español:** `CLAUDE.md` §6, `FLUJOS.md` y la documentación para el dueño siguen en español. §6 se declara modelo conceptual.
3. **Una sola tabla de equivalencias:** `docs/equivalencias-tablas.md` (tablas, columnas con nombre propio y valores de estado). Toda tabla nueva entra en ella en el mismo PR que su migración.
4. **Lo que no se traduce:** las claves de permisos, que se escriben como las define `CLAUDE.md` (`producto.ver_costo`), y todos los textos que ve el usuario.
5. La tabla de correspondencia de `packages/db/README.md` se reemplaza por un enlace a `docs/equivalencias-tablas.md`, para no tener dos fuentes.

## Alternativas descartadas

- **Renombrar las tablas al español:** cumple §6, pero choca con §8 y mezcla idiomas en el código (Drizzle, TypeScript, SQL).
- **Reescribir §6 en inglés:** el documento lo lee el dueño; se perdería legibilidad para él.
- **Traducir también las claves de permisos:** el admin las ve y las asigna desde la UI; deben ser del negocio.

## Consecuencias

- Leer el código exige a veces consultar la tabla de equivalencias. Es el costo de tener un solo idioma técnico.
- Las 17 tablas existentes no cambian.

## Verificación

- Revisión de PR: una migración que crea una tabla sin su fila en `docs/equivalencias-tablas.md` no se aprueba.
- (Opcional, HITO 2) un test que compare las tablas de `pg_tables` con las marcadas "creada" en la tabla de equivalencias.

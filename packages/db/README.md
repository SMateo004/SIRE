# @sisrep/db

Esquema, migraciones y seeds de PostgreSQL (ADR-001, ADR-002).

## Convenciones

- Los identificadores de la base van en inglés y en `snake_case` (ADR-001).
- El modelo de `CLAUDE.md` §6 es el **modelo conceptual**. Cuando se crea cada tabla (0A.3 en adelante), su correspondencia con el nombre conceptual se agrega a la tabla de abajo.
- Toda estructura nace de una migración versionada; nunca se cambia la base a mano (`CLAUDE.md` §8).
- El dinero y las cantidades usan `numeric`, con los tipos definidos en ADR-004.

## Correspondencia conceptual → física

| Conceptual (CLAUDE.md §6) | Tabla |
|---|---|
| _(se completa en 0A.3)_ | |

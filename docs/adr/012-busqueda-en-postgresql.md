# ADR-012: Búsqueda en PostgreSQL

- **Estado**: Aceptado (escrito el 2026-12-08; recoge `CLAUDE.md` §5 y §7, ADR-027 §8 y lo implementado en `search.service.ts`). Sus excepciones de rendimiento están en ADR-038.
- **Relacionado**: `CLAUDE.md` §5 y §7; ADR-027; ADR-038; `docs/rendimiento-buscador.md`

## Contexto

El buscador es el diferenciador del producto (`CLAUDE.md` §7): un cuadro para código interno, OEM, proveedor, nombre y vehículo, tolerante a tildes y erratas, con p95 < 300 ms con 50.000 productos. `CLAUDE.md` §5 manda empezar con PostgreSQL y pasar a Meilisearch o Typesense solo si las métricas lo piden.

## Decisión

1. **Todo en PostgreSQL**, con las extensiones `pg_trgm`, `unaccent` y `pgcrypto`.
2. **Códigos**: tabla `product_code` con el código original y el normalizado (mayúsculas, sin espacios, guiones, puntos ni barras); búsqueda exacta y por prefijo sobre el normalizado, y un índice de trigramas (migración 0032) para códigos parciales.
3. **Texto**: columnas generadas `name_search` (minúsculas, sin tildes) y `name_tsv` (`to_tsvector('spanish', …)`), con índices GIN. Los **exactos** son las coincidencias de texto completo y se ordenan por `ts_rank`; debajo van **siempre hasta 10 parciales** por trigramas (`word_similarity`, operador `<%`, umbral por palabra 0,3), sin repetir exactos (decisión 20 del dueño, ADR-027 §8). Los números (medidas, años) se buscan escritos tal cual, sin «parecido».
4. **Vehículo**: un vehículo reconocido en el texto («corolla 2010») filtra por compatibilidad y el resto del texto se busca en el nombre.
5. **Contrato de respuesta**: `GET /api/v1/catalog/search` devuelve resultados, stock por sucursal solo de las filas de la página y facetas (marca, categoría, atributos filtrables). El parámetro `facets=include|none|only` permite pedir resultados primero y facetas aparte, que es lo que hace la pantalla.
6. **Medición**: `catalog-search.perf.test.ts` (SQL, job `search-performance` del CI, mediana de 3 corridas) y las lecturas de la API en `import-performance.int.test.ts` con `SISREP_PERF=1` (ver `docs/rendimiento-buscador.md`).

## Alternativas descartadas

- **Meilisearch o Typesense desde el inicio:** un servicio más y su sincronización con el catálogo; se evalúa si las métricas lo piden (ADR-038 lista el caso que lo justificaría).
- **Un solo nivel con `OR` entre texto completo y trigramas:** en la primera corrida de CI dio p95 de 357 a 601 ms (`docs/rendimiento-buscador.md`).
- **Tope de candidatos:** no mejoró el p95 y puede dejar fuera lo más relevante.

## Consecuencias

- La búsqueda comparte base y cerrojos con el inventario; una consulta lenta compite con las ventas.
- Con 50.000 productos, dos casos superan 300 ms (ADR-038).
- Agregar un filtro por stock exige volver a medir (el cruce con stock sobre todas las coincidencias no está medido).

## Verificación

Cifras por clase en `docs/rendimiento-buscador.md` y `docs/informes/oleada-5b.md`. Medido en PostgreSQL 16 de Windows y, antes de las correcciones de la Oleada 5b, también en 17; el job de CI con `postgres:17-alpine` no se corrió en la PC de desarrollo.

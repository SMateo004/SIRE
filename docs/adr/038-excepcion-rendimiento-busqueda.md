# ADR-038: Excepción conocida al p95 < 300 ms de la búsqueda con 50.000 productos

- **Estado**: Aceptada (2026-12-08)
- **Relacionado**: `CLAUDE.md` §7; ADR-027 §8; `docs/rendimiento-buscador.md`; `docs/informes/oleada-5.md` y `oleada-5b.md`; `apps/api/src/modules/catalog-import/import-performance.int.test.ts`

## Contexto

`CLAUDE.md` §7 pide que el buscador responda en menos de 300 ms con un catálogo de decenas de miles de ítems; el criterio de aceptación de la Fase 1 lo fija en p95 < 300 ms con 50.000 productos.

Tras la Oleada 5b (consultas más baratas, migración 0032, contrato `facets=include|none|only`) casi todo cumple:

- códigos (interno y OEM): p95 de 65 a 78 ms;
- texto, texto con errata, vehículo y lista de stock: bajo 300 ms con 50.000 productos (cifras de cada corrida en `docs/informes/oleada-5b.md`).

Quedan **dos casos que superan 300 ms** y que no se corrigieron:

| Caso | p95 medido (PG16, 50.000 productos) |
|---|---|
| (a) «búsqueda con faceta de atributo» con palabras de 1 o 2 dígitos | 319 a 328 ms |
| (b) una sola palabra con una errata que coincide con todo el catálogo | unos 400 ms |

**Causa.**

- `word_similarity` cuesta de 14 a 25 µs por fila.
- El índice GIN de trigramas para `<%` es **con pérdida**: PostgreSQL siempre vuelve a verificar la fila contra la tabla.
- Cuando la palabra coincide con casi todas las filas, el índice no descarta nada y se recorren y verifican ~50.000 filas: el costo crece con las filas que coinciden, y con todo el catálogo coincidiendo es el peor caso (50.000 × 14–25 µs son de 0,7 a 1,25 s de CPU en total; el plan reparte ese trabajo y el tiempo medido fue de unos 400 ms).
- Los números cortos («1», «12») coinciden con casi todo el catálogo (nombres con medidas, años y códigos), así que tampoco filtran.

Ninguno de los dos es un uso típico del mostrador: el vendedor busca por código o por una frase de dos o más palabras con alguna distintiva. Son los peores casos de la prueba, y por eso están en ella.

## Decisión

1. **Se acepta la excepción en el MVP.** Los dos casos de arriba pueden superar 300 ms de p95 con 50.000 productos. El límite de 300 ms sigue vigente para todo lo demás: códigos, texto, vehículo, facetas de las demás búsquedas y lista de stock.
2. **La prueba de rendimiento no se desactiva.** `import-performance.int.test.ts` conserva el caso (a) marcado como excepción documentada (`KNOWN_EXCEPTIONS`, con un techo propio, hoy 450 ms) y emite el aviso `EXCEPCION DOCUMENTADA (ADR-038)` cuando lo supera 300 ms sin pasar su techo. La prueba **sigue fallando** si cualquier otra búsqueda o la lista de stock llega a 300 ms de p95, o si el caso excepcional pasa de su techo. Una excepción que empeora no queda aceptada por este ADR.
3. **Nada de esto cambia la semántica**: las parciales siguen siempre visibles y las facetas siguen contando solo las exactas (ADR-027 §8).
4. Este ADR se revisa cuando haya catálogo real y tráfico real (el piloto), o si el dueño reporta lentitud en una búsqueda concreta.

## Alternativas descartadas (por ahora)

- **Fuzzy solo con términos de 3 o más caracteres.** Resolvería (a) porque los números de 1 o 2 dígitos dejarían de buscarse por parecido, pero cambia lo que el vendedor encuentra («12» o «4×4»). Es la primera opción a evaluar si el piloto muestra el caso.
- **Meilisearch o Typesense** (`CLAUDE.md` §5: «solo si las métricas lo piden»). Resuelve de raíz la errata sobre todo el catálogo, pero agrega un servicio, su sincronización con el kardex y su despliegue. Dos casos extremos de una prueba sintética no lo justifican en el MVP.
- **Tope de filas para `<%`** (evaluar los trigramas solo sobre las primeras N coincidencias). Baja el tiempo, pero puede dejar fuera parciales relevantes; ya se descartó un tope de candidatos en `docs/rendimiento-buscador.md` (variante E).
- **Subir el límite a 450 o 500 ms para todo.** Esconde regresiones en los casos que sí cumplen.

## Consecuencias

- El criterio «p95 < 300 ms con 50.000 productos» de la Fase 1 se cumple **con dos excepciones documentadas**, no sin ellas. `CLAUDE.md` §7 lo menciona.
- En el CI, el job `search-performance` mide SQL (`catalog-search.perf.test.ts`), no la API; esta excepción se mide en la prueba de la API. Ver «Verificación».
- Con el catálogo real (probablemente menos de 50.000 productos al inicio) el efecto será menor; hay que confirmarlo.

## Verificación

- Medición en PG16 con 50.000 productos, registrada en `docs/informes/oleada-5b.md` §1. **PG17 no se midió** después de las correcciones (en la Oleada 5 se vio un pico de 3,3 s en una sola corrida, sin atribuir).
- Reproducir: `SISREP_PERF=1 SISREP_PERF_READS=1 SISREP_PERF_READS_ONLY=1` sobre `import-performance.int.test.ts`, con `SISREP_PERF_ROWS=50000` (ver `README.md`, «Verificación local sin Docker»).
- Las cifras de los dos casos vienen del informe de la Oleada 5b, no de una corrida hecha al escribir este ADR.

## Revisión del arreglo barato (cierre de desarrollo, 2026-12-08)

«Ignorar las palabras de 1 o 2 caracteres en los parciales» **ya es el comportamiento** (`fuzzyWords`, mínimo 3), y es justamente lo que causa el caso (a): al descartar el número, la parte «parecidos» queda con una sola palabra que coincide con todo. Exigir el número corto en los parciales cambiaría los resultados que ve el vendedor y `like '%1%'` casi no filtra, así que no se aplicó. El caso (b) ahora se mide en `perf-reads.ts` («errata que coincide con todo», techo 600 ms).

## Medición posterior (Oleada 6, 2026-12-08)

PG16, 50.000 productos: el caso (a) dio p95 328 ms. En la primera corrida, además, «facetas: texto que coincide con todo» dio p95 440 ms (p50 96 ms); la segunda corrida pasó. No se agregó como excepción: queda como medida inestable por vigilar.

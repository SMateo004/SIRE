# Rendimiento del buscador: margen y costo de sumar stock

> **Estado actual (2026-12-08).** Las tablas de abajo son de noviembre y explican cómo se llegó al diseño; no son las cifras vigentes. Tras las Oleadas 5 y 5b (`docs/informes/oleada-5.md`, `oleada-5b.md`) el buscador y la lista de stock cumplen p95 < 300 ms con 50.000 productos (códigos de 65 a 78 ms), **salvo dos casos aceptados como excepción conocida en [ADR-038](adr/038-excepcion-rendimiento-busqueda.md)**: la búsqueda con faceta de atributo con palabras de 1 o 2 dígitos (p95 de 319 a 328 ms) y una palabra con errata que coincide con todo el catálogo (unos 400 ms). El contrato `facets=include|none|only` separa los resultados de las facetas. Las mediciones de la Oleada 5 estaban infladas por el perfilador de SQL (corregido en la 5b). PostgreSQL 17 no se midió después de esas correcciones.

Medición local del 2026-11-09 con 50.000 productos, 4 búsquedas a la vez, 200 muestras por variante y SQL de referencia como `app_rw`. Una sola corrida, en una PC con Docker compartido con otras tareas: las diferencias menores a unos 50 ms no son concluyentes. No incluye HTTP, autenticación, permisos, serialización ni precios. La medición de CI queda en el resumen del job `search-performance`.

## Margen de la clase más lenta

La clase más lenta es **texto + facetas**, porque recorre todas las coincidencias dos veces: una para la página y otra para las facetas.

| Medición | p95 | Margen frente a 300 ms |
|---|---|---|
| Sin stock (prueba de rendimiento) | 243 ms | 57 ms (19 %) |
| Sin stock (variante A de abajo) | 231 ms | 69 ms (23 %) |

## Al sumar stock

Las tablas `stock_balance` y `location` llegan en el HITO 5. Para estimar el costo se creó una tabla descartable, sin versionar, con 104.994 filas y clave `(product_id, branch_id)`.

| Variante | p50 | p95 | Margen | p99 |
|---|---|---|---|---|
| A. Página y facetas en serie, sin stock | 93 | 231 | 69 | 235 |
| B1. A + stock, escrito antes de ordenar | 96 | 235 | 65 | 277 |
| B2. A + stock de las 20 filas de la página | 119 | 292 | **8** | 321 |
| C. B2 con facetas en paralelo | 93 | 208 | 92 | 269 |
| D. B2 en una sola lectura | 57 | 143 | **157** | 153 |
| E. D con tope de 1.000 candidatos | 32 | 151 | 149 | 160 |

Tiempos en milisegundos. B1 y B2 son equivalentes dentro del ruido: PostgreSQL calcula la subconsulta de stock después de ordenar en los dos casos. Lo que importa es que, sumando stock sin cambiar la forma de la consulta, el margen puede caer a menos de 10 ms y el p99 ya pasa de 300 ms.

## Regla para el endpoint

El endpoint de búsqueda (`GET /api/v1/catalog/search`, ya implementado en `apps/api/src/modules/catalog/internal/search.service.ts`) tiene que cumplir estas dos condiciones:

1. **Una sola lectura de coincidencias por búsqueda.** La página y las facetas salen del mismo conjunto de coincidencias (un CTE `MATERIALIZED` en una sola sentencia). No se ejecuta el filtro de texto una vez para la página y otra para las facetas.
2. **Stock solo de las filas de la página.** El stock por sucursal se consulta para los productos de la página ya ordenada y recortada, nunca para todas las coincidencias.

Un filtro o una faceta que dependa del stock rompe la condición 2, así que no se agrega sin volver a medir (punto 4 de abajo).

La consulta de referencia está en `catalog-search.perf.test.ts`. Además de estas dos condiciones, busca primero las exactas y, después, siempre hasta 10 parciales que no cuentan en las facetas ("Parciales siempre visibles", al final). El endpoint tiene que hacer lo mismo. Las secciones de las corridas en CI que siguen cuentan cómo se llegó a la búsqueda en dos niveles, que esa regla reemplaza.

## Primera corrida en CI: falló, y qué cambió

El runner de CI es de un repositorio privado y se reprodujo su resultado en local limitando PostgreSQL a 2 CPU. Primera corrida (commit c661805), con 50.000 productos y 4 búsquedas a la vez:

| Clase | p50 | p95 | Margen |
|---|---|---|---|
| Código exacto | 3 | 6 | 294 |
| Código por prefijo | 3 | 6 | 294 |
| Texto | 129 | 357 | −57 |
| Texto con errores de tipeo | 124 | 338 | −38 |
| Vehículo y año + texto | 313 | 412 | −112 |
| Texto + atributo filtrable | 38 | 64 | 236 |
| Texto + facetas | 242 | 601 | −301 |
| Sin resultados | 3 | 9 | 291 |

p95 total: 386,9 ms. Las mediciones de arriba se hicieron en una PC con más CPU y por eso no mostraron el problema.

**Causa.** La consulta unía el trigrama y el texto completo con un `OR`. "filtro de aceite" traía 5.750 filas, en su mayoría coincidencias parciales como "filtro de aire", y cada una calculaba `word_similarity` tres veces. Se descartaron JIT y la lista pendiente de los índices GIN tras la carga: desactivar JIT o hacer `VACUUM` no cambió nada fuera del ruido.

**Cambio.** Se busca en dos niveles: primero el texto completo, y el trigrama solo si eso no llena la página (menos de 20 filas). El límite de 300 ms, los 50.000 productos y las 4 búsquedas a la vez no cambiaron.

Con 2 CPU en local, p95 antes y después: texto de 295 a unos 70 ms; facetas de 505 a unos 75 ms. En las 18 búsquedas de la prueba, los 20 primeros resultados fueron idénticos a los de antes.

**Consecuencia funcional (reemplazada el 2026-11-15).** Con 20 o más coincidencias exactas, las parciales dejaban de aparecer y de contar en las facetas. El dueño decidió mostrarlas siempre (decisión 20). La consulta y la medición nuevas están en "Parciales siempre visibles".

Las tablas de margen de arriba se midieron con la consulta anterior: sirven para comparar variantes, no como valores actuales.

## Segunda corrida en CI: tipeo seguía fallando

Con la búsqueda en dos niveles (commit acb8daf), todas las clases bajaron de 100 ms salvo tipeo, con p50 de 106 ms y **p95 de 362 ms**.

**Causa, según el plan de consulta.** Había dos búsquedas caras: "pastiya freno" (5.903 filas) y "filtro aseite" (5.750). El trigrama comparaba la frase entera, así que una sola palabra bien escrita alcanzaba para traer todos los filtros. Cada fila pasaba por el `Bitmap Heap Scan` con dos cálculos de similitud.

**Cambio.** En el segundo nivel, el trigrama exige que coincida cada palabra de 3 letras o más. PostgreSQL combina las condiciones dentro del índice: "filtro aseite" pasó de 5.750 a 1.456 filas. El umbral por palabra es 0,3: con 0,4, "bugia platino" dejaba de encontrar "Bujía". Con 2 CPU en local, el p95 de tipeo bajó de 210–283 ms a 101–151 ms, y los 20 primeros resultados de las 8 búsquedas fueron idénticos.

## Regla de evaluación en CI

El job `search-performance` mide 3 corridas sobre los mismos 50.000 productos. Cada corrida recorre todas las clases, con 4 búsquedas a la vez y 300 muestras por clase.

- Por clase se calcula el p95 de cada corrida, y se evalúa la **mediana de esos 3 valores**. También se evalúa la mediana del p95 total de cada corrida.
- El job falla si alguna mediana llega a 300 ms. El límite sigue siendo 300 ms; la mediana solo evita que un pico aislado del runner decida.
- El resumen del job muestra los 3 valores de cada clase, de modo que un pico siga a la vista aunque no haga fallar el job.

## Qué hace falta para recuperar el margen

1. **Una sola lectura de las coincidencias** (variante D): un CTE `MATERIALIZED` con las coincidencias, del que salen la página y las facetas. Es el cambio que más recupera: unos 150 ms de p95 frente a B2.
2. **Stock solo para las filas de la página**, nunca para todas las coincidencias, con `stock_balance` indexada por `product_id`.
3. **No sirve un tope de candidatos** (variante E): no mejora el p95 frente a D y puede dejar fuera los resultados más relevantes.
4. **Volver a medir si se agrega un filtro "solo con stock"** o facetas por stock: ahí el cruce con stock se hace sobre todas las coincidencias, y esta medición no lo cubre.
5. **Agregar una clase con stock real** a `catalog-search.perf.test.ts` en cuanto exista `stock_balance` (HITO 5), y luego medir en la API (BUS-07).

## Parciales siempre visibles (2026-11-15)

**Regla nueva (decisión 20 del dueño, ADR-027 §8):** debajo de las exactas de la página se muestran siempre hasta 10 parciales, también con 20 o más exactas. Las parciales se buscan después de las exactas, en la misma sentencia y sin un `OR` entre los índices. Las facetas cuentan solo las exactas.

**Forma de la consulta** (`catalog-search.perf.test.ts`, commit 8b7a41d): las exactas se leen una sola vez, en un CTE `MATERIALIZED`. Las parciales usan el trigrama por palabra, excluyen las exactas, se ordenan por parecido y se cortan en 10. La página une las 20 primeras exactas con las parciales, y las facetas leen solo las exactas.

**Medición en CI** (PR #60, corrida 43755885348): 50.000 productos, 4 búsquedas a la vez, 300 muestras por clase y mediana de 3 corridas. La comparación es con la corrida de `main` en a5133d6, que usa la regla anterior.

| Clase | p95 antes (ms) | p95 por corrida (ms) | p95 ahora (ms, mediana) | p99 (ms) | Margen frente a 300 ms |
|---|---|---|---|---|---|
| Texto | 83 | 183 / 180 / 170 | **180** | 214 | 120 |
| Texto con errores de tipeo | 181 | 176 / 177 / 168 | **176** | 187 | 124 |
| Vehículo y año + texto | 44 | 193 / 143 / 138 | **143** (ver abajo: 195–199) | 150 | 157 (~101) |
| Vehículo con errores de tipeo | 176 | 849 / 168 / 167 | **168** | 193 | 132 |
| Texto + facetas | 81 | 185 / 178 / 181 | **181** | 202 | 119 |
| Texto + atributo filtrable | 47 | 80 / 83 / 85 | 83 | 92 | 217 |
| Código exacto / por prefijo | 7 / 7 | 6 / 6 / 5 y 5 / 5 / 6 | 6 / 5 | 7 / 7 | 294 / 295 |
| Sin resultados | 19 | 16 / 18 / 17 | 17 | 22 | 283 |
| **Total** | 138,4 | | **160,8** | | 139,2 |

**Tres mediciones con la misma consulta** (p95 en ms, mediana de 3 corridas; commits 8b7a41d, 42d5bee y f9c973f del PR #60). El caso de exactas y parciales inserta sus productos después de medir, así que no cambia lo que se mide: las diferencias son variación entre corridas del runner.

| Clase | 8b7a41d | 42d5bee | f9c973f | Margen mínimo |
|---|---|---|---|---|
| Texto | 180 | 178 | 190 | 110 |
| Texto con errores de tipeo | 176 | 179 | 173 | 121 |
| Vehículo y año + texto | 143 | 195 | 199 | 101 |
| Vehículo con errores de tipeo | 168 | 175 | 178 | 122 |
| Texto + facetas | 181 | 183 | 194 | 106 |
| Total | 160,8 | 169,7 | 173,6 | 126,4 |

En vehículo, el 143 de la primera medición fue un valor bajo (corridas de 193 / 143 / 138). Las otras dos dieron 222 / 193 / 195 y 206 / 199 / 197: **el valor representativo es de 195 a 199 ms, con un margen de unos 101 ms.**

**Qué muestra:**

- **Las clases con texto y muchas exactas cuestan más del doble:** texto pasa de 83 a unos 180–190 ms, vehículo de 44 a unos 195–199 y facetas de 81 a unos 181–194. Es el costo de buscar las parciales en toda búsqueda. Tipeo casi no cambia, porque ya buscaba parciales.
- **Todas las clases quedan bajo 300 ms en las tres mediciones,** y la de menor margen es vehículo, con unos 101 ms. No hizo falta medir la variante con las parciales en una segunda petición.
- **Hubo un pico que se repitió:** en "vehículo con errores de tipeo", la primera corrida de cada una de las tres mediciones dio un p95 de 849, 891 y 241 ms; las otras corridas quedaron entre 167 y 178. La regla de evaluación usa la mediana, así que no decide, pero no es un pico aislado. La causa no se investigó.
- **Con los datos sintéticos, "filtro de aceite" dio 20 exactas y 0 parciales:** ningún nombre del seed se parece en las dos palabras sin ser exacto. Por eso el test agrega, después de medir, un caso con nombres inventados que da exactas y parciales a la vez (22 exactas y 14 parecidas): comprueba que las exactas van primero, que las parciales no pasan de 10 y que no repiten exactas. Con datos reales conviene revisarlo con la tabla de 50 consultas de BUS-01.

**Sin stock:** como en el resto de este documento, la medición es de SQL, sin la API y sin stock. Las variantes con stock de arriba se midieron con la consulta anterior. Con el texto en unos 180 ms, el margen para sumar stock y la API se reduce: hay que volver a medir cuando existan `stock_balance` (HITO 5) y el endpoint (BUS-07).

## Renumeración de la migración del catálogo

La migración del catálogo cambió de número dos veces al integrar `main` en la rama, el 2026-11-09: de `0009_catalog` a `0012_catalog`, porque `main` trajo 0009, 0010 y 0011 (reauth y MFA), y de `0012_catalog` a `0013_catalog`, porque #27 trajo `0012_role_provisional_defaults`.

- El journal y el snapshot `0013_snapshot.json` se regeneraron con `drizzle-kit generate`. El snapshot encadena con el de 0012 de `main`.
- Las 52 sentencias generadas ya estaban idénticas en el SQL anterior. El archivo conserva lo escrito a mano (funciones, triggers, vista y permisos), y solo cambió el número del encabezado.
- El test de upgrade parte de una base con 0000–0012.
- Las mediciones de este documento se hicieron con números anteriores. La renumeración no cambia tablas ni índices.

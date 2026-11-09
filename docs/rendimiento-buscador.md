# Rendimiento del buscador: margen y costo de sumar stock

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

El endpoint de búsqueda (`GET /api/v1/catalog/search`, aún sin implementar) tiene que cumplir estas dos condiciones:

1. **Una sola lectura de coincidencias por búsqueda.** La página y las facetas salen del mismo conjunto de coincidencias (un CTE `MATERIALIZED` en una sola sentencia). No se ejecuta el filtro de texto una vez para la página y otra para las facetas.
2. **Stock solo de las filas de la página.** El stock por sucursal se consulta para los productos de la página ya ordenada y recortada, nunca para todas las coincidencias.

Un filtro o una faceta que dependa del stock rompe la condición 2, así que no se agrega sin volver a medir (punto 4 de abajo).

La consulta de referencia está en `catalog-search.perf.test.ts`. Además de estas dos condiciones, busca en dos niveles (sección siguiente), y el endpoint tiene que hacer lo mismo.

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

Con 2 CPU en local, p95 antes y después: texto de 295 a unos 70 ms; facetas de 505 a unos 75 ms; tipeo de unos 300 a unos 210 ms. En las 18 búsquedas de la prueba, los 20 primeros resultados fueron idénticos a los de antes. El tipeo es la clase con menos margen, porque siempre pasa por el trigrama; en la PC compartida varió entre 125 y 445 ms con el mismo código. La medición válida es la del resumen del job en CI.

**Consecuencia funcional.** Si hay 20 o más coincidencias exactas, las parciales ya no aparecen ni cuentan en las facetas. Con datos reales conviene revisarlo con la tabla de 50 consultas de BUS-01.

Las tablas de margen de arriba se midieron con la consulta anterior: sirven para comparar variantes, no como valores actuales.

## Qué hace falta para recuperar el margen

1. **Una sola lectura de las coincidencias** (variante D): un CTE `MATERIALIZED` con las coincidencias, del que salen la página y las facetas. Es el cambio que más recupera: unos 150 ms de p95 frente a B2.
2. **Stock solo para las filas de la página**, nunca para todas las coincidencias, con `stock_balance` indexada por `product_id`.
3. **No sirve un tope de candidatos** (variante E): no mejora el p95 frente a D y puede dejar fuera los resultados más relevantes.
4. **Volver a medir si se agrega un filtro "solo con stock"** o facetas por stock: ahí el cruce con stock se hace sobre todas las coincidencias, y esta medición no lo cubre.
5. **Agregar una clase con stock real** a `catalog-search.perf.test.ts` en cuanto exista `stock_balance` (HITO 5), y luego medir en la API (BUS-07).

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

## Qué hace falta para recuperar el margen

1. **Una sola lectura de las coincidencias** (variante D): un CTE `MATERIALIZED` con las coincidencias, del que salen la página y las facetas. Es el cambio que más recupera: unos 150 ms de p95 frente a B2.
2. **Stock solo para las filas de la página**, nunca para todas las coincidencias, con `stock_balance` indexada por `product_id`.
3. **No sirve un tope de candidatos** (variante E): no mejora el p95 frente a D y puede dejar fuera los resultados más relevantes.
4. **Volver a medir si se agrega un filtro "solo con stock"** o facetas por stock: ahí el cruce con stock se hace sobre todas las coincidencias, y esta medición no lo cubre.
5. **Agregar una clase con stock real** a `catalog-search.perf.test.ts` en cuanto exista `stock_balance` (HITO 5), y luego medir en la API (BUS-07).

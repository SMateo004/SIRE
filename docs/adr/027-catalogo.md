# ADR-027: Catálogo: productos, códigos, vehículos, compatibilidad, equivalencias y atributos

- **Estado**: Propuesto (2026-11-08, para el HITO 4). La compatibilidad de vehículos sigue sin confirmar por el dueño (`CLAUDE.md` §2).
- **Relacionado**: `CLAUDE.md` §3, §5, §6 y §7; ADR-014; `docs/inventario-implementacion.md` CAT-01..04, VEH-01, COMP-01, EQV-01; `docs/diseno-importador.md`

## Contexto

El buscador es el diferenciador del producto: un solo cuadro para código interno, OEM, proveedor, nombre y vehículo. El admin además tiene que poder agregar características sin tocar código.

## Decisión

Nombres conceptuales; en base y código van en inglés (ADR-014).

1. **Producto.** SKU interno único por organización, nombre, marca, categoría, unidad y estado ACTIVO o DESCONTINUADO: nunca se borra. El precio no vive aquí: va en su propia tabla con historial (F13).
   - **SKU generado [SUPUESTO]:** si un producto llega sin SKU (el importador acepta filas solo con OEM o código de proveedor), la base lo genera con el formato `SIS-0000001`, a partir de una secuencia. Vale igual para SKU nulo, vacío o solo con espacios; salta los valores ya cargados a mano con ese formato; y un rollback puede dejar huecos, nunca repetidos. Todo SKU, generado o informado, queda registrado como código INTERNAL, para que se pueda buscar. Pendiente de confirmar con el dueño: si acepta el SKU generado y ese formato.
2. **Códigos.** `producto_codigo` con tipo INTERNO, OEM, PROVEEDOR, EAN u OTRO, el valor original y `codigo_normalizado` (mayúsculas, sin espacios, guiones, puntos ni barras). **Un OEM se puede repetir** entre productos de marcas distintas; el INTERNO, no. Índice por código normalizado para búsqueda exacta y por prefijo.
3. **Vehículos.** Marca, modelo, generación, año desde, año hasta, motor y combustible, sin duplicados por marca + modelo + generación + motor.
4. **Compatibilidad.** `producto_compatibilidad` (producto, vehículo, notas). Una búsqueda con año filtra por el rango del vehículo.
5. **Equivalencias simétricas.** Una sola fila por par, con `producto_a < producto_b` (CHECK) y UNIQUE, tipo IDENTICO o ALTERNATIVO, y notas. Se lee con una vista en los dos sentidos. **No se infiere transitividad:** que A equivalga a B y B a C no crea A con C.
6. **Atributos configurables.** Catálogo `atributo_definicion` (clave, etiqueta, tipo texto, número, booleano o lista; unidad, obligatorio, filtrable, categorías a las que aplica) y valores en `producto.atributos` JSONB, **validados en el servidor contra el catálogo**. Índice GIN para los filtrables. Un cambio de tipo con valores existentes se rechaza.
7. **Permisos.** `producto.ver`, `producto.crear`, `producto.editar` y los de gestión de ADR-006. Todo cambio deja auditoría.
8. **Búsqueda por texto: exactas y, debajo, parciales siempre [DUEÑO, 2026-11-15; `docs/decisiones-piloto.md`, decisión 20].** Primero se buscan las coincidencias exactas: todas las palabras, sin importar tildes ni terminaciones. Debajo de las exactas de la página se muestran **siempre** hasta **10 parciales**, también cuando hay 20 o más exactas. Una parcial exige que cada palabra de 3 letras o más se parezca a una del nombre. Las parciales se buscan después de las exactas, en la misma sentencia, sin un `OR` entre los dos índices, y **no cuentan en las facetas**: las facetas salen solo de las exactas. Reemplaza el supuesto anterior, que ocultaba las parciales con 20 o más exactas.

   | Búsqueda | Exactas | Qué ve el vendedor |
   |---|---|---|
   | `filtro de aceite` | 20 o más | 20 filtros de aceite y, debajo, hasta 10 parecidos. Las facetas cuentan solo los filtros de aceite. |
   | `radiador aluminio` | 8, por ejemplo | Esos 8 primero; después, hasta 10 parecidos que tengan las dos palabras. |
   | `pastiya freno` | 0 | Hasta 10 parecidos, empezando por "Pastilla de freno". |
   | `filtro aseite` | 0 | Hasta 10 parecidos, empezando por "Filtro de aceite". "Filtro de aire" no aparece, porque "aire" no se parece a "aseite". |

   **Medición (2026-11-15, CI, 50.000 productos, 4 búsquedas a la vez, mediana de 3 corridas):** en tres mediciones, el p95 fue de 178 a 190 ms en texto, 173 a 179 ms en tipeo, 195 a 199 ms en vehículo (el 143 de la primera medición fue un valor bajo) y 181 a 194 ms en facetas. Todas las clases quedan bajo 300 ms, con un margen mínimo de unos 101 ms, en vehículo (`docs/rendimiento-buscador.md`, "Parciales siempre visibles"). Las equivalencias registradas no dependen de esta regla.

## Alternativas descartadas

- **EAV puro para atributos:** consultas caras y validación dispersa (`CLAUDE.md` §5).
- **Dos filas por equivalencia:** se desincronizan.
- **Código único global:** un OEM real se comparte entre marcas.
- **Motor de búsqueda externo desde el inicio:** solo si las métricas lo piden (`CLAUDE.md` §5).

## Consecuencias

- La búsqueda se apoya en PostgreSQL (`pg_trgm`, `unaccent` y códigos normalizados).
- Una compatibilidad mal cargada lleva a vender un repuesto equivocado: el importador la marca para revisión si no reconoce el vehículo.

## Tests

- Normalización: `0 986-AF 0143` y `0986AF0143` encuentran el mismo producto.
- Un INTERNO repetido se rechaza; un OEM repetido, no.
- SKU: sin SKU se genera y se puede buscar; uno informado se conserva; no se repite con inserciones concurrentes.
- Compatibilidad: con año dentro y fuera del rango.
- Equivalencia: A↔B no se duplica como B↔A, se lee en los dos sentidos, A↔A se rechaza y no hay transitividad.
- Atributo nuevo sin deploy: aparece en el formulario y en los filtros; un valor de tipo inválido da 422; un atributo obligatorio de otra categoría no se exige.
- Sin `producto.ver_costo`, ninguna respuesta del catálogo trae costo.
- Rendimiento: p95 < 300 ms con 50.000 productos.
- Búsqueda por texto: "pastiya freno" y "bugia platino" encuentran el producto correcto, también filtrando por vehículo. Con 20 o más exactas, las parciales van debajo de todas ellas y con tope de 10.

## Estimación

Productos y códigos 2–3, atributos 3–5, vehículos y compatibilidad 1–1,5, equivalencias 1–1,5: **7 – 11 días-persona**, sin buscador ni pantallas [estimación, sin medir].

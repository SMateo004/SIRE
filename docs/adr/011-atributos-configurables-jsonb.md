# ADR-011: Atributos configurables en JSONB

- **Estado**: Aceptado (escrito el 2026-12-08; recoge lo ya decidido en ADR-027 §6 y ADR-034 y lo implementado en la migración 0013). No introduce una decisión nueva.
- **Relacionado**: `CLAUDE.md` §3 y §5 («documentar la decisión en un ADR»); ADR-027 §6; ADR-034

## Contexto

El admin tiene que poder agregar o quitar características de los productos (viscosidad, medida, posición…) sin tocar código. `CLAUDE.md` §5 pide preferir JSONB con un catálogo validado frente a EAV puro y documentar la decisión.

## Decisión

1. **Definiciones** en `attribute_definition` (clave, etiqueta, tipo texto, número, booleano o lista, unidad, obligatorio, filtrable, categorías a las que aplica), administradas con el permiso `atributo.gestionar` (ADR-034).
2. **Valores** en `product.attributes`, una columna `jsonb` con `CHECK (jsonb_typeof(attributes) = 'object')`. La API valida cada valor contra el catálogo antes de guardar.
3. **Índice GIN** `product_attributes_idx` (`jsonb_path_ops`) para los filtros.
4. **Integridad**: un trigger de la migración 0013 respalda que no se cambie la clave ni el tipo de una definición con valores en uso; la API rechaza quitar lo que un producto usa (ADR-034 §3).
5. **Buscador**: `GET /catalog/search` devuelve facetas de los atributos filtrables y filtra con `attr=clave:valor`; las facetas cuentan solo las coincidencias exactas (ADR-027 §8).

## Alternativas descartadas

- **EAV puro** (una fila por producto y atributo): consultas caras y validación dispersa.
- **Columnas por atributo:** exige una migración por cada característica nueva.

## Consecuencias

- El tipo de un valor no lo impone la base, sino la API y el trigger de la definición: una escritura que se salte la API podría guardar un valor del tipo equivocado.
- La faceta de atributo es el caso más caro de la búsqueda con 50.000 productos (ADR-038).

## Verificación

Pruebas de integración y web de atributos (`docs/informes/oleada-3.md`, paso 4) y E2E `attributes.spec.ts` (pasó en las corridas completas de las Oleadas 4 y 5). Rendimiento: ADR-038.

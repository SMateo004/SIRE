# ADR-034: Atributos de producto definidos por el admin

- **Estado**: Propuesto (OLEADA 3).
- **Relacionado**: ADR-027 §6; CLAUDE.md §3 y §5

## Contexto
`attribute_definition` existía en la base y validaba los productos, pero no había forma de crear ni cambiar atributos sin SQL.

## Decisión
1. `GET/POST/PUT/DELETE /atributos`, permiso `atributo.gestionar`. Cambiar y quitar piden motivo y quedan en la auditoría (`attribute.created|updated|deleted`).
2. **La clave y el tipo no se cambian** tras crear (el producto ya guarda valores con esa clave; el trigger de la migración 0013 lo respaldaba).
3. **Lo que un producto usa no se quita de debajo**: un valor de lista en uso (`OPTION_IN_USE`), limitar a categorías que dejan productos con el valor fuera (`CATEGORY_IN_USE`), o quitar un atributo con productos (`ATTRIBUTE_IN_USE`).
4. Una lista exige al menos un valor sin repetir (sin distinguir mayúsculas); los demás tipos no llevan valores.
5. Pasar un atributo a obligatorio no toca los productos existentes: se les exige al guardarlos (S-19).

## Consecuencias
## Uso en el producto y en el buscador (cierre de la Oleada 3)
6. `GET /atributos/definiciones` (`producto.ver`) devuelve las definiciones para quien da de alta o edita productos; administrarlas sigue siendo `atributo.gestionar` (S-24).
7. El alta guiada y la edición dibujan un campo por atributo que aplica a la categoría elegida (texto, número, sí/no o lista). Los obligatorios entran en la lista «falta completar»; la edición envía solo lo que cambió y `null` quita un valor. La API vuelve a validar todo.
8. `GET /catalog/search` devuelve `facets.attributes` con los atributos filtrables y los valores de las coincidencias exactas (S-23); `attr=clave:valor` filtra. La pantalla de búsqueda los muestra como «Filtrar por».

## Consecuencias
Un atributo nuevo se usa y se filtra sin deploy. Los filtros no aparecen en la búsqueda por código ni entre los «Parecidos».

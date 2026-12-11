# ADR-033: Auditoría visible: lectura filtrada y sin costos ni secretos

- **Estado**: Propuesto (OLEADA 3).
- **Relacionado**: ADR-007; ADR-021

## Contexto
La auditoría se escribía (ADR-007, ADR-021) pero nadie podía leerla desde el sistema. Quien tenga `auditoria.ver` no tiene por qué ver costos ni márgenes.

## Decisión
1. `GET /auditoria` y `GET /auditoria/options`, solo `auditoria.ver`, solo de la organización del usuario.
2. Filtros: usuario, acción, categoría, entidad, identificador, desde (inclusivo) y hasta (exclusivo). **Paginación por cursor** opaco `(occurred_at, id)` descendente: sin huecos ni repetidos aunque dos eventos compartan la hora. Un cursor roto da 422 `INVALID_CURSOR`.
3. **Segunda barrera al leer** (`redact`): además de las listas permitidas al escribir (ADR-021), se quitan del `before`/`after`, a cualquier profundidad, los campos prohibidos (contraseña, secreto, token, hash, totp, pin, code) y los que parecen costo o margen (`cost`, `margin`, `loss`, `average`). No se devuelven IP ni navegador.
4. La pantalla muestra el detalle como líneas «campo: valor», nunca JSON crudo, y «Hasta» incluye todo el día en hora de Bolivia.

## Consecuencias
El valor del margen mínimo de una política (`minMargin`) no se ve en la auditoría: se ve en Configuración con `margen.ver`. Si se quiere verlo aquí, es una decisión del dueño (S-20).

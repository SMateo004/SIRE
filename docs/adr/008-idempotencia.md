# ADR-008: Idempotencia de las operaciones de dinero y stock

- **Estado**: Aceptado (escrito el 2026-12-08, a partir de lo implementado en la Oleada 5). La tabla `idempotency_key` existe desde la migración 0001.
- **Relacionado**: `CLAUDE.md` §3; ADR-003, ADR-005; `docs/informes/oleada-5.md` (punto 2)

## Contexto

Un doble clic o un reintento de la red puede repetir una venta, una compra o una transferencia. El README de ADR lo dejaba pendiente («Idempotencia e identificadores»). Este ADR cubre solo la idempotencia; no define una política de identificadores (las tablas usan `uuid_generate_v7()` como clave primaria).

## Decisión

1. **Cabecera `Idempotency-Key`** (un UUID que la web genera por intento) y un interceptor (`apps/api/src/infra/idempotency`) que se aplica a: cobrar una venta, registrar una compra, crear un producto (y el alta guiada), solicitar, enviar y recibir una transferencia, aplicar un lote de precios y cerrar la caja.
2. **La primera petición reserva la clave** en `idempotency_key` (clave primaria `organization_id, user_id, key`) antes de ejecutar. Una segunda con la misma clave y el mismo cuerpo espera (hasta 20 s) y devuelve **la misma respuesta**, con la cabecera `Idempotent-Replayed: true`, sin volver a ejecutar.
3. **La misma clave con otra ruta u otro cuerpo** (hash SHA-256 de la ruta y el cuerpo) es un error 422: una clave sirve para una sola operación.
4. **Si la primera falla, la clave se libera** y el reintento puede ejecutarse. Las claves vencen a las 24 horas.
5. **Sin la cabecera** la petición pasa como siempre: enviar, recibir y cerrar ya son de un solo uso por su máquina de estados.
6. **La web** conserva la clave mientras la petición sigue en curso y 2 minutos tras un corte de red, y bloquea el botón con `loading`.

## Alternativas descartadas

- **Solo bloquear el botón:** no cubre un reintento tras un corte de red ni dos pestañas.
- **Unicidad por contenido (por ejemplo, misma venta en los últimos N segundos):** descarta ventas legítimas idénticas.
- **Exigir la cabecera en todas las rutas:** rompería a los clientes que no la envían; las rutas de un solo uso por estado ya están protegidas.

## Consecuencias

- La tabla crece con cada operación protegida y **no hay una purga de claves vencidas**: en el código solo el interceptor usa `idempotency_key`, y no borra las vencidas (`expires_at` tiene índice). Es una tarea pendiente antes de operar meses con volumen real.
- Una respuesta repetida lleva el cuerpo de la primera, que puede incluir datos que el usuario ya vio; no cruza usuarios (la clave incluye `user_id`).

## Verificación

`apps/api/src/testing/double-submit.int.test.ts`: dos peticiones simultáneas con la misma clave por operación dan la misma respuesta (9 tests), y `client.test.ts` de la web. Corridos en PostgreSQL 16 de la PC de desarrollo (`docs/informes/oleada-5.md`).

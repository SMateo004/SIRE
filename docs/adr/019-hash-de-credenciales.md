# ADR-019: Hash de contraseñas y PIN con argon2id

- **Estado**: Aceptado (2026-10-27, 0A.5). El ADR-005 (autenticación), todavía sin escribir, lo cita y no lo repite.
- **Relacionado**: `CLAUDE.md` §8 ("contraseñas con argon2/bcrypt"); `docs/inventario-implementacion.md` AUTH-01, AUTH-10, SEC-01; ADR-018

## Contexto

0A.5 necesita guardar la contraseña del primer administrador (`create-admin`) antes de que exista la autenticación (0B). El algoritmo y los parámetros de hash se deciden una sola vez: un cambio posterior obliga a regenerar todos los hashes. `CLAUDE.md` admite argon2 o bcrypt; el inventario fijó argon2id.

## Decisión

1. **Algoritmo:** argon2id, para contraseñas y para el PIN de ADR-018.
2. **Librería:** `@node-rs/argon2` (2.2.2). Trae binarios precompilados para Windows, Linux glibc y Alpine (musl), sin compilar al instalar ni scripts de instalación.
3. **Parámetros:** el mínimo de OWASP para argon2id: `m = 19456` KiB, `t = 2`, `p = 1`, hash de 32 bytes y sal de 16 bytes generada por la librería, guardados en formato PHC (`$argon2id$v=19$m=…`).
   - Antes del piloto se **calibran en el servidor de producción** (más memoria o pasadas hasta ~250 ms por hash). Subirlos no rompe nada.
4. **Un solo lugar:** `PasswordHasher` (`apps/api/src/infra/crypto`) hace hash, verificación y `needsRehash`.
   - Un hash ilegible cuenta como "no coincide", nunca como error visible.
   - `needsRehash` detecta hashes con parámetros más débiles: el login (0B) los regenera después de una verificación correcta.
5. **Contraseñas temporales:** `generateTemporaryPassword` genera 20 caracteres (~120 bits) de un alfabeto sin caracteres ambiguos, sin sesgo de módulo. El usuario queda en `PENDING_PASSWORD_CHANGE`.
6. **Nunca en claro:** ni la contraseña ni el hash se escriben en logs ni en `audit_event` (ADR-007, SEC-10).

## Alternativas descartadas

- **bcrypt:** trunca la contraseña a 72 bytes y no tiene costo de memoria, así que es más barato de atacar con GPU.
- **`argon2` (node-gyp):** cae en compilación nativa en algunos entornos; en Windows y Alpine es más frágil de instalar.
- **Implementación en WASM:** más lenta, y con eso se bajan los parámetros para el mismo tiempo.

## Consecuencias

- La imagen Docker de la API trae el binario de la plataforma (unos MB).
- Cada hash usa ~19 MiB durante ~decenas de ms; el login necesita rate limiting (SEC-07) para que no se convierta en una vía de agotamiento de memoria.

## Verificación

- Unit: el hash tiene el prefijo `$argon2id$v=19$m=19456,t=2,p=1$` y no contiene la contraseña; verificación correcta e incorrecta; hash ilegible → `false`; `needsRehash` con parámetros más débiles.
- Integración (0A.5): el hash que guarda `create-admin` verifica la contraseña temporal, y el evento de auditoría no contiene ni la contraseña ni el hash.

# Registro de decisiones (ADR)

Cada ADR ocupa una página y sigue esta estructura: **Contexto → Decisión → Alternativas descartadas → Consecuencias → Verificación**. Un ADR aceptado no se edita para cambiar la decisión: se escribe uno nuevo que lo reemplace y se marca el anterior como "Reemplazado por ADR-NNN". El orden y el momento de cada ADR están en `docs/arranque.md` §2.

| # | Título | Estado |
|---|---|---|
| 001 | [Monolito modular y límites entre módulos](001-monolito-modular.md) | Aceptado |
| 002 | [Stack y herramientas](002-stack.md) | Aceptado |
| 003 | [Stock por kardex](003-stock-por-kardex.md) | Aceptado (escrito el 2026-12-08, a partir de lo implementado); respeta ADR-016 |
| 004 | [Dinero, moneda y cantidades](004-dinero-y-moneda.md) | Aceptado; su sección "Margen" está reemplazada por ADR-015 |
| 005 | [Autenticación y sesiones](005-autenticacion-y-sesiones.md) | Aceptado (0B.0); §4 reemplazada por ADR-023 |
| 006 | [Autorización (RBAC que deniega por defecto)](006-autorizacion.md) | Aceptado (0B.0) |
| 007 | [Auditoría inmutable](007-auditoria-inmutable.md) | Aceptado |
| 008 | [Idempotencia de las operaciones de dinero y stock](008-idempotencia.md) | Aceptado (escrito el 2026-12-08, Oleada 5). No define identificadores |
| 009 | Estrategia offline (móvil fuera del MVP) | **Sin usar.** Número reservado: D-02 deja el offline fuera del MVP y no hay decisión que documentar. `docs/arranque.md` también cita «ADR-009» para el cascarón web, que quedó en ADR-010 y ADR-030 |
| 010 | [Sistema de diseño mínimo del cascarón web](010-sistema-de-diseno.md) | Propuesto (bloque 2 del cascarón); presupuestos de rendimiento sin definir |
| 011 | [Atributos configurables en JSONB](011-atributos-configurables-jsonb.md) | Aceptado (escrito el 2026-12-08; recoge ADR-027 §6 y ADR-034). `docs/inventario-implementacion.md` FE-08 cita «ADR-011» para un presupuesto de rendimiento web que no se escribió |
| 012 | [Búsqueda en PostgreSQL](012-busqueda-en-postgresql.md) | Aceptado (escrito el 2026-12-08); excepciones de rendimiento en ADR-038 |
| 013 | [Despliegue, entornos y respaldos](013-despliegue-entornos-y-respaldos.md) | Aceptado como diseño; sin verificar contra Render ni Docker |
| 014 | [Nombres conceptuales (español) y físicos (inglés)](014-nombres-conceptuales-y-fisicos.md) | Aceptado (HITO 1) |
| 015 | [Cargas tributarias configurables y fórmula de margen](015-cargas-tributarias-y-margen.md) | Aceptado condicionado: fórmula de margen pendiente de contador |
| 016 | [Ubicación única por producto y sucursal, y EN_TRÁNSITO](016-ubicacion-unica-y-en-transito.md) | Aceptado (HITO 1) |
| 017 | [Política de margen mínimo y aprobación de precios (F13)](017-politica-de-margen-y-precio.md) | Aceptado (HITO 1) |
| 017 | [Transferencias entre sucursales con tránsito en el kardex](017-transferencias.md) | Aceptada (Oleada 2). **Mismo número que la fila anterior**: ver «Notas de numeración» |
| 018 | [Estaciones compartidas y PIN por vendedor](018-estaciones-y-pin.md) | Aceptado (HITO 1) |
| 019 | [Hash de contraseñas y PIN con argon2id](019-hash-de-credenciales.md) | Aceptado (0A.5) |
| 020 | [Segundo factor TOTP para administradores](020-2fa-totp-admin.md) | Aceptado (0B.0); §5 reemplazada por ADR-025 |
| 021 | [Eventos de auditoría y lista permitida de campos](021-eventos-de-auditoria.md) | Aceptado (0B.0); complementa ADR-007 |
| 022 | [Margen de gracia en la rotación del refresh token](022-margen-de-gracia-del-refresh.md) | Propuesto; no implementado |
| 023 | [Retraso "no antes de" por cuenta en lugar del bloqueo duro](023-retraso-por-cuenta-sin-bloqueo.md) | Propuesto (0B.3b); reemplaza ADR-005 §4 |
| 024 | [Cambio y reset de contraseña, y rutas por alcance del token](024-cambio-y-reset-de-contrasena.md) | Aceptado (0B.4); complementa ADR-005 §1 y §6 |
| 025 | [Códigos de recuperación con HMAC-SHA256 y paso reciente con TOTP](025-codigos-de-recuperacion-y-paso-reciente.md) | Aceptado (para 0B.5); reemplaza ADR-020 §5 |
| 026 | — | **Sin usar.** Número reservado: ningún documento ni rama lo cita |
| 027 | [Catálogo: productos, códigos, vehículos, compatibilidad, equivalencias y atributos](027-catalogo.md) | Propuesto (para el HITO 4) |
| 028 | Impuestos con crédito fiscal y margen | **No está en esta rama.** Propuesta sin aceptar en las ramas `docs/ruta-urgente` y `docs/piloto-respuestas-dueno` (ver `docs/decisiones-piloto.md`). Reemplazaría la fórmula de ADR-015 si el contador la valida |
| 029 | Autorización bajo margen por permiso | **No está en esta rama.** Propuesta sin aceptar en las mismas ramas; agrega un interruptor del ADMIN a la autorización de ADR-018 |
| 030 | [Librerías del cascarón web y QR del 2FA](030-librerias-del-cascaron-web.md) | Propuesto (W-02) |
| 031 | [Quién puede enrolar el 2FA](031-paso-reciente-para-enrolar-2fa.md) | Aceptado (opción C) |
| 032 | [Usuarios y roles desde la interfaz, solo ADMIN](032-usuarios-y-roles-desde-la-interfaz.md) | Propuesto (OLEADA 3) |
| 033 | [Auditoría visible: lectura filtrada y sin costos ni secretos](033-auditoria-visible.md) | Propuesto (OLEADA 3) |
| 034 | [Atributos de producto definidos por el admin](034-atributos-de-producto.md) | Propuesto (OLEADA 3) |
| 035 | Alcance del piloto | **Sin usar.** `docs/decisiones-piloto.md` lo anuncia pero no existe en ninguna rama |
| 036 | Permisos de transferencia por defecto | **Sin usar.** Anunciado en `docs/decisiones-piloto.md`; no se escribió como ADR |
| 037 | [Librerías del importador de Excel y CSV](037-librerias-del-importador.md) | Propuesto (IMP-01) |
| 038 | [Excepción conocida al p95 < 300 ms de la búsqueda con 50.000 productos](038-excepcion-rendimiento-busqueda.md) | Aceptada (2026-12-08) |

## Notas de numeración

- **Dos archivos llevan el número 017:** `017-politica-de-margen-y-precio.md` (HITO 1) y `017-transferencias.md` (Oleada 2). Los dos se citan como «ADR-017»; hay que mirar el contexto para saber cuál. No se renumeró para no romper enlaces; un ADR nuevo no debe reutilizar el número.
- **Escritos después del código (2026-12-08):** 003, 008, 011, 012 y 013 se redactaron a partir de lo implementado y de los documentos existentes, no antes de construirlo. Dicen lo que hay, incluidas sus limitaciones.
- **Estados desactualizados:** varios ADR siguen marcados «Propuesto» (010, 022, 023, 027, 030, 032, 033, 034, 037) aunque lo que describen ya está implementado, salvo 022 (no implementado). Nadie los aceptó formalmente; aceptarlos es una decisión del responsable.
- **Números sin usar:** 009, 026, 035 y 036. No se reutilizan.

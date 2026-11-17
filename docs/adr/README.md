# Registro de decisiones (ADR)

Cada ADR ocupa una página y sigue esta estructura: **Contexto → Decisión → Alternativas descartadas → Consecuencias → Verificación**. Un ADR aceptado no se edita para cambiar la decisión: se escribe uno nuevo que lo reemplace y se marca el anterior como "Reemplazado por ADR-NNN". El orden y el momento de cada ADR están en `docs/arranque.md` §2.

| # | Título | Estado |
|---|---|---|
| 001 | [Monolito modular y límites entre módulos](001-monolito-modular.md) | Aceptado |
| 002 | [Stack y herramientas](002-stack.md) | Aceptado |
| 003 | Stock por kardex | Pendiente (0B.6); debe respetar ADR-016 |
| 004 | [Dinero, moneda y cantidades](004-dinero-y-moneda.md) | Aceptado; su sección "Margen" está reemplazada por ADR-015 |
| 005 | [Autenticación y sesiones](005-autenticacion-y-sesiones.md) | Aceptado (0B.0); §4 reemplazada por ADR-023 |
| 006 | [Autorización (RBAC que deniega por defecto)](006-autorizacion.md) | Aceptado (0B.0) |
| 007 | [Auditoría inmutable](007-auditoria-inmutable.md) | Aceptado |
| 008 | Idempotencia e identificadores | Pendiente (HITO 5/6; fuera de 0B) |
| 009 | Estrategia offline (móvil fuera del MVP) | Pendiente; D-02 deja el offline fuera del MVP |
| 010 | [Sistema de diseño mínimo del cascarón web](010-sistema-de-diseno.md) | Propuesto (bloque 2 del cascarón); presupuestos de rendimiento sin definir |
| 011 | Atributos configurables en JSONB | Pendiente (antes de la Fase 1) |
| 012 | Búsqueda en PostgreSQL | Pendiente (antes de la Fase 1) |
| 013 | Despliegue, entornos y backups | Pendiente |
| 014 | [Nombres conceptuales (español) y físicos (inglés)](014-nombres-conceptuales-y-fisicos.md) | Aceptado (HITO 1) |
| 015 | [Cargas tributarias configurables y fórmula de margen](015-cargas-tributarias-y-margen.md) | Aceptado condicionado: fórmula de margen pendiente de contador |
| 016 | [Ubicación única por producto y sucursal, y EN_TRÁNSITO](016-ubicacion-unica-y-en-transito.md) | Aceptado (HITO 1) |
| 017 | [Política de margen mínimo y aprobación de precios (F13)](017-politica-de-margen-y-precio.md) | Aceptado (HITO 1) |
| 018 | [Estaciones compartidas y PIN por vendedor](018-estaciones-y-pin.md) | Aceptado (HITO 1) |
| 019 | [Hash de contraseñas y PIN con argon2id](019-hash-de-credenciales.md) | Aceptado (0A.5) |
| 020 | [Segundo factor TOTP para administradores](020-2fa-totp-admin.md) | Aceptado (0B.0); §5 reemplazada por ADR-025 |
| 021 | [Eventos de auditoría y lista permitida de campos](021-eventos-de-auditoria.md) | Aceptado (0B.0); complementa ADR-007 |
| 022 | [Margen de gracia en la rotación del refresh token](022-margen-de-gracia-del-refresh.md) | Propuesto; no implementado |
| 023 | [Retraso "no antes de" por cuenta en lugar del bloqueo duro](023-retraso-por-cuenta-sin-bloqueo.md) | Propuesto (0B.3b); reemplaza ADR-005 §4 |
| 024 | [Cambio y reset de contraseña, y rutas por alcance del token](024-cambio-y-reset-de-contrasena.md) | Aceptado (0B.4); complementa ADR-005 §1 y §6 |
| 025 | [Códigos de recuperación con HMAC-SHA256 y paso reciente con TOTP](025-codigos-de-recuperacion-y-paso-reciente.md) | Aceptado (para 0B.5); reemplaza ADR-020 §5 |
| 027 | [Catálogo: productos, códigos, vehículos, compatibilidad, equivalencias y atributos](027-catalogo.md) | Propuesto (para el HITO 4) |
| 030 | [Librerías del cascarón web y QR del 2FA](030-librerias-del-cascaron-web.md) | Propuesto (W-02) |
| 031 | [Quién puede enrolar el 2FA](031-paso-reciente-para-enrolar-2fa.md) | Aceptado (opción C) |
| 037 | [Librerías del importador de Excel y CSV](037-librerias-del-importador.md) | Propuesto (IMP-01) |

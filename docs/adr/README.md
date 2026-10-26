# Registro de decisiones (ADR)

Cada ADR ocupa una página y sigue esta estructura: **Contexto → Decisión → Alternativas descartadas → Consecuencias → Verificación**. Un ADR aceptado no se edita para cambiar la decisión: se escribe uno nuevo que lo reemplace y se marca el anterior como "Reemplazado por ADR-NNN". El orden y el momento de cada ADR están en `docs/arranque.md` §2.

| # | Título | Estado |
|---|---|---|
| 001 | [Monolito modular y límites entre módulos](001-monolito-modular.md) | Aceptado |
| 002 | [Stack y herramientas](002-stack.md) | Aceptado |
| 003 | Stock por kardex | Pendiente (0B.6) |
| 004 | [Dinero, moneda y cantidades](004-dinero-y-moneda.md) | Aceptado (margen como [SUPUESTO] hasta confirmar E-01/E-02) |
| 005 | Autenticación y sesiones | Pendiente (antes de 0B.1) |
| 006 | Autorización | Pendiente (antes de 0B.2) |
| 007 | [Auditoría inmutable](007-auditoria-inmutable.md) | Aceptado |
| 008 | Idempotencia e identificadores | Pendiente (antes de 0B.4) |
| 009 | Estrategia offline (móvil fuera del MVP) | Pendiente (definitivo con E-25) |
| 010 | Sistema de diseño y presupuesto de rendimiento | Pendiente (antes de 0B.5) |
| 011 | Atributos configurables en JSONB | Pendiente (antes de la Fase 1) |
| 012 | Búsqueda en PostgreSQL | Pendiente (antes de la Fase 1) |
| 013 | Despliegue, entornos y backups | Pendiente |

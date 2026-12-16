# ADR-013: Despliegue, entornos y respaldos

- **Estado**: Aceptado como diseño; **no se verificó contra Render ni con Docker** (escrito el 2026-12-08, a partir de `render.yaml`, `apps/api/Dockerfile`, `docker-compose.yml`, `docs/despliegue.md`, `docs/respaldos.md` y PD-17 a PD-20 de `docs/decisiones-piloto.md`).
- **Relacionado**: `CLAUDE.md` §5 («Docker + un VPS o PaaS; backups diarios automáticos»); ADR-001, ADR-005; `docs/despliegue.md`, `docs/respaldos.md`, `docs/monitoreo.md`

## Contexto

`CLAUDE.md` §5 pide Docker, un VPS o PaaS y copias diarias de la base desde el primer día. El piloto corre en dos entornos: la PC de la tienda o de demostración (Compose, o Node y PostgreSQL de Windows sin Docker) y Render.

## Decisión

1. **Un solo origen en Render (PD-19):** un servicio web construido desde `apps/api/Dockerfile` sirve la API y, con `WEB_ROOT`, la web compilada. La cookie de refresh (`__Secure-sisrep_rt`, `SameSite=Strict`) y el chequeo de origen de `/auth` no necesitan CORS. En Compose no se fija `WEB_ROOT`: Caddy sirve la web y hace de proxy.
2. **Base:** PostgreSQL 17 administrada, solo con conexiones internas. Dos roles de base (PD-18): `app_owner` (migraciones) y `app_rw` (la aplicación, sin permisos de cambio sobre las tablas inmutables). El pre-despliegue corre el bootstrap de roles (idempotente) y las migraciones, y si falla no arranca nada.
3. **Imagen:** multietapa (dependencias de producción aparte, solo `dist/` compilados), usuario no root, con migraciones y bootstrap dentro.
4. **Una sola instancia** (`numInstances: 1`): los trabajos del importador corren en el proceso.
5. **IP del cliente (PD-17):** `TRUST_PROXY=hops:1` detrás del balanceador de Render; en Compose, la IP fija de Caddy.
6. **Respaldos:** los de Render (recuperación a un momento dado y exportaciones diarias, según su documentación) más una copia propia semanal fuera de Render; en la PC local, `pnpm backup` programado a diario con prueba de restauración semanal (`docs/runbooks/respaldo-programado.md`). Se restaura siempre a una base nueva. Las llaves del 2FA se respaldan aparte de la base (ADR-025).
7. **Migraciones solo hacia adelante y compatibles con la versión anterior** (agregar sí; renombrar o borrar, en dos despliegues).

## Alternativas descartadas

- **Caddy como servicio web y la API privada, sitio estático con *rewrite*, o dos orígenes con CORS:** ver la tabla de `docs/despliegue.md`.
- **Plan gratis de Render:** no admite el pre-despliegue, apaga el servicio y su base vence.
- **Escalar a varias instancias:** exige antes mover los trabajos del importador a una cola.

## Consecuencias

- Todo lo que depende de Render o de Docker está sin comprobar (lista en `docs/despliegue.md`, «Lo que no se pudo verificar»).
- No hay alertas activas: si falla un respaldo se ve en `pnpm estado` y en los logs.
- Las condiciones de exposición con datos reales están en `ESTADO.md` («Notas de despliegue»).

## Verificación

Verificado en la PC de desarrollo: migraciones desde cero y desde 27 en PostgreSQL 16 y 17 de Windows, y la web servida por la API en un solo origen (28 de 28 en la Oleada 5b). **No verificado:** la imagen Docker, Render, `postgres:17-alpine`. Detalle y comandos en `docs/despliegue.md`.

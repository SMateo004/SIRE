# @sisrep/db

Esquema, migraciones y seeds de PostgreSQL (ADR-001, ADR-002).

## Comandos

```bash
pnpm db:migrate     # aplica las migraciones pendientes (como app_owner)
pnpm db:reset       # borra todo y vuelve a migrar; prohibido con NODE_ENV=production
pnpm --filter @sisrep/db db:generate -- --name=<nombre>            # migración desde el esquema TS
pnpm --filter @sisrep/db db:generate -- --custom --name=<nombre>   # migración SQL a mano
pnpm --filter @sisrep/db test:int   # tests contra PostgreSQL real (requiere Docker)
pnpm test:perf      # p95 del buscador; 5.000 productos ficticios en local y 50.000 en CI (PERF_PRODUCT_COUNT cambia el tamaño; requiere Docker)
```

`@sisrep/db/testing` exporta el helper de Testcontainers (`startTestDatabase`) **directamente desde el fuente TS**. Es solo para tests: Vitest lo transforma, `tsconfig.build.json` lo excluye y `pnpm verify:dist` falla si llega a `dist/`.

Sin `MIGRATION_DATABASE_URL`, los scripts usan los valores de desarrollo de `docker-compose.yml`, con `DB_PORT` y `APP_OWNER_PASSWORD` tomados del entorno o de `.env`. En Docker Compose, el servicio `migrate` corre antes que la API.

## Convenciones

- Los identificadores de la base van en inglés y en `snake_case` (ADR-001). El esquema TS usa camelCase y Drizzle lo convierte (`casing: 'snake_case'` en `drizzle.config.ts` y en `createDatabase`).
- Toda estructura nace de una migración versionada; nunca se cambia la base a mano (`CLAUDE.md` §8). Lo que Drizzle no expresa (funciones, triggers, `REVOKE`) va en migraciones `--custom`.
- Las migraciones se aplican como `app_owner`. La aplicación se conecta como `app_rw`, que recibe SELECT/INSERT/UPDATE/DELETE por privilegios por defecto, nunca crea objetos y pierde UPDATE/DELETE/TRUNCATE en las tablas de solo inserción.
- Los IDs son UUIDv7 (`uuid_generate_v7()`).
- El dinero y las cantidades usan `numeric`, con los tipos definidos en ADR-004.

## Migraciones

| Archivo | Contenido |
|---|---|
| `0000_foundation.sql` | Extensiones `pg_trgm`, `unaccent`, `pgcrypto`; `immutable_unaccent`, `uuid_generate_v7`, `forbid_mutation`, `set_updated_at`; privilegios por defecto para `app_rw` |
| `0001_tenancy_identity_platform.sql` | Tablas de la Fase 0A (generadas desde `src/schema`) |
| `0002_guards.sql` | Inmutabilidad de `audit_event` (REVOKE + triggers) y triggers de `updated_at` |
| `0003_rbac_workstation.sql` | Roles por alcance (`scope`, `system_key`), `user_role_assignment` en lugar de `user_branch_role`, `workstation` y `workstation_user`, sus triggers de consistencia y el catálogo de 49 permisos (ADR-006, ADR-018) |
| `0009_catalog.sql` | Catálogo (ADR-027): `product`, `product_code`, `category`, `brand`, `unit`, `vehicle`, `product_compatibility`, `product_equivalence` y su vista, `attribute_definition`; `normalize_code()`; SKU generado cuando falta y código INTERNAL automático; productos sin DELETE ni TRUNCATE |

El inventario (`docs/inventario-implementacion.md` §3) numeraba esto como 0001–0007. Quedó agrupado en tres archivos con el mismo contenido. El catálogo de permisos se siembra en 0003 desde `PERMISSIONS` de `@sisrep/shared`.

0003 se generó con `drizzle-kit generate` en dos pasadas (primero las bajas y después las altas), porque drizzle-kit pide confirmar de forma interactiva si una tabla nueva es un renombre. Los triggers y la siembra se agregaron a mano.

## Correspondencia conceptual → física

La única fuente es [`docs/equivalencias-tablas.md`](../../docs/equivalencias-tablas.md) (ADR-014).

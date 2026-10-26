# ADR-001: Monolito modular y límites entre módulos

- **Estado**: Aceptado (2026-10-25)
- **Relacionado**: `CLAUDE.md` §5; ADR-002, ADR-003, ADR-006

## Contexto

Es un sistema para una sola tienda con varias sucursales, construido por un equipo de 1 o 2 personas y con plazo agresivo. `CLAUDE.md` §5 pide un monolito modular, sin microservicios, y fija los módulos. La escala real es de decenas de miles de productos y pocas decenas de usuarios a la vez, algo que una sola base PostgreSQL resuelve sin problema [probable].

## Decisión

1. **Un solo proceso de API** (`apps/api`) y **una sola base PostgreSQL**. El frontend es una SPA web aparte (`apps/web`); la versión móvil está fuera del MVP (revisión 2026-10-25).
2. **Monorepo pnpm**:
   ```
   apps/api   apps/web   packages/shared   packages/db   infra/   docs/
   ```
3. **Módulos de la API** (`apps/api/src/modules/<modulo>`), con nombres técnicos en inglés según `CLAUDE.md` §8:

   | CLAUDE.md §5 | Carpeta | CLAUDE.md §5 | Carpeta |
   |---|---|---|---|
   | auth | `auth` | inventario | `inventory` |
   | usuarios-roles | `users` | compras | `purchasing` |
   | sucursales | `branches` | ventas | `sales` |
   | catalogo | `catalog` | clientes | `customers` |
   | vehiculos | `vehicles` | reportes | `reports` |
   | compatibilidad | `compatibility` | auditoria | `audit` |
   | equivalencias | `equivalences` | configuracion | `settings` |

4. **Reglas de límite**:
   - Un módulo solo lee y escribe **sus propias tablas**. Para todo lo demás llama al `*Service` público del otro módulo, que se exporta en su `index.ts`.
   - Nada se importa desde rutas internas de otro módulo (`modules/x/internal/**`). Lo controla `eslint-plugin-boundaries` y la violación hace fallar CI.
   - Las operaciones que cruzan módulos en una sola transacción (por ejemplo, venta → stock → auditoría) reciben un `UnitOfWork` (transacción de Drizzle) como primer argumento. Ningún service abre su propia transacción si ya recibió una.
   - `packages/shared` contiene solo lo que comparten la API y la web: esquemas zod, el catálogo de permisos, tipos y utilidades de dinero. No tiene lógica de negocio con estado.
5. **Nombres en la base de datos**: en inglés y `snake_case` (`branch`, `product`, `product_code`, `stock_movement`, `stock_balance`, `audit_event`…). El modelo de `CLAUDE.md` §6 sigue valiendo como **modelo conceptual**; la correspondencia exacta se documenta en `packages/db/README.md`. La UI, los mensajes y la documentación siguen en español.

## Alternativas descartadas

- **Microservicios**: los prohíbe `CLAUDE.md` §9, y agregarían red, despliegue y consistencia distribuida sin necesidad.
- **Monolito sin límites**: es lo más rápido al principio, pero el stock y los costos terminarían modificados desde cualquier lado. Eso choca con la regla de `CLAUDE.md` de que todo stock pasa por el kardex.
- **Tablas en español**: van contra la convención de `CLAUDE.md` §8. Se descarta aunque `CLAUDE.md` §6 use nombres en español.

## Consecuencias

- Separar un módulo en el futuro sería posible porque los límites ya existen, aunque no está previsto.
- Las transacciones que cruzan módulos son explícitas y fáciles de revisar.
- Hay que mantener la tabla de correspondencia entre los nombres conceptuales y los físicos.

## Verificación

- CI corre `eslint` con la regla de límites; un import prohibido hace fallar el PR.
- Un test de arquitectura (fase 0A.4) recorre `modules/*` y verifica que cada módulo exporta su API pública solo desde `index.ts`.

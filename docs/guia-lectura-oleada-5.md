# Guía de lectura: Oleada 5 (calidad y resiliencia)

Orden sugerido, de lo que más importa a lo que menos.

1. [`docs/informes/oleada-5.md`](informes/oleada-5.md): qué se hizo, las cifras (mutación, rendimiento, estabilidad) y **lo que no se verificó**. Diez minutos.
2. La tabla de rendimiento y la nota «No cumplido»: las búsquedas de texto que coinciden con todo el catálogo siguen sobre 300 ms.
3. La sección «Restos en la PC»: cuatro bases de prueba, un archivo vacío en `E:\` y `E:\pg17` por limpiar a mano.

## Código

| Qué | Dónde |
|---|---|
| Idempotencia (servidor) | `apps/api/src/infra/idempotency/` |
| Idempotencia (web) | `apps/web/src/api/client.ts` y `client.test.ts` («idempotencia (doble envío)») |
| Doble envío, dos peticiones simultáneas | `apps/api/src/testing/double-submit.int.test.ts` |
| Carreras entre operaciones | `apps/api/src/modules/sales/cross-race.int.test.ts` |
| Recorrido de todas las rutas | `apps/api/src/modules/access/route-walk.int.test.ts` |
| Cabeceras de seguridad | `apps/api/src/infra/http/security-headers.ts` y `access/security-headers.int.test.ts` |
| Archivos hostiles del importador | `apps/api/src/modules/catalog-import/hostile-files.test.ts` |
| Medición de lecturas con 50.000 productos | `apps/api/src/testing/perf-reads.ts`, `catalog-import/import-performance.int.test.ts` |
| Búsqueda de texto (orden de los exactos) | `apps/api/src/modules/catalog/internal/search.service.ts` |
| Herramienta de mutación | `scripts/mutar.mjs` (`--ids`, `--pre`) |
| Tests nacidos de la mutación | `sales/domain.limits.test.ts`, `auth/internal/auth-policy.limits.test.ts`, `purchases/costing.test.ts` (final), `*ProductScreen*`, `GuidedCreate`, `PurchaseScreen`, `CashScreen`, `ReversalScreen` |
| Accesibilidad completa | `apps/web/e2e/a11y-completo.spec.ts` |
| Reinicio de la API a mitad de una venta | `apps/web/e2e/zz-restart.spec.ts` (solo Windows) |
| Panel de cobro en pantallas angostas | `apps/web/src/screens/sale/SaleScreen.module.css` |

## Comandos

Mutar un archivo (en un worktree aparte, con `packages/shared` y `packages/db` compilados):

```powershell
node scripts/mutar.mjs --file apps/api/src/modules/sales/internal/domain/sale.ts --cwd apps/api --tests "src/modules/sales/domain.test.ts" --out E:/tmp/mut.jsonl
```

E2E completo sin Docker:

```powershell
$env:E2E_CHANNEL = 'msedge'; node scripts/e2e-local.mjs C:\secretos\sisrep-db-url.txt
```

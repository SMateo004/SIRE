# Guía de lectura: Oleada 5b

1. [`docs/informes/oleada-5b.md`](informes/oleada-5b.md): cifras y lo no verificado.
2. `apps/api/src/modules/inventory/internal/stock.service.ts` (`listStock`) y `packages/db/migrations/0032_stock_list_indexes.sql`.
3. `apps/api/src/modules/catalog/internal/search.service.ts` y `packages/shared/src/catalog-search.ts` (`facets`); `apps/web/src/screens/search/SearchScreen.tsx`.
4. `apps/api/src/testing/perf-reads.ts` y `catalog-import/import-performance.int.test.ts` (falla por encima de 300 ms).
5. `scripts/mutar.mjs` (`--kinds`, `--sample`, `--seed`, `--count`).
6. Tests nuevos: `GuidedCreate.test.tsx`, `ProductScreen.test.tsx`, `PurchaseScreen.test.tsx`, `ReversalScreen.test.tsx`, `password-policy.test.ts`.

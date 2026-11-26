import { defineConfig } from 'vitest/config';

// Tests contra PostgreSQL real (Testcontainers): pnpm test:int.
// Configuración aparte, sin mergeConfig: este concatena include/exclude y dejaría fuera los *.int.test.ts.
export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    include: ['src/**/*.int.test.ts'],
    // 120 s: los tests de trabajos de importación esperan hasta 60 s a que terminen (JOB_WAIT_MS).
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});

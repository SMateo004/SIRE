import { defineConfig } from 'vitest/config';

// Prueba de rendimiento del buscador: aparte de test:int porque carga miles de filas.
export default defineConfig({
  test: {
    include: ['src/**/*.perf.test.ts'],
    hookTimeout: 600_000,
    testTimeout: 600_000,
  },
});

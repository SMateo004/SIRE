import { defineConfig } from 'vitest/config';

// Unitarios de packages/db: sin base de datos ni Docker.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.int.test.ts', 'src/**/*.perf.test.ts'],
  },
});

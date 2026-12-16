import { defineConfig } from 'vitest/config';
import { dockerForTests, skippedSuitesMessage } from './src/testing/docker-status.js';

// Sin Docker, no se incluye ningún archivo: las suites se omiten con un mensaje, sin fallar.
const docker = dockerForTests();
if (!docker.available) console.warn(skippedSuitesMessage('rendimiento del buscador', docker));

// Prueba de rendimiento del buscador: aparte de test:int porque carga miles de filas.
export default defineConfig({
  test: {
    include: docker.available ? ['src/**/*.perf.test.ts'] : [],
    passWithNoTests: !docker.available,
    hookTimeout: 600_000,
    testTimeout: 600_000,
  },
});

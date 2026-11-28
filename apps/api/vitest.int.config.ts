import { defineConfig } from 'vitest/config';
import {
  dockerForTests,
  skippedSuitesMessage,
} from '../../packages/db/src/testing/docker-status.js';

// Sin Docker, no se incluye ningún archivo: las suites se omiten con un mensaje, sin fallar.
const docker = dockerForTests();
if (!docker.available) console.warn(skippedSuitesMessage('integración de la API', docker));

// Tests contra PostgreSQL real (Testcontainers): pnpm test:int.
// Configuración aparte, sin mergeConfig: este concatena include/exclude y dejaría fuera los *.int.test.ts.
export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    include: docker.available ? ['src/**/*.int.test.ts'] : [],
    passWithNoTests: !docker.available,
    // 120 s: los tests de trabajos de importación esperan hasta 60 s a que terminen (JOB_WAIT_MS).
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});

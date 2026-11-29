import { defineConfig } from 'vitest/config';
import { dockerForTests, skippedSuitesMessage } from './src/testing/docker-status.js';

// Sin Docker, no se incluye ningún archivo: las suites se omiten con un mensaje, sin fallar.
const docker = dockerForTests();
if (!docker.available) console.warn(skippedSuitesMessage('integración de la base', docker));

export default defineConfig({
  test: {
    include: docker.available ? ['src/**/*.int.test.ts'] : [],
    passWithNoTests: !docker.available,
    // Levantar el contenedor de PostgreSQL puede tardar en la primera descarga de la imagen.
    hookTimeout: 180_000,
    testTimeout: 30_000,
  },
});

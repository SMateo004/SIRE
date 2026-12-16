import { defineConfig } from 'vitest/config';
import { dockerForTests, skippedSuitesMessage } from './src/testing/docker-status.js';
import { LOCAL_EXCLUDED } from './src/testing/local-postgres.js';

// Sin Docker, no se incluye ningún archivo: las suites se omiten con un mensaje, sin fallar.
const docker = dockerForTests();
if (!docker.available) console.warn(skippedSuitesMessage('integración de la base', docker));
// Contra un PostgreSQL local compartido, sin las suites que necesitan un clúster propio.
const local = Boolean(process.env['DATABASE_URL']);
if (local) {
  console.warn(
    `Con DATABASE_URL se omite ${LOCAL_EXCLUDED.join(', ')}: necesita un clúster propio (corre en el CI).`,
  );
}

export default defineConfig({
  test: {
    include: docker.available ? ['src/**/*.int.test.ts'] : [],
    exclude: local ? ['**/node_modules/**', ...LOCAL_EXCLUDED] : ['**/node_modules/**'],
    passWithNoTests: !docker.available,
    // Levantar el contenedor de PostgreSQL puede tardar en la primera descarga de la imagen.
    hookTimeout: 180_000,
    testTimeout: 30_000,
  },
});

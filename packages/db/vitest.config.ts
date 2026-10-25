import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts'],
    // Levantar el contenedor de PostgreSQL puede tardar en la primera descarga de la imagen.
    hookTimeout: 180_000,
    testTimeout: 30_000,
  },
});

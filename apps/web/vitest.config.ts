import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Sin esto Vitest vacía los .css, y los tests de tokens leen su contenido con ?raw.
    css: true,
  },
});

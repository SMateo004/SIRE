import { defineConfig } from 'vitest/config';

// Oxc (el transformador de Vite) emite la metadata de decoradores que necesita la DI de NestJS.
export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.int.test.ts'],
    // El primer arranque de NestJS en Windows puede tardar varios segundos; en CI (Linux) es inmediato.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

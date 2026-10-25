import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**'] },

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: globals.node,
    },
  },
  {
    files: ['apps/web/src/**'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Archivos de configuración fuera de los tsconfig de cada app: lint sin información de tipos.
    files: ['**/*.js', '**/vite.config.ts', '**/vitest.config.ts', '**/drizzle.config.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // ADR-001: un módulo de la API solo se importa desde otro a través de su index.ts.
  {
    files: ['apps/api/src/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { project: 'apps/api/tsconfig.json' },
      },
      'boundaries/elements': [
        { type: 'api-module', pattern: 'apps/api/src/modules/*', capture: ['name'] },
      ],
    },
    rules: {
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            {
              from: { element: { type: 'api-module' } },
              allow: { to: { element: { type: 'api-module', fileInternalPath: 'index.ts' } } },
            },
          ],
        },
      ],
    },
  },
  // Los archivos de la raíz de la API (main.ts, app.module.ts) no son módulos: misma regla con imports restringidos.
  {
    files: ['apps/api/src/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['./modules/*/*', '!./modules/*/index.js'],
              message: 'Importa el módulo solo a través de su index.ts (ADR-001).',
            },
          ],
        },
      ],
    },
  },
);

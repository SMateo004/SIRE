import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// ADR-021 §1: audit_event se escribe solo desde apps/api/src/infra/audit.
const AUDIT_EVENT_IMPORT = {
  name: '@sisrep/db',
  importNames: ['auditEvent'],
  message: 'audit_event se escribe solo desde infra/audit (ADR-021).',
};

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      // Informe y trazas de un E2E que falla (W-39): JavaScript generado por Playwright.
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },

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
    files: [
      '**/*.js',
      '**/*.mjs',
      '**/vite.config.ts',
      '**/vitest*.config.ts',
      '**/playwright*.config.ts',
      '**/drizzle.config.ts',
    ],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // ADR-001: un módulo (o pieza de infra) de la API solo se importa desde otro a través de su index.ts.
  {
    files: ['apps/api/src/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { project: 'apps/api/tsconfig.json' },
      },
      'boundaries/elements': [
        { type: 'api-module', pattern: 'apps/api/src/modules/*', capture: ['name'] },
        { type: 'api-infra', pattern: 'apps/api/src/infra/*', capture: ['name'] },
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
            // La infraestructura (config, logging, http, database, openapi) se usa por su index.ts
            // y nunca depende de los módulos de negocio.
            {
              from: { element: { types: { anyOf: ['api-module', 'api-infra'] } } },
              allow: { to: { element: { type: 'api-infra', fileInternalPath: 'index.ts' } } },
            },
          ],
        },
      ],
    },
  },
  // ADR-021 §1: solo infra/audit escribe en audit_event. El resto pasa por recordAuditEvent o AuditService.
  // El bloque de la raíz de la API redefine no-restricted-imports; por eso repite AUDIT_EVENT_IMPORT.
  {
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/infra/audit/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [AUDIT_EVENT_IMPORT],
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
              group: [
                './modules/*/*',
                '!./modules/*/index.js',
                './infra/*/*',
                '!./infra/*/index.js',
              ],
              message: 'Importa el módulo solo a través de su index.ts (ADR-001).',
            },
          ],
          paths: [AUDIT_EVENT_IMPORT],
        },
      ],
    },
  },
);

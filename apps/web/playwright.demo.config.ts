import { defineConfig, devices } from '@playwright/test';

// Ensayo automático del guion de la demo (docs/demo-dueno.md) contra la demo ya levantada con
// `pnpm demo:up`: no arranca servidores. Lo corre `pnpm demo:ensayo`, que levanta una demo nueva, le
// pasa la contraseña temporal del seed por DEMO_PASSWORD y la baja al terminar.
export default defineConfig({
  testDir: 'e2e/demo',
  testMatch: '*.demo.ts',
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/demo' }]],
  outputDir: 'test-results/demo',
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    // Sin límite, una acción sobre un elemento que no aparece espera hasta el timeout del test.
    actionTimeout: 10_000,
    baseURL: process.env['DEMO_URL'] ?? 'http://localhost:8080',
    channel: process.env['E2E_CHANNEL'],
  },
});

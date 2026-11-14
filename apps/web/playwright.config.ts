import { defineConfig, devices } from '@playwright/test';

// E2E contra la API real (W-29). La base la prepara scripts/e2e-db.sh y DATABASE_URL llega del
// entorno. Aquí se levantan la API compilada y la web de Vite, con el mismo proxy que en desarrollo.
const API_PORT = 3099;
const WEB_URL = 'http://localhost:5173';

export default defineConfig({
  testDir: 'e2e',
  // Un solo admin ficticio: los tests no corren en paralelo.
  workers: 1,
  forbidOnly: !!process.env['CI'],
  // Informe HTML y traza solo de los tests que fallan: CI los sube como artefacto (W-39).
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    baseURL: WEB_URL,
    // En local se puede usar el Edge instalado (E2E_CHANNEL=msedge) sin descargar navegadores.
    channel: process.env['E2E_CHANNEL'],
  },
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: '../api',
      url: `http://localhost:${API_PORT}/health/ready`,
      env: { PORT: String(API_PORT), NODE_ENV: 'development', LOG_LEVEL: 'warn' },
    },
    {
      command: 'vite --port 5173 --strictPort',
      url: `${WEB_URL}/entrar`,
      env: { VITE_API_PROXY: `http://localhost:${API_PORT}` },
    },
  ],
});

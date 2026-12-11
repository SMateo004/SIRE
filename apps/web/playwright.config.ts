import { defineConfig, devices } from '@playwright/test';
import { generateKeyPairSync, randomBytes } from 'node:crypto';

// E2E contra la API real (W-29). La base la prepara scripts/e2e-db.sh y DATABASE_URL llega del
// entorno. Aquí se levantan la API compilada y la web de Vite, con el mismo proxy que en desarrollo.
const API_PORT = 3099;
// E2E_SINGLE_ORIGIN=1 (PD-19, CI): como en Render, la API en NODE_ENV=production sirve también la web
// compilada (pnpm --filter @sisrep/web build) en su mismo puerto, sin Vite. Las llaves se generan en
// cada corrida.
const SINGLE_ORIGIN = Boolean(process.env['E2E_SINGLE_ORIGIN']);
const SINGLE_ORIGIN_PORT = 3098;
const WEB_URL = SINGLE_ORIGIN ? `http://localhost:${SINGLE_ORIGIN_PORT}` : 'http://localhost:5173';

function productionApiEnv(): Record<string, string> {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  return {
    NODE_ENV: 'production',
    PORT: String(SINGLE_ORIGIN_PORT),
    LOG_LEVEL: 'warn',
    WEB_ROOT: '../web/dist',
    AUTH_ALLOWED_ORIGINS: WEB_URL,
    JWT_KEY_ID: `k-e2e-${randomBytes(3).toString('hex')}`,
    JWT_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    MFA_ENCRYPTION_KEY_ID: 'e-e2e',
    MFA_RECOVERY_HMAC_KEY: randomBytes(32).toString('base64'),
    MFA_RECOVERY_HMAC_KEY_ID: 'h-e2e',
  };
}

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
  webServer: SINGLE_ORIGIN
    ? [
        {
          command: 'node dist/main.js',
          cwd: '../api',
          url: `${WEB_URL}/health/ready`,
          env: productionApiEnv(),
        },
      ]
    : [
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

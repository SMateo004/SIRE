import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo la web y la API comparten origen a través del proxy (como en producción con Caddy).
const apiTarget = process.env['VITE_API_PROXY'] ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': apiTarget,
      '/health': apiTarget,
    },
  },
});

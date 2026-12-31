import { defineConfig } from '@playwright/test';

// Navegador real contra el build de producción, con el servidor SIMULADO (e2e/): nunca toca dev ni la torre.
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: true,
  use: { baseURL: 'http://localhost:4173', locale: 'es-MX', timezoneId: 'America/Mexico_City', viewport: { width: 1366, height: 768 } },
  webServer: { command: 'node_modules/.bin/vite build && node_modules/.bin/vite preview --port 4173 --strictPort', url: 'http://localhost:4173' },
});

// vite.config.js
/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Los tests corren en la hora de la panadería: el bug de `toISOString()` (UTC) solo se ve
// detrás de UTC. Los workers heredan el TZ del proceso que carga este archivo (07-oct).
/* global process */
process.env.TZ = 'America/Mexico_City'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'happy-dom',
    globals: true,
    setupFiles: './src/test/setup.js',
    include: ['src/**/*.{test,spec}.{js,jsx,ts,tsx}'],
    // ponytail: 5 s (default) truena con la suite completa cargada (MiCuenta 1.4 s solo, >5 s en el preflight,
    // 04-dic). Un test colgado sigue tronando, solo a los 15 s. Si un test sano pasa de 15, adelgazar ese test.
    testTimeout: 15000,
  },
  build: {
    // assets de React a /static → evita colisión con /assets de ERPNext (proxy)
    assetsDir: 'static',
    rollupOptions: {
      output: {
        // El orden IMPORTA: son `if` en cascada sobre la misma ruta y varios
        // paquetes traen «react» en el nombre. `dexie-react-hooks` caía en
        // vendor-react, que entonces importaba dexie de vendor-db → ciclo
        // («Circular chunk: vendor-db -> vendor-react -> vendor-db»).
        // Regla: del nombre más específico al más genérico.
        manualChunks: (id) => {
          if (!id.includes('node_modules')) return;
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('dexie')) return 'vendor-db';
          if (id.includes('react') || id.includes('scheduler')) return 'vendor-react';
        },
      },
    },
  },
  server: {
    host: 'localhost',
    proxy: {
      // Captura /api, /files y /assets → backend Frappe (Docker)
      '^/(api|files|assets)': {
        target: 'http://bakedata.local:8080',
        changeOrigin: true,        // Host=bakedata.local → nginx rutea al site
        secure: false,
        cookieDomainRewrite: '',
      },
      // Realtime (pedido en vivo): socket.io de Frappe. El nginx de Frappe arma Origin con el Host
      // recibido; changeOrigin manda «bakedata.local:8080» → Origin con puerto. En prod lo mismo lo
      // hace el location /socket.io/ de nginx.conf (sin puerto: ECONNREFUSED :80, 04-dic).
      '^/socket.io': {
        target: 'http://bakedata.local:8080',
        changeOrigin: true,
        ws: true,
      },
      // Impresión en dev → print-server local. Quita el prefijo /print.
      '^/print': {
        target: 'http://172.17.0.1:6789',   // el print-server solo escucha en docker0 (print_server.py, app.run)
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/print/, ''),
      },
    },
  },
})

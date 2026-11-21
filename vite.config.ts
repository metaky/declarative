import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';
import { buildServiceWorker } from './scripts/build-sw.mjs';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
      proxy: {
        '/api': {
          target: 'http://localhost:3002',
          changeOrigin: true,
        },
      },
    },
    plugins: [
      react(),
      legacy({
        targets: ['defaults', 'not IE 11']
      }),
      {
        name: 'declarative-build-sw',
        apply: 'build',
        async closeBundle() {
          const result = await buildServiceWorker(path.resolve(__dirname, 'dist'));
          console.log(`Generated sw.js (${result.cacheName}, ${result.precacheUrls.length} precached URLs)`);
        },
      }
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      }
    }
  };
});

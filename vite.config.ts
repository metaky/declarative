import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';
import { vitePrecompressPlugin } from './scripts/vitePrecompressPlugin.mjs';

export default defineConfig(({ isSsrBuild }) => {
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
      ...(!isSsrBuild
        ? [
            legacy({
              targets: ['defaults', 'not IE 11'],
            }),
            vitePrecompressPlugin(),
          ]
        : []),
    ],
    ...(!isSsrBuild
      ? {
          build: {
            manifest: true,
            rollupOptions: {
              output: {
                manualChunks(id) {
                  if (id.includes('node_modules/posthog-js') || id.includes('node_modules/@posthog/')) {
                    return 'posthog';
                  }
                },
              },
            },
          },
        }
      : {}),
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
  };
});

import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { THEME_BOOT_SCRIPT, themeStyleSheet } from './shared/themes.js';

/** Inline palettes and the pre-paint theme script so the stored theme applies before first paint. */
function themeHead(): Plugin {
  return {
    name: 'web-terminal-theme-head',
    transformIndexHtml: () => [
      { tag: 'style', children: themeStyleSheet(), injectTo: 'head-prepend' },
      { tag: 'script', children: THEME_BOOT_SCRIPT, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig(({ command, mode }) => {
  if (command === 'serve' && mode === 'development' && existsSync('.env')) {
    loadEnvFile('.env');
  }
  const backend = `http://127.0.0.1:${process.env['PORT'] ?? '3000'}`;

  return {
    plugins: [react(), themeHead()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: backend,
          changeOrigin: true,
        },
        '/ws': {
          target: backend,
          changeOrigin: true,
          ws: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
    },
    test: {
      include: ['tests/**/*.test.{ts,tsx}'],
      setupFiles: ['tests/setup.ts'],
      environment: 'node',
      testTimeout: 20_000,
      hookTimeout: 20_000,
      restoreMocks: true,
      clearMocks: true,
    },
  };
});

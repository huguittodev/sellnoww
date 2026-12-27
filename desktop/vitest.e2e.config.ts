import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/tests/electron.e2e.test.ts'],
    globals: false,
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});

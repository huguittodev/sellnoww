import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  build: {
    outDir: '.vite/build',
    emptyOutDir: false,
    ssr: true,
    rollupOptions: {
      external: ['electron', 'electron/renderer', /^node:/],
      input: path.resolve(__dirname, 'src/preload/index.ts'),
      output: {
        format: 'cjs',
        codeSplitting: false,
        entryFileNames: 'preload.cjs',
        chunkFileNames: 'preload.cjs',
      },
    },
    sourcemap: true,
    minify: false,
  },
});

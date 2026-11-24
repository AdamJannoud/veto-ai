import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built bundle works from the packaged .ehpk.
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
});

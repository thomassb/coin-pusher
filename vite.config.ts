import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages serves project sites from /<repo>/, so keep asset URLs
  // relative. The app has no client-side routes that need an absolute base.
  base: './',
  test: {
    environment: 'node',
    include: ['src/test/**/*.test.ts'],
    exclude: ['src/test/soak.test.ts', '**/node_modules/**', '**/dist/**'],
  },
  build: {
    target: 'es2022',
  },
});

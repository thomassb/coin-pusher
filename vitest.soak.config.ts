import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/test/soak.test.ts'],
    testTimeout: 180_000,
  },
});

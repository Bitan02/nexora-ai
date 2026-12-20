import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Integration tests share one Postgres test database.
    fileParallelism: false,
    setupFiles: ['./test/setup.js'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});

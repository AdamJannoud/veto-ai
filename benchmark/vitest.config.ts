import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    reporters: ['default'],
    benchmark: {
      include: ['src/**/*.bench.ts'],
      outputFile: './bench-results.json'
    }
  }
});
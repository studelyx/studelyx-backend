import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',

    include: ['src/**/*.test.ts', 'src/**/*.spec.ts', 'tests/**/*.test.ts', 'tests/**/*.spec.ts'],

    clearMocks: true,
    restoreMocks: true,
    mockReset: true,

    passWithNoTests: false,

    coverage: {
      enabled: false,
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/server.ts'],
      reporter: ['text', 'html'],
    },
  },
});

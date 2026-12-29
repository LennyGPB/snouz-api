import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    globalSetup: './test/base.global.ts',
    setupFiles: './test/base.file.ts',
    // Chaque fichier a sa propre base : ils tournent en même temps sans se gêner.
    maxWorkers: 4,
    testTimeout: 20_000,
    hookTimeout: 40_000,
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'secret-de-test-pour-les-jetons-0123456789',
      HASH_SECRET: 'secret-de-test-pour-les-empreintes-0123456',
      CORS_ORIGINS: 'http://localhost:8081',
      TRUST_PROXY: '1',
      RESEND_API_KEY: '',
      SENTRY_DSN: '',
    },
  },
});

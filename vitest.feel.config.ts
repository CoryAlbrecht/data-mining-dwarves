import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['scripts/vitest-setup.ts'],
    include: ['packages/*/src/**/*.feel.test.ts'],
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  // `engine` links to the site's src/lib/engine, whose nearest tsconfig is the site's and needs the
  // site's dependencies. CI installs only this package's, so every file reads this tsconfig.
  tsconfig: './tsconfig.json',
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});

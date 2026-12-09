import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // services/home installs its own dependency tree. Tests import Home
    // modules and root modules together, so force one react-router copy or
    // vi.mock('react-router') only intercepts half of them.
    dedupe: ['react-router', 'react', 'react-dom', 'zod'],
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    server: {
      deps: {
        // `node:sqlite` is a built-in, and Vite's resolver tries to load it as
        // a package unless it is told it is external. The load test needs it:
        // it runs the generated SQL against a real SQLite, which is what D1 is.
        external: ['node:sqlite'],
      },
    },
  },
});

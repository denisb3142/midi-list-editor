import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // The tests import the SDK by its package name; serve it from the vendored bundle.
    alias: { '@uaudio/luna-builder-sdk': fileURLToPath(new URL('./tests/luna.js', import.meta.url)) },
  },
  // --expose-gc: tests/page-memory.test.js measures the heap after garbage collection.
  test: { include: ['tests/**/*.test.js'], environment: 'node', execArgv: ['--expose-gc'] },
});

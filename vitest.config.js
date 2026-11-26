import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // The tests import the SDK by its package name; serve it from the vendored bundle.
    alias: { '@uaudio/luna-builder-sdk': fileURLToPath(new URL('./tests/luna.js', import.meta.url)) },
  },
  test: { include: ['tests/**/*.test.js'], environment: 'node' },
});

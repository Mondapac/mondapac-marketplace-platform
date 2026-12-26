import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // From source: the package builds to dist for the API only.
      '@mondapac/translation-kit': fileURLToPath(
        new URL('../translation-kit/src/index.ts', import.meta.url),
      ),
    },
  },
});

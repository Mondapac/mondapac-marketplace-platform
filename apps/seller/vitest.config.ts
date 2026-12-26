import { fileURLToPath } from 'node:url';
import { panelMessageAliases } from '@mondapac/ui/panel-messages';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: [fileURLToPath(new URL('../../packages/ui/test/warm-up.ts', import.meta.url))],
    // Shared CI runners are slower and noisier than a laptop: on the Node minimum leg single tests
    // went over Vitest's 5 s default now and then. CI gets more time; locally the default stays.
    ...(process.env.GITHUB_ACTIONS ? { testTimeout: 30_000 } : {}),
  },
  resolve: {
    alias: {
      // As in next.config.ts, for src/i18n/isolated-values.spec.ts.
      ...panelMessageAliases(fileURLToPath(new URL('.', import.meta.url))),
      // The shared CSV rules, from source (the package builds to dist for the API only).
      '@mondapac/platform-import': fileURLToPath(
        new URL('../../packages/platform-import/src/index.ts', import.meta.url),
      ),
      // The rules of the panel texts, from source for the same reason.
      '@mondapac/translation-kit': fileURLToPath(
        new URL('../../packages/translation-kit/src/index.ts', import.meta.url),
      ),
      // The real package throws outside React Server Components; the marker means nothing in tests.
      'server-only': fileURLToPath(new URL('./test/server-only.ts', import.meta.url)),
    },
  },
});

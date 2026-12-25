import { fileURLToPath } from 'node:url';
import { panelMessageAliases } from '@mondapac/ui/panel-messages';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./test/warm-up.ts'],
    // Shared CI runners are slower and noisier than a laptop: on the Node minimum leg single tests
    // went over Vitest's 5 s default now and then. CI gets more time; locally the default stays.
    ...(process.env.GITHUB_ACTIONS ? { testTimeout: 30_000 } : {}),
  },
  resolve: {
    alias: {
      // As in next.config.ts, for the numbers inside translated texts.
      ...panelMessageAliases(fileURLToPath(new URL('.', import.meta.url))),
      // The real module only works inside the Next.js compiler (self-hosted local fonts, src/i18n/fonts.ts).
      'next/font/local': fileURLToPath(new URL('./test/next-font-local.ts', import.meta.url)),
      // The real package throws outside React Server Components; the marker means nothing in tests.
      'server-only': fileURLToPath(new URL('./test/server-only.ts', import.meta.url)),
    },
  },
});

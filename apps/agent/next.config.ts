import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  transpilePackages: ['@mondapac/ui', '@mondapac/panel-server'],
  poweredByHeader: false,
  // `next dev` writes an AGENTS.md into the app folder; the repository keeps its agent rules elsewhere.
  agentRules: false,
  // No Turbopack cache between two runs of `next dev`: after a restart on changed code Next.js 16.4 can
  // reload every open page in a loop (github.com/vercel/next.js/issues/100267). Turn it back on
  // only with a Next.js version that fixes that. A production build has neither the cache nor the loop.
  experimental: { turbopackFileSystemCacheForDev: false },
};

export default withNextIntl(config);

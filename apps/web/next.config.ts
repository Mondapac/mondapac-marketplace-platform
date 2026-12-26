import { withPanelMessages } from '@mondapac/ui/panel-messages';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

// One id for the build, used as Next's build id and as the service worker's version (?v= on its URL),
// so every deploy installs fresh caches. GIT_SHA / SOURCE_VERSION come from CI; else a timestamp.
const buildId = process.env.GIT_SHA ?? process.env.SOURCE_VERSION ?? Date.now().toString(36);

const config: NextConfig = {
  generateBuildId: () => buildId,
  env: { NEXT_PUBLIC_BUILD_ID: buildId },
  transpilePackages: ['@mondapac/panel-server', '@mondapac/ui'],
  poweredByHeader: false,
  // The API makes every photo size, so the built-in image optimizer (/_next/image) is off; the
  // proxy also answers 404 for that path. Product image studio, phase 0.
  images: { unoptimized: true },
  // `next dev` writes an AGENTS.md into the app folder; the repository keeps its agent rules elsewhere.
  agentRules: false,
  // No Turbopack cache between two runs of `next dev`: after a restart on changed code Next.js 16.4 can
  // reload every open page in a loop (github.com/vercel/next.js/issues/100267). Turn it back on
  // only with a Next.js version that fixes that. A production build has neither the cache nor the loop.
  experimental: { turbopackFileSystemCacheForDev: false },
  headers() {
    return Promise.resolve([
      {
        // The browser must re-check the worker script on every visit (a stale worker is stuck for good).
        // Its scope is "/" because it is served from the root, so no Service-Worker-Allowed header.
        source: '/sw.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // Every page but the page and popup previews (page editor PR 1.1, popup upgrade PR 2.3), which an admin origin may frame:
        // its Content-Security-Policy frame-ancestors (set in the proxy) decides there, and
        // X-Frame-Options would forbid what that allows.
        source: '/((?!page-preview|popup-preview).*)',
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }],
      },
    ]);
  },
};

// Numbers inside translated texts follow the one number format (src/format/number.ts).
export default withNextIntl(withPanelMessages(config));

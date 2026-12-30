import { withPanelMessages } from '@mondapac/ui/panel-messages';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

// Settings pages moved under /settings (settings hub). The old addresses keep working with a
// permanent redirect, so bookmarks and links in sent emails still land on the page. The query
// string is kept.
export const settingsRedirects = [
  { source: '/delivery-settings', destination: '/settings/delivery' },
  { source: '/fleet-selection', destination: '/settings/fleets' },
  { source: '/wallet', destination: '/settings/wallet' },
  { source: '/team', destination: '/settings/admins' },
  { source: '/roles/:path*', destination: '/settings/roles/:path*' },
  // Settings navigation design phase 2a: deletion requests moved under Customers.
  {
    source: '/settings/account-deletion/requests',
    destination: '/customers/deletion-requests',
  },
  // Social media moved under Settings › Storefront as its own tab (18 Dec 2026).
  { source: '/settings/social-media', destination: '/settings/storefront/social-media' },
  // Accounting PR 0.5: Issue credit and Credit approvals became the one Store credit page. It reads
  // `?customer=`, `?view=` and the older `?status=` of both.
  { source: '/wallet/credits', destination: '/store-credit' },
  { source: '/wallet/credit-requests', destination: '/store-credit' },
].map((redirect) => ({ ...redirect, permanent: true as const }));

// Asked for only after the files that exist, and before the page for unknown addresses.
export const MISSING_FILES = [
  { source: '/_next/:path*', destination: '/missing-file' },
  { source: '/favicon.ico', destination: '/missing-file' },
];

// One id per build: Next's own, and what an open tab compares with the server's (app/api/build).
// `||`: an image build may pass an empty GIT_SHA, and every build would then look the same.
const buildId = process.env.GIT_SHA || process.env.SOURCE_VERSION || Date.now().toString(36);

const config: NextConfig = {
  generateBuildId: () => buildId,
  env: { NEXT_PUBLIC_BUILD_ID: buildId },
  transpilePackages: [
    '@mondapac/ui',
    '@mondapac/panel-server',
    '@mondapac/platform-import',
    '@mondapac/translation-kit',
  ],
  poweredByHeader: false,
  // `next dev` writes an AGENTS.md into the app folder; the repository keeps its agent rules elsewhere.
  agentRules: false,
  redirects: () => Promise.resolve(settingsRedirects),
  rewrites: () => Promise.resolve({ beforeFiles: [], afterFiles: MISSING_FILES, fallback: [] }),
};

export default withNextIntl(withPanelMessages(config, process.cwd(), { isolateValues: true }));

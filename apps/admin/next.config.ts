import { withPanelMessages } from '@mondapac/ui/panel-messages';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

// Settings pages moved under /settings (settings hub). The old addresses keep working with a
// permanent redirect, so bookmarks and links in sent emails still land on the page. The query
// string is kept. `/wallet/credits` and `/wallet/credit-requests` are not settings and stay put.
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
].map((redirect) => ({ ...redirect, permanent: true as const }));

const config: NextConfig = {
  transpilePackages: ['@mondapac/ui', '@mondapac/panel-server'],
  poweredByHeader: false,
  // `next dev` writes an AGENTS.md into the app folder; the repository keeps its agent rules elsewhere.
  agentRules: false,
  // No Turbopack cache between two runs of `next dev`: after a restart on changed code Next.js 16.4 can
  // reload every open page in a loop (github.com/vercel/next.js/issues/100267). Turn it back on
  // only with a Next.js version that fixes that. A production build has neither the cache nor the loop.
  experimental: { turbopackFileSystemCacheForDev: false },
  redirects: () => Promise.resolve(settingsRedirects),
};

export default withNextIntl(withPanelMessages(config));

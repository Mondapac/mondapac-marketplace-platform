import { withPanelMessages } from '@mondapac/ui/panel-messages';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

// Settings pages moved under /settings (settings hub). The old addresses keep working with a
// permanent redirect, so bookmarks and links in sent emails still land on the page. The query
// string is kept (Next.js passes it through a redirect).
// Same as PAYOUT_ACCOUNT_PATH in src/payout/types.ts (redirects.spec.ts checks they agree).
const PAYOUT_ACCOUNT_PATH = '/accounting/payout-account';

export const settingsRedirects = [
  { source: '/store-profile', destination: '/settings/store-profile' },
  { source: '/stock-locations', destination: '/settings/stock-locations' },
  { source: '/team', destination: '/settings/team' },
  // Payout account left Settings for Accounting (menu design v2, 15 Nov 2026). Stripe sends the
  // seller back to /payout-account?stripe=..., and browsers may hold the earlier permanent
  // redirect to /settings/payout-account, so both lead here.
  { source: '/payout-account', destination: PAYOUT_ACCOUNT_PATH },
  { source: '/settings/payout-account', destination: PAYOUT_ACCOUNT_PATH },
  // Both left Settings for the Marketing menu group (seller panel upgrade PR 0.5, 24 Dec 2026).
  // Same as INVITE_CUSTOMERS_HREF and EXCLUSIVE_PERKS_HREF in src/customers/types.ts.
  { source: '/settings/invite-customers', destination: '/invite-customers' },
  { source: '/settings/exclusive-perks', destination: '/exclusive-perks' },
  // Five setup steps became three with fields and one to send (seller sign-up 1.5). Same as SETUP_STEPS
  // in src/setup/steps.ts.
  { source: '/account-setup/business-number', destination: '/account-setup/business-details' },
  { source: '/account-setup/business-activity', destination: '/account-setup/store' },
  { source: '/account-setup/web-address', destination: '/account-setup/store' },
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
  // No proxyClientMaxBodySize here: the proxy does not match `/api/` (see proxy.ts), so the relay
  // body (up to about 11.6 MB for the combined store-profile save) is never cloned by Next and
  // only the relay's own size cap buffers it.
  redirects: () => Promise.resolve(settingsRedirects),
  rewrites: () => Promise.resolve({ beforeFiles: [], afterFiles: MISSING_FILES, fallback: [] }),
};

export default withNextIntl(withPanelMessages(config, process.cwd(), { isolateValues: true }));

import { describe, expect, it } from 'vitest';
import { GET as missingFile } from '../../app/missing-file/route.ts';
import nextConfig, { MISSING_FILES, settingsRedirects } from '../../next.config.ts';
import { EXCLUSIVE_PERKS_HREF, INVITE_CUSTOMERS_HREF } from '../customers/types.ts';
import { PAYOUT_ACCOUNT_PATH } from '../payout/types.ts';

function target(path: string): string | undefined {
  return settingsRedirects.find((redirect) => redirect.source === path)?.destination;
}

describe('seller settings redirects', () => {
  it('are all permanent', () => {
    expect(settingsRedirects.length).toBe(10);
    expect(settingsRedirects.every((redirect) => redirect.permanent)).toBe(true);
  });

  it('moves each old settings page to its new address', () => {
    expect(target('/store-profile')).toBe('/settings/store-profile');
    expect(target('/stock-locations')).toBe('/settings/stock-locations');
    expect(target('/team')).toBe('/settings/team');
  });

  it("sends both earlier Payout account addresses to Accounting, keeping Stripe's way back", () => {
    expect(target('/payout-account')).toBe(PAYOUT_ACCOUNT_PATH);
    expect(target('/settings/payout-account')).toBe(PAYOUT_ACCOUNT_PATH);
    expect(PAYOUT_ACCOUNT_PATH).toBe('/accounting/payout-account');
  });

  it('sends the old Settings addresses of Invite customers and Exclusive perks to Marketing', () => {
    expect(target('/settings/invite-customers')).toBe(INVITE_CUSTOMERS_HREF);
    expect(target('/settings/exclusive-perks')).toBe(EXCLUSIVE_PERKS_HREF);
  });

  it('leaves the hub, the new pages, the offer stock page and the account pages alone', () => {
    for (const path of [
      '/settings',
      '/settings/store-profile',
      '/settings/team',
      '/offers/abc/stock',
      '/account/security',
      '/orders',
    ]) {
      expect(target(path), path).toBeUndefined();
    }
  });

  it('never points a redirect at another redirect (no chains)', () => {
    for (const redirect of settingsRedirects) {
      expect(target(redirect.destination), redirect.source).toBeUndefined();
    }
  });
});

describe('a build file that is gone', () => {
  // After the files that exist and before the page for unknown addresses, which would answer HTML.
  it('is a plain 404, so that a tab open during a release sees its old script fail', async () => {
    expect(MISSING_FILES.map(({ source }) => source)).toEqual(['/_next/:path*', '/favicon.ico']);
    expect(await nextConfig.rewrites?.()).toMatchObject({ afterFiles: MISSING_FILES });
    const answer = missingFile();
    expect(answer.status).toBe(404);
    expect(answer.headers.get('content-type')).toMatch(/^text\/plain/);
  });
});

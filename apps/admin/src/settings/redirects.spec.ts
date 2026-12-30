import { describe, expect, it } from 'vitest';
import { GET as missingFile } from '../../app/missing-file/route.ts';
import nextConfig, { MISSING_FILES, settingsRedirects } from '../../next.config.ts';

// Next's `:path*` (zero or more segments) is the only pattern the redirects use.
function target(path: string): string | undefined {
  for (const redirect of settingsRedirects) {
    const pattern = new RegExp(`^${redirect.source.replace('/:path*', '(?:/(.*))?')}$`);
    const hit = pattern.exec(path);
    if (hit === null) continue;
    const rest = hit[1] === undefined ? '' : `/${hit[1]}`;
    return redirect.destination.replace('/:path*', rest);
  }
  return undefined;
}

describe('settings redirects', () => {
  it('are all permanent', () => {
    expect(settingsRedirects.length).toBeGreaterThan(0);
    expect(settingsRedirects.every((redirect) => redirect.permanent)).toBe(true);
  });

  it('moves each old settings page to its new address', () => {
    expect(target('/delivery-settings')).toBe('/settings/delivery');
    expect(target('/fleet-selection')).toBe('/settings/fleets');
    expect(target('/wallet')).toBe('/settings/wallet');
    expect(target('/team')).toBe('/settings/admins');
    expect(target('/roles')).toBe('/settings/roles');
    expect(target('/roles/new')).toBe('/settings/roles/new');
    // Settings navigation phase 2a: the deletion requests list moved under Customers.
    expect(target('/settings/account-deletion/requests')).toBe('/customers/deletion-requests');
    // Social media moved under Settings › Storefront as a tab.
    expect(target('/settings/social-media')).toBe('/settings/storefront/social-media');
    // Issue credit and Credit approvals became one page.
    expect(target('/wallet/credits')).toBe('/store-credit');
    expect(target('/wallet/credit-requests')).toBe('/store-credit');
    expect(target('/roles/0190a000-0000-7000-8000-0000000000a1')).toBe(
      '/settings/roles/0190a000-0000-7000-8000-0000000000a1',
    );
  });

  it('leaves the Store credit page, the hub and the new pages alone', () => {
    for (const path of [
      '/store-credit',
      '/settings',
      '/settings/support',
      '/settings/assistant',
      '/settings/roles',
      '/settings/account-deletion',
      '/settings/storefront/social-media',
      '/orders',
    ]) {
      expect(target(path), path).toBeUndefined();
    }
  });

  it('never points a redirect at another redirect (no chains)', () => {
    for (const redirect of settingsRedirects) {
      expect(target(redirect.destination.replace(':path*', 'x')), redirect.source).toBeUndefined();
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

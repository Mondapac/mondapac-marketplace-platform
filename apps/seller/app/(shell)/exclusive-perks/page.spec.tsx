// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { sellerNavItems } from '../../../src/nav.ts';
import { sellerOwnerKeys } from '../../../test/declared-permissions.ts';
import { servePerks } from '../../../test/serve-perks.ts';

const mocks = vi.hoisted(() => ({ session: vi.fn(), storeZone: vi.fn() }));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../src/server/seller-zone.ts', () => ({ readSellerZone: mocks.storeZone }));
vi.mock('../../../src/server/seller-shell.tsx', () => ({
  SellerShell: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('../../../src/api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../../src/api/client.ts';
import { marketingPage } from '../../../src/server/marketing-page.tsx';
import ExclusivePerksPage from './page.tsx';

const call = vi.mocked(callApi);
const perks = messages.customers.perks;
const PROMOTION_CARDS = [perks.discount.title, perks.cashback.title];

function signIn(permissionKeys: readonly string[], timezone: string | null = null) {
  mocks.session.mockResolvedValue({
    kind: 'ok',
    session: { sellerAccessState: 'approved', permissionKeys, csrfToken: 'c', timezone },
  });
}
async function show(permissionKeys: readonly string[]) {
  signIn(permissionKeys);
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      {await ExclusivePerksPage()}
    </NextIntlClientProvider>,
  );
}
const inMenu = (keys: readonly string[]) =>
  sellerNavItems('approved', keys).some((item) => item.href === '/exclusive-perks');

beforeEach(() => {
  servePerks(call, {});
  mocks.storeZone.mockReset().mockResolvedValue('Australia/Brisbane');
});
afterEach(() => {
  cleanup();
  call.mockReset();
});

describe('Exclusive perks page by the keys of the session', () => {
  it('shows a Seller Owner the discount and cashback cards, with their create buttons', async () => {
    const owner = sellerOwnerKeys();
    expect(inMenu(owner)).toBe(true);
    await show(owner);
    for (const title of PROMOTION_CARDS) expect(await screen.findByText(title)).toBeTruthy();
    expect(await screen.findByRole('button', { name: perks.discount.create })).toBeTruthy();
    expect(await screen.findByRole('button', { name: perks.cashback.button.create })).toBeTruthy();
  });

  it('asks the API for no promotion with the earnings key alone', async () => {
    const keys = ['commission-payouts.earnings.view'];
    expect(inMenu(keys)).toBe(true);
    await show(keys);
    await screen.findByText(perks.nothing);
    for (const title of PROMOTION_CARDS) expect(screen.queryByText(title)).toBeNull();
    expect(call.mock.calls.filter(([, path]) => path.startsWith('promotions/'))).toEqual([]);
  });

  it('speaks of the commission alone to a member who sees that card alone', async () => {
    servePerks(call, {
      commission: [
        {
          ok: true,
          status: 200,
          body: {
            rule: {
              standardRateBps: 1500,
              exclusiveRateBps: 1000,
              categoriesDiffer: false,
              months: 12,
            },
            zone: 'Australia/Brisbane',
            months: [],
            thisMonth: [],
          },
        },
      ],
    });
    await show(['commission-payouts.earnings.view']);
    expect(await screen.findByText(perks['intro-commission'])).toBeTruthy();
    expect(screen.queryByText(perks.intro)).toBeNull();
  });

  it('stays closed to a member with neither key, and to the platform promotion keys', async () => {
    for (const keys of [
      ['catalog.own-product.view'],
      ['promotions.promotion.view', 'promotions.promotion.manage'],
    ]) {
      expect(inMenu(keys)).toBe(false);
      await show(keys);
      expect(screen.getByText(perks['no-access'].title)).toBeTruthy();
      expect(call).not.toHaveBeenCalled();
      expect(mocks.storeZone).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("gives the page the member's own zone, else the store's", async () => {
    const zoneOf = async (own: string | null) => {
      signIn(['commission-payouts.earnings.view'], own);
      const page = await marketingPage({
        activeId: 's_perks',
        titleKey: 'customers.perks.title',
        noAccessKey: 'customers.perks.no-access',
        viewKeys: ['commission-payouts.earnings.view'],
        render: (_session, zone) => <output>{zone}</output>,
      });
      render(page);
      const shown = screen.getByRole('status').textContent;
      cleanup();
      return shown;
    };
    expect(await zoneOf('Asia/Tehran')).toBe('Asia/Tehran');
    expect(mocks.storeZone).not.toHaveBeenCalled();
    expect(await zoneOf(null)).toBe('Australia/Brisbane');
  });
});

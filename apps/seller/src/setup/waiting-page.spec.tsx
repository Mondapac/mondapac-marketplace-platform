// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { SellerSession } from '../server/session.ts';
import type { MyFile } from './types.ts';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { openBeforeApproval, readPrepareSteps } from '../server/prepare-store.ts';
import { sellerNavItems } from '../nav.ts';
import { SetupHub } from './setup-hub.tsx';

const KEYS = [
  'catalog.own-product.view',
  'catalog.own-product.edit',
  'sellers.store-hours.view',
  'sellers.store-profile.view',
];
const session = (over: Partial<SellerSession> = {}) =>
  ({
    sellerAccessState: 'pending',
    permissionKeys: KEYS,
    secondFactorActive: false,
    ...over,
  }) as SellerSession;

const ok = (body: unknown) => ({ kind: 'ok', body });
const forbidden = { kind: 'forbidden' };
const failed = { kind: 'unavailable' };
const hours = (over: Record<string, unknown> = {}) =>
  ok({
    enabled: true,
    version: 0,
    zone: 'Australia/Brisbane',
    week: null,
    marketWeek: [],
    specialDays: [],
    limits: { periodsPerDayMax: 3, specialDaysMax: 60, daysAheadMax: 365, closedDaysMax: 60 },
    calendar: { holidays: [], occasions: [] },
    ...over,
  });
const profile = (logo: unknown, about: string) => ok({ logo, about: { 'en-AU': about } });
const products = (count: number, over: Record<string, unknown> = {}) =>
  ok({
    sellerCanCreateProduct: true,
    beforeApproval: { products: count, maxProducts: 20 },
    ...over,
  });
const LOGO = { id: 'l', width: 1, height: 1 };

/** An application sent a minute ago, on a stack that lets the seller prepare. */
const NEW: Readonly<Record<string, unknown>> = {
  'sellers/store-hours': hours(),
  'sellers/store-profile': profile(null, ''),
  'catalog/seller/products/options': products(0),
};
const answer = (over: Record<string, unknown> = {}) =>
  mocks.get.mockImplementation((path: string) => Promise.resolve({ ...NEW, ...over }[path]));

beforeEach(() => {
  vi.clearAllMocks();
  answer();
});
afterEach(cleanup);

const steps = async (over: Partial<SellerSession> = {}) =>
  (await readPrepareSteps(session(over))).map(({ id, state, text }) => `${id} ${state} ${text}`);

describe('what a waiting seller may prepare', () => {
  it('asks for all four at first', async () => {
    expect(await steps()).toEqual([
      'two-step todo todo',
      'products todo todo',
      'hours todo todo',
      'profile todo todo',
    ]);
  });

  it('ticks what is there, and names the half of the store page that is missing', async () => {
    answer({
      'sellers/store-hours': hours({ week: [] }),
      'sellers/store-profile': profile(LOGO, ' '),
      'catalog/seller/products/options': products(2),
    });
    expect(await steps({ secondFactorActive: true })).toEqual([
      'two-step done done',
      'products done done',
      'hours done done',
      'profile todo no-about',
    ]);
    answer({ 'sellers/store-profile': profile(null, 'Fresh bread') });
    expect(await steps()).toContain('profile todo no-logo');
    answer({ 'sellers/store-profile': profile(LOGO, 'Fresh bread') });
    expect(await steps()).toContain('profile done done');
  });

  it('leaves only two-step sign-in where preparing is switched off', async () => {
    answer({
      'sellers/store-hours': forbidden,
      'sellers/store-profile': forbidden,
      'catalog/seller/products/options': products(0, { beforeApproval: null }),
    });
    expect(await steps()).toEqual(['two-step todo todo']);
    expect(await openBeforeApproval(session())).toEqual({
      products: false,
      storeHours: false,
      storeProfile: false,
    });
  });

  it('leaves out the hours of a Market without them, and products nobody can create', async () => {
    answer({
      'sellers/store-hours': hours({ enabled: false }),
      'catalog/seller/products/options': products(0, { sellerCanCreateProduct: false }),
    });
    expect(await steps()).toEqual(['two-step todo todo', 'profile todo todo']);
    expect((await openBeforeApproval(session())).storeHours).toBe(false);
    // A Market without a limit answers 0.
    answer({
      'catalog/seller/products/options': products(0, {
        beforeApproval: { products: 0, maxProducts: 0 },
      }),
    });
    expect((await steps()).join()).not.toContain('products');
  });

  it('says that a read failed, and hides that page from the menu', async () => {
    answer({
      'sellers/store-hours': failed,
      'sellers/store-profile': failed,
      'catalog/seller/products/options': failed,
    });
    expect(await steps()).toEqual([
      'two-step todo todo',
      'products unknown todo',
      'hours unknown todo',
      'profile unknown todo',
    ]);
    expect(Object.values(await openBeforeApproval(session()))).toEqual([false, false, false]);
  });

  it('reads nothing for a seller who is approved or was refused, or for a missing key', async () => {
    for (const sellerAccessState of ['approved', 'rejected'] as const) {
      await openBeforeApproval(session({ sellerAccessState }));
    }
    expect(await steps({ permissionKeys: [] })).toEqual(['two-step todo todo']);
    expect(mocks.get).not.toHaveBeenCalled();
  });
});

describe('the menu of a waiting seller', () => {
  it('shows the setup and only what is open', async () => {
    const menu = async (keys: readonly string[] = KEYS) =>
      sellerNavItems('pending', keys, await openBeforeApproval(session())).map(({ href }) => href);
    expect(await menu()).toEqual([
      '/account-setup',
      '/products',
      '/settings/store-hours',
      '/settings/store-profile',
    ]);
    // The Products page sends a member back who may not edit products.
    expect(await menu(KEYS.filter((key) => key !== 'catalog.own-product.edit'))).not.toContain(
      '/products',
    );
    answer({ 'sellers/store-hours': hours({ enabled: false }) });
    expect(await menu()).not.toContain('/settings/store-hours');
  });
});

describe('the waiting page', () => {
  const file = {
    status: 'awaiting-review',
    missing: [],
    submission: { revisionNo: 1, submittedAt: '2026-12-24T02:00:00Z' },
    latestWithdrawal: null,
    general: { storeName: 'Persian Garden', businessName: 'Garden Pty Ltd' },
    identifier: { value: '51824753556', display: '51 824 753 556' },
    registerResult: null,
    outsideServiceArea: false,
    timezone: null,
  } as unknown as MyFile;
  const show = async (over: Partial<MyFile> = {}, member: Partial<SellerSession> = {}) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
        <SetupHub
          file={{ ...file, ...over }}
          csrfToken="t"
          identifierLabelKey="sellers.business-identifier.abn"
          prepare={await readPrepareSteps(session(member))}
          supportEmail="help@example.com"
        />
      </NextIntlClientProvider>,
    );

  it('lists what to prepare with one main button, and each button leads to its page', async () => {
    await show();
    const list = within(
      screen.getByRole('heading', { name: /Turn on two-step/ }).closest('ol') as HTMLElement,
    );
    expect(list.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/account/security',
      '/products/new',
      '/settings/store-hours',
      '/settings/store-profile',
    ]);
    expect(screen.getByText(/You can prepare up to 20\./)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Set your opening hours, To do' })).toBeTruthy();
  });

  it('shows what we have, how to change it and how to reach us, and no steps to do', async () => {
    await show();
    for (const value of ['Persian Garden', 'Garden Pty Ltd', '51 824 753 556']) {
      expect(screen.getByText(value)).toBeTruthy();
    }
    expect(screen.getByText(/your application is withdrawn and you send it again/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See what you sent' }).getAttribute('href')).toBe(
      '/account-setup/review',
    );
    expect(screen.getByRole('button', { name: 'Withdraw application' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Contact us' }).getAttribute('href')).toBe(
      'mailto:help@example.com?subject=My%20seller%20application',
    );
    expect(screen.queryByText('Account created')).toBeNull();
  });

  it('says when everything is ready, and speaks of the store only when it can be prepared', async () => {
    const intro = /Customers can't see your store yet/;
    await show();
    expect(screen.getByText(intro)).toBeTruthy();
    cleanup();
    answer({
      'sellers/store-hours': forbidden,
      'sellers/store-profile': forbidden,
      'catalog/seller/products/options': forbidden,
    });
    await show();
    expect(screen.queryByText(intro)).toBeNull();
    cleanup();
    await show({}, { secondFactorActive: true });
    expect(screen.getByText(/nothing more to do now/)).toBeTruthy();
  });

  it('keeps the steps for every other state', async () => {
    await show({ status: 'ready-to-submit' });
    expect(screen.getByText('Account created')).toBeTruthy();
    expect(screen.queryByText('Get ready while you wait')).toBeNull();
    expect(screen.queryByText('What you sent us')).toBeNull();
  });
});

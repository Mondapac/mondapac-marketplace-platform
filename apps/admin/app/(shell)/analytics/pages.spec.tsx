// @vitest-environment jsdom
import type { Crumb } from '@mondapac/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import type { AdminSession } from '../../../src/server/session.ts';
import CataloguePage, { generateMetadata as catalogueMetadata } from './catalogue/page.tsx';
import CustomersPage, { generateMetadata as customersMetadata } from './customers/page.tsx';

// The Catalogue and Customers pages on the server: who may open each, what it reads, and what the
// top bar and the browser tab say.

const mocks = vi.hoisted(() => ({ get: vi.fn(), session: vi.fn() }));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({
    activeId,
    title,
    trail,
    children,
  }: {
    readonly activeId: string;
    readonly title: string;
    readonly trail?: readonly Crumb[];
    readonly children: ReactNode;
  }) => (
    <main data-active={activeId}>
      <nav>{[...(trail ?? []).map((crumb) => crumb.label), title].join(' / ')}</nav>
      {children}
    </main>
  ),
}));

const PRODUCTS = 'catalog.product.view';
const CERTIFICATES = 'certification.seller-certificate.view';
const ORDERS = 'ordering.order.view';
const REVIEWS = 'reviews.settings.view';
const NO_ACCESS = "You don't have access to these figures.";

const PAGES = [
  {
    id: 'catalogue',
    title: 'Catalogue',
    Page: CataloguePage,
    metadata: catalogueMetadata,
    sections: ['listings', 'certificates-expiring', 'uncertified-listings', 'zero-result-searches'],
    opens: [PRODUCTS, CERTIFICATES],
    closed: [ORDERS, REVIEWS, 'sellers.seller.view'],
  },
  {
    id: 'customers',
    title: 'Customers',
    Page: CustomersPage,
    metadata: customersMetadata,
    sections: ['shopping-funnel', 'abandoned-carts', 'reviews', 'guest-sign-ups'],
    opens: [ORDERS, REVIEWS],
    // The key of the customers list opens none of these figures.
    closed: [PRODUCTS, CERTIFICATES, 'customers.customers.view', 'storefront.popup.read'],
  },
] as const;

const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  marketTimezone: 'Australia/Brisbane',
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'c',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);

describe.each(PAGES)('the Analytics > $title page', (page) => {
  const open = async (permissionKeys: string[], params: Record<string, string> = {}) => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session(permissionKeys) });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        {await page.Page({ searchParams: Promise.resolve(params) })}
      </NextIntlClientProvider>,
    );
  };

  it('names the section in the top bar and the browser tab, and marks its menu item', async () => {
    await open([...page.opens]);
    expect(screen.getByRole('navigation').textContent).toBe(`Analytics / ${page.title}`);
    expect(screen.getByRole('main').dataset.active).toBe(`analytics-${page.id}`);
    expect(await page.metadata()).toEqual({ title: `Analytics / ${page.title}` });
  });

  it('reads only its own sections, on the period of the address, and has no Export', async () => {
    await open([...page.opens, 'reporting.marketplace-report.export'], { period: 'month' });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    const url = new URL(String(mocks.get.mock.calls[0]?.[0]), 'http://api');
    expect(url.pathname).toBe('/dashboard/admin/kpis');
    expect(url.searchParams.get('period')).toBe('month');
    expect(url.searchParams.get('sections')?.split(',')).toEqual(page.sections);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it.each(page.opens.map((key) => [key]))('opens with %s alone', async (key) => {
    await open([key]);
    expect(screen.queryByText(NO_ACCESS)).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it.each([[[]], ...page.closed.map((key) => [[key]])])(
    'says there is no access with %s, and reads nothing',
    async (keys: string[]) => {
      await open(keys);
      expect(screen.getByText(NO_ACCESS)).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1, name: page.title })).toBeTruthy();
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );
});

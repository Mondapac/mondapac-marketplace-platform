// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';

// The list pages show their times in the member's own zone, else the store's (ADR-0005), never UTC
// while the store has one.

const mocks = vi.hoisted(() => ({
  session: {
    permissionKeys: [],
    sellerAccessState: 'approved',
    timezone: null as string | null,
  },
  list: ({ timeZone }: { readonly timeZone: string | null }) => <output>{timeZone}</output>,
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('../src/server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../src/server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../src/server/server-fetch.ts', () => ({
  serverGet: () => Promise.resolve({ kind: 'unavailable' }),
}));
vi.mock('../src/server/review-standing.ts', () => ({ loadReviewStanding: vi.fn() }));
vi.mock('../src/catalog/probation-bar.tsx', () => ({ ProbationBar: () => null }));
vi.mock('../src/catalog/catalog-states.tsx', () => ({ catalogStateFor: () => null }));
vi.mock('../src/server/catalog-page.ts', () => ({
  catalogGate: () => Promise.resolve({ kind: 'ok', session: mocks.session }),
  loadCatalogPage: () => Promise.resolve({ kind: 'ok', session: mocks.session, body: {} }),
}));
vi.mock('../src/server/seller-shell.tsx', () => ({
  SellerShell: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('../src/server/seller-zone.ts', () => ({
  readSellerZone: () => Promise.resolve('Australia/Brisbane'),
}));
vi.mock('../src/catalog/offers-list.tsx', () => ({ OffersList: mocks.list }));
vi.mock('../src/catalog/products-list.tsx', () => ({ ProductsList: mocks.list }));
vi.mock('../src/reviews/reviews-list.tsx', () => ({ ReviewsList: mocks.list }));
vi.mock('../src/catalog/own-suggestion-lists.tsx', () => ({
  OwnTagSuggestionsList: mocks.list,
  OwnValueSuggestionsList: mocks.list,
}));

import OffersPage from '../app/(shell)/offers/page.tsx';
import ProductsPage from '../app/(shell)/products/page.tsx';
import ReviewsPage from '../app/(shell)/reviews/page.tsx';
import TagSuggestionsPage from '../app/(shell)/tag-suggestions/page.tsx';
import ValueSuggestionsPage from '../app/(shell)/value-suggestions/page.tsx';

afterEach(cleanup);

const query = { searchParams: Promise.resolve({}) };
it.each([
  ['Offers', () => OffersPage()],
  ['Products', () => ProductsPage()],
  ['Reviews', () => ReviewsPage(query)],
  ['Tag suggestions', () => TagSuggestionsPage(query)],
  ['Value suggestions', () => ValueSuggestionsPage(query)],
])('%s', async (_name, page) => {
  mocks.session.timezone = null;
  render(await page());
  expect(screen.getByRole('status').textContent).toBe('Australia/Brisbane');
  cleanup();
  mocks.session.timezone = 'Asia/Tehran';
  render(await page());
  expect(screen.getByRole('status').textContent).toBe('Asia/Tehran');
});

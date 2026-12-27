import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsPageContext } from '../../../../src/analytics/analytics-page.tsx';
import AnalyticsSellerMapPage from './page.tsx';

// The seller map on the server: the browser gets the street map the proxy wrote the page's policy for,
// and nothing else (ADR-0074, decision 3.4; ADR-0080).

const MAP = {
  token: `pk.${'a'.repeat(40)}`,
  lightStyle: 'mapbox://styles/a/light',
  darkStyle: 'mapbox://styles/a/dark',
};
const mocks = vi.hoisted(() => ({ get: vi.fn(), streetMap: null as string | null }));
vi.mock('next/headers', () => ({
  headers: () =>
    Promise.resolve(
      new Headers({
        host: 'admin.zz.test',
        ...(mocks.streetMap === null ? {} : { 'x-mp-street-map': mocks.streetMap }),
      }),
    ),
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../../../src/server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'ZZ' }) }));
vi.mock('../../../../src/seller-map/seller-map-page.tsx', () => ({ SellerMapPage: () => null }));
vi.mock('../../../../src/analytics/analytics-page.tsx', () => ({
  analyticsMetadata: vi.fn(),
  renderAnalyticsShell: ({
    children,
  }: {
    readonly children: (page: AnalyticsPageContext) => ReactNode;
  }) =>
    children({
      session: { csrfToken: 'c', permissionKeys: [] },
      title: 'Seller map',
      selection: { id: '30d' },
      today: '2026-12-26',
      zone: 'UTC',
    } as unknown as AnalyticsPageContext),
}));

type Props = Record<string, unknown>;
/** The props the page sends to the browser. */
async function sent(): Promise<Props> {
  const page = AnalyticsSellerMapPage({ searchParams: Promise.resolve({}) }) as unknown;
  if (!isValidElement(page)) throw new Error('no page');
  const { type, props } = page as ReactElement<Props>;
  const map = await (type as (props: Props) => Promise<ReactElement<Props>>)(props);
  return map.props;
}

beforeEach(() => mocks.get.mockReset());

describe('the seller map page on the server', () => {
  it.each<[string, string | null, object | null]>([
    ['the street map of the proxy', JSON.stringify(MAP), MAP],
    ['the plain map without one', null, null],
    [
      'the plain map for a secret token',
      JSON.stringify({ ...MAP, token: `sk.${'a'.repeat(40)}` }),
      null,
    ],
    ['the plain map for something else', 'nonsense', null],
  ])('draws %s, also when the filters cannot be read', async (_name, header, mapbox) => {
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    mocks.streetMap = header;
    expect(await sent()).toMatchObject({
      mapbox,
      marketId: 'ZZ',
      canSeePostcodes: false,
      canSeeProducts: false,
      canSeeMoney: false,
    });
  });
});

import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsPageContext } from '../../../../src/analytics/analytics-page.tsx';
import AnalyticsSellerMapPage from './page.tsx';

// The seller map on the server: the Mapbox token goes to the browser only where the Market's switch
// is on (ADR-0074, decision 3.4).

const TOKEN = { token: 'pk.x', lightStyle: 'l', darkStyle: 'd' };
const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'admin.zz.test' })),
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/config.ts', () => ({ panelConfig: () => ({ sellerMap: TOKEN }) }));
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
  it.each([
    ['on', { kind: 'ok', body: { mapboxEnabled: true, regions: [] } }, TOKEN],
    ['off', { kind: 'ok', body: { mapboxEnabled: false, regions: [] } }, null],
    ['not readable', { kind: 'unavailable' }, null],
  ])('with the switch %s', async (_name, read, mapbox) => {
    mocks.get.mockResolvedValue(read);
    expect(await sent()).toMatchObject({
      mapbox,
      marketId: 'ZZ',
      canSeePostcodes: false,
      canSeeProducts: false,
      canSeeMoney: false,
    });
  });
});

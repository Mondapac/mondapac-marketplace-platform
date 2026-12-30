// @vitest-environment jsdom
// The map's chunk does not load (a tab open during a release): the drawn map takes its place and the
// page around it, with what the buyer typed, stays.
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { DeliveryMap } from '../src/delivery/delivery-map.tsx';
import { DEFAULT_MAP_STYLE } from '../src/delivery/map-config.ts';

vi.mock('../src/delivery/mapbox-map.tsx', () => {
  throw Object.assign(new Error('Failed to load chunk'), { name: 'ChunkLoadError' });
});
vi.mock('../src/delivery/stub-map.tsx', () => ({
  StubMap: ({ areaName }: { readonly areaName: string }) => <p>Drawn map of {areaName}</p>,
}));
afterEach(cleanup);

it('shows the drawn map and keeps the typed address', async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <input aria-label="Address" defaultValue="1 Queen Street" />
      <DeliveryMap
        map={{ token: 'pk.test', style: DEFAULT_MAP_STYLE }}
        areaName="Greater Brisbane"
        boundary={[]}
        bounds={{ north: -27, south: -28, west: 152.5, east: 153.5 }}
        labels={[]}
        point={{ lat: -27.47, lng: 153.02 }}
        outside={false}
        accuracy={false}
        onMove={() => undefined}
      />
    </NextIntlClientProvider>,
  );
  expect(await screen.findByText('Drawn map of Greater Brisbane')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Address').value).toBe('1 Queen Street');
});

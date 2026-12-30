// @vitest-environment jsdom
// The map's chunk does not load (a tab open during a release): a line of text takes its place and the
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
afterEach(cleanup);

it('says there is no map and keeps the typed address', async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <input aria-label="Address" defaultValue="1 Queen Street" />
      <DeliveryMap
        map={{ token: 'pk.test', style: DEFAULT_MAP_STYLE }}
        areaName="Greater Brisbane"
        boundary={[]}
        point={{ lat: -27.47, lng: 153.02 }}
        outside={false}
        accuracy={false}
        onMove={() => undefined}
      />
    </NextIntlClientProvider>,
  );
  expect(
    await screen.findByText('The map did not load. You can carry on without it.'),
  ).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('Address').value).toBe('1 Queen Street');
});

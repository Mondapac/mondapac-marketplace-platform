// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { AreaNames, AreaRow } from '../../service-area-names/types.ts';
import { ServiceAreaPickerField } from './service-area-picker-field.tsx';

const call = vi.mocked(callApi);
const area = (code: string, name: string, deliveryEnabled = true): AreaRow => ({
  code,
  region: 'QLD',
  sellerOnboardingEnabled: true,
  deliveryEnabled,
  names: { en: { name, configuredName: name, edited: false } },
  actions: [],
});
const AREAS: AreaNames = {
  defaultLanguage: 'en',
  languages: ['en'],
  areas: [area('greater-brisbane', 'Greater Brisbane'), area('gold-coast', 'Gold Coast', false)],
};
const change = vi.fn();
const mount = (ids: readonly string[], locale = 'en-AU') =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <ServiceAreaPickerField
        label="Delivery areas"
        ids={ids}
        max={20}
        ordered={false}
        disabled={false}
        onChange={change}
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(cleanup);

it('names the picks by area code, and marks an area with no delivery and one that is gone', async () => {
  call.mockResolvedValue({ ok: true, status: 200, body: AREAS } as never);
  mount(['greater-brisbane', 'old-town']);
  expect(await screen.findByText('Greater Brisbane')).toBeTruthy();
  expect(screen.getByText('Area old-town')).toBeTruthy();
  expect(screen.getByText('Removed')).toBeTruthy();
  fireEvent.click(screen.getByRole('combobox', { name: 'Add to Delivery areas' }));
  fireEvent.click(await screen.findByRole('option', { name: /Gold Coast.*No delivery now/u }));
  expect(change).toHaveBeenCalledWith(
    ['greater-brisbane', 'old-town', 'gold-coast'],
    expect.any(Function),
  );
});

it("names an area in the page's language, and in English when it has no name there", async () => {
  const [brisbane, coast] = AREAS.areas as [AreaRow, AreaRow];
  const german = { name: 'Großraum Brisbane', configuredName: null, edited: true };
  const areas = [{ ...brisbane, names: { ...brisbane.names, de: german } }, coast];
  call.mockResolvedValue({ ok: true, status: 200, body: { ...AREAS, areas } } as never);
  mount(['greater-brisbane', 'gold-coast'], 'de-AU');
  expect(await screen.findByText('Großraum Brisbane')).toBeTruthy();
  expect(screen.getByText('Gold Coast')).toBeTruthy();
});

it('says so in place when the areas cannot be read, and reads them again', async () => {
  call.mockResolvedValueOnce({
    ok: false,
    failure: { status: 403, code: 'access.denied' },
  } as never);
  call.mockResolvedValue({ ok: true, status: 200, body: AREAS } as never);
  mount(['greater-brisbane']);
  expect(await screen.findByText('The delivery areas could not be read.')).toBeTruthy();
  expect(screen.getByText('Area greater-brisbane')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Greater Brisbane')).toBeTruthy();
});

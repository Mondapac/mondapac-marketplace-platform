// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { StorePickerField } from './store-picker-field.tsx';
import { answerOf, uuid } from '../../../test/sliders-data.ts';

const call = vi.mocked(callApi);
const bodies = () => call.mock.calls.map(([, , body]) => body);
afterEach(cleanup);

it('names the pick by its id, searches from two letters on and marks a store buyers do not see', async () => {
  call.mockImplementation((_method, path, body) =>
    Promise.resolve({ ok: true, status: 200, body: answerOf(path, body ?? {}) } as never),
  );
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  const change = vi.fn();
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StorePickerField
        label="Store"
        ids={[uuid(801)]}
        max={1}
        ordered={false}
        disabled={false}
        csrfToken="c1"
        onChange={change}
      />
    </NextIntlClientProvider>,
  );
  await screen.findByText('Family Fruit Co');
  expect(call.mock.calls[0]).toEqual([
    'POST',
    'sellers/admin/sellers/list',
    { ids: uuid(801), pageSize: 100 },
    'c1',
  ]);
  fireEvent.click(screen.getByRole('combobox', { name: 'Store' }));
  const search = await screen.findByRole('combobox', { name: 'Search stores by name' });
  fireEvent.change(search, { target: { value: 'c' } });
  await waitFor(() => expect(bodies().at(-1)).toEqual({ view: 'all', sort: 'name', pageSize: 20 }));
  fireEvent.change(search, { target: { value: 'corner' } });
  await waitFor(() => expect(bodies().at(-1)).toMatchObject({ q: 'corner' }));
  const option = await screen.findByRole('option', { name: /Corner Dairy.*Not shown/ });
  fireEvent.click(option);
  expect(change).toHaveBeenCalledWith([uuid(802)], expect.any(Function));
});

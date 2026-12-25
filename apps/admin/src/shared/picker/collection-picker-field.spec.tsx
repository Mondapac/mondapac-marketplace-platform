// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { CollectionPickerField } from './collection-picker-field.tsx';

const call = vi.mocked(callApi);
afterEach(cleanup);

const row = (id: string, internalName: string, status: string, sourceKind: string) => ({
  id,
  internalName,
  status,
  sourceKind,
  content: 'product',
});
const LIBRARY = [
  row('s1', 'Ramadan picks', 'live', 'chosen'),
  row('s2', 'Eid gifts', 'ended', 'chosen'),
  row('s3', 'Not ready', 'draft', 'chosen'),
  row('s4', 'Old picks', 'archived', 'chosen'),
  row('s5', 'Best sellers', 'live', 'best-sellers'),
];

it('offers published hand-picked showcases only, and marks a pick that can no longer be used', async () => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((_method, path) => {
    const found = LIBRARY.find((one) => path.endsWith(`/${one.id}`));
    const answer = path.includes('?')
      ? { ok: true, status: 200, body: { items: LIBRARY, total: LIBRARY.length } }
      : found === undefined
        ? { ok: false, failure: { status: 404, code: 'not-found' } }
        : {
            ok: true,
            status: 200,
            body: { ...found, live: { config: { source: { kind: found.sourceKind } } } },
          };
    return Promise.resolve(answer as never);
  });
  const change = vi.fn();
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <CollectionPickerField
        label="Collections"
        ids={['s2', 's4', 's9']}
        max={10}
        ordered={false}
        disabled={false}
        onChange={change}
      />
    </NextIntlClientProvider>,
  );
  await screen.findByText('Eid gifts');
  // The archived one and the one that is gone.
  expect(await screen.findAllByText('Cannot be used now')).toHaveLength(2);
  fireEvent.click(screen.getByRole('combobox', { name: 'Add to Collections' }));
  const offered = await screen.findAllByRole('option');
  expect(offered.map((option) => option.textContent)).toEqual([
    expect.stringContaining('Ramadan picks'),
    expect.stringContaining('Eid gifts'),
  ]);
  fireEvent.click(offered[0]!);
  expect(change).toHaveBeenCalledWith(['s2', 's4', 's9', 's1'], expect.any(Function));
});

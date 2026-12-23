// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { IDS, SLIDER, uuid, viewOf } from '../../../test/sliders-data.ts';
import { SliderPerformance } from './slider-performance.tsx';
import type { SliderView } from './slider-types.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body }) as never;
const counts = (impressions: number, clicks: number) => ({ impressions, clicks });
const STATS = {
  sliderId: SLIDER,
  ...counts(71204, 2281),
  phone: counts(40000, 1500),
  desktop: counts(31204, 781),
  slides: [
    {
      slideId: IDS.live,
      ...counts(31510, 1323),
      phone: counts(20000, 980),
      desktop: counts(11510, 343),
    },
    {
      slideId: IDS.scheduled,
      ...counts(16870, 489),
      phone: counts(9000, 300),
      desktop: counts(7870, 189),
    },
    // Removed from the slider since: summed in one row.
    { slideId: uuid(690), ...counts(3000, 30), phone: counts(1000, 10), desktop: counts(2000, 20) },
    { slideId: uuid(691), ...counts(1000, 10), phone: counts(1000, 10), desktop: counts(0, 0) },
  ],
  days: [],
};

function mount(view: SliderView = viewOf()) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SliderPerformance view={view} />
    </NextIntlClientProvider>,
  );
}
const term = (name: string) => screen.getByText(name, { selector: 'dt' }).nextElementSibling;

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue(ok({ from: '', to: '', truncated: false, sliders: [STATS] }));
});
afterEach(cleanup);

describe('a slider’s Performance tab', () => {
  it('shows the totals and each published slide in its order, with removed slides summed', async () => {
    mount();
    await waitFor(() => expect(term('Times shown')?.textContent).toBe('71,204'));
    expect(term('Clicks')?.textContent).toBe('2,281');
    expect(term('Click rate')?.textContent).toBe('3.2%');
    expect(term('Clicks on slide 1')?.textContent).toBe('58%');
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'Lamb and beef, ready for the grill',
      'Boxing Day fruit boxes',
      'Fresh from the dairy',
      'Date Fest: date boxes from $12',
      '2 earlier slides',
    ]);
    const cells = (row: number) =>
      within(rows[row]!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent);
    expect(cells(0)).toEqual(['1', '31,510', '1,323', '4.2%', '4.9%', '3%']);
    // Never seen in the span: zero, and no rate.
    expect(cells(2)).toEqual(['3', '0', '0', '-', '-', '-']);
    expect(cells(4)).toEqual(['-', '4,000', '40', '1%', '1%', '1%']);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]![1]).toMatch(
      new RegExp(`^engagement/admin/slider-stats\\?ids=${SLIDER}&from=`),
    );
  });

  it('reads again for another period, says so when the numbers cannot be read, and tries again', async () => {
    mount();
    await waitFor(() => expect(term('Times shown')?.textContent).toBe('71,204'));
    call.mockResolvedValue({ ok: false, status: 503, body: {} } as never);
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    await waitFor(() =>
      expect(screen.getByText('The numbers could not be loaded. Try again later.')).toBeTruthy(),
    );
    call.mockResolvedValue(ok({ from: '', to: '', truncated: false, sliders: [STATS] }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(term('Times shown')?.textContent).toBe('71,204'));
    expect(call.mock.calls[2]![1]).toBe(call.mock.calls[1]![1]);
    const [, path] = call.mock.calls[1]!;
    const query = new URLSearchParams(String(path).split('?')[1]);
    const days = (Date.parse(query.get('to')!) - Date.parse(query.get('from')!)) / 86_400_000 + 1;
    expect(days).toBe(7);
  });

  it('says the numbers start after publishing when buyers have not seen the slider', async () => {
    call.mockResolvedValue(ok({ from: '', to: '', truncated: false, sliders: [] }));
    mount(viewOf({ published: null, status: 'draft' }));
    expect(
      screen.getByText(
        'Buyers have not seen this slider yet: the numbers start after it is published.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(term('Clicks on slide 1')?.textContent).toBe('-'));
  });
});

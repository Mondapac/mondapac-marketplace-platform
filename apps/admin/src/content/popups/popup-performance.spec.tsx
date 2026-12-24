// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PopupPerformance } from './popup-performance.tsx';
import { readPopupPerformance } from './popup-stats.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000003';
// 28 December has not finished, so the last day counted is the 27th.
const NOW = new Date('2026-12-28T03:00:00Z');
const day = (
  value: string,
  phone: readonly [number, number, number],
  desktop: readonly [number, number, number],
) => {
  const counts = ([shown, used, closed]: readonly [number, number, number]) => ({
    shown,
    used,
    closed,
  });
  return {
    day: value,
    ...counts([phone[0] + desktop[0], phone[1] + desktop[1], phone[2] + desktop[2]]),
    phone: counts(phone),
    desktop: counts(desktop),
  };
};
const answer = (days: unknown[]) =>
  ({ ok: true, status: 200, body: { from: '', to: '', popups: [{ popupId: ID, days }] } }) as never;
const DAYS = [
  // The 14 days before: 30 November to 13 December.
  day('2026-11-30', [500, 20, 300], [300, 20, 212]),
  day('2026-12-13', [100, 8, 60], [100, 11, 68]),
  // The last 14 days: 14 to 27 December.
  day('2026-12-14', [600, 40, 360], [400, 30, 240]),
  day('2026-12-27', [61, 4, 36], [59, 2, 36]),
];
const mount = (everLive = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PopupPerformance popupId={ID} everLive={everLive} />
    </NextIntlClientProvider>,
  );
const tile = (name: string) => {
  const box = screen.getByText(name, { selector: 'dt' }).parentElement!;
  return [...box.querySelectorAll('dd')].map((dd) => dd.textContent);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  call.mockResolvedValue(answer(DAYS));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the numbers of a popup’s Performance card', () => {
  it('asks once for 28 finished UTC days, and parts them into two periods with every day present', async () => {
    const numbers = await readPopupPerformance(ID, NOW);
    expect(call.mock.calls).toEqual([
      ['GET', `engagement/admin/popup-stats?ids=${ID}&from=2026-11-30&to=2026-12-27`],
    ]);
    expect(numbers?.current).toMatchObject({ shown: 1120, used: 76, closed: 672, onPhones: 661 });
    expect(numbers?.before).toMatchObject({ shown: 1000, used: 59, closed: 640, onPhones: 600 });
    expect(numbers?.current.days).toHaveLength(14);
    expect(numbers?.current.days.slice(0, 2)).toEqual([
      { day: '2026-12-14', shown: 1000 },
      { day: '2026-12-15', shown: 0 },
    ]);
    expect(numbers?.before.days.at(-1)).toEqual({ day: '2026-12-13', shown: 200 });
  });
});

describe('a popup’s Performance card', () => {
  it('shows the numbers with their change, in words for a screen reader', async () => {
    mount();
    await waitFor(() => expect(tile('Shown')[0]).toBe('~1,120'));
    expect(tile('Shown')[1]).toBe('▲ 12%Up 12% on the 14 days before');
    expect(tile('Button used')).toEqual(['6.8%', '▲ 0.9 ptUp 0.9 pt on the 14 days before']);
    expect(tile('Closed')).toEqual(['60%', '▼ 4 ptDown 4 pt on the 14 days before']);
    expect(tile('On phones')).toEqual(['59%']);
    expect(screen.getByText(/^Approximate daily counts/)).toBeTruthy();
    // The chart has its numbers as a table too.
    fireEvent.click(screen.getByRole('button', { name: 'View as table' }));
    expect(screen.getAllByRole('row')).toHaveLength(15);
  });

  it('shows no change against days without a view', async () => {
    call.mockResolvedValue(answer(DAYS.slice(2)));
    mount();
    await waitFor(() => expect(tile('Shown')).toEqual(['~1,120']));
    expect(tile('Button used')).toEqual(['6.8%']);
  });

  it('says so, and reads nothing, before the popup was ever live', () => {
    mount(false);
    expect(
      screen.getByText('No numbers yet. Counts start the day the popup goes live.'),
    ).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('says so when it was live but not shown in these days', async () => {
    call.mockResolvedValue(answer([]));
    mount();
    expect(await screen.findByText('Not shown in the last 28 days.')).toBeTruthy();
  });

  it('says so when the numbers cannot be read, and tries again', async () => {
    call.mockResolvedValueOnce({ ok: false, status: 503, body: {} } as never);
    mount();
    expect(await screen.findByText('Numbers could not be loaded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(tile('Shown')[0]).toBe('~1,120'));
    expect(call).toHaveBeenCalledTimes(2);
  });
});

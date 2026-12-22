// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcasePerformance } from './showcase-performance.tsx';
import {
  MAX_STATS_IDS,
  clickRate,
  fallbackRate,
  createShowcaseStatsStore,
  statsSpan,
  type ShowcaseStats,
} from './showcase-stats.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
const stats = (
  showcaseId: string,
  impressions: number,
  clicks: number,
  cartAdds = 0,
  fallbackImpressions = 0,
): ShowcaseStats => ({
  showcaseId,
  impressions,
  clicks,
  cartAdds,
  fallbackImpressions,
  days: [],
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('showcase stats helpers', () => {
  it('spans the last N UTC days, today included, within the route cap', () => {
    const now = new Date('2026-12-22T23:30:00-10:00'); // 2026-12-23 09:30 UTC
    expect(statsSpan(30, now)).toEqual({ from: '2026-11-24', to: '2026-12-23' });
    expect(statsSpan(1, now)).toEqual({ from: '2026-12-23', to: '2026-12-23' });
    expect(statsSpan(500, now).from).toBe('2026-09-23'); // 92 days
  });

  it('gives no click rate without views', () => {
    expect(clickRate({ impressions: 0, clicks: 3 })).toBeNull();
    expect(clickRate({ impressions: 200, clicks: 3 })).toBeCloseTo(0.015);
    expect(fallbackRate({ impressions: 0, fallbackImpressions: 0 })).toBeNull();
    expect(fallbackRate({ impressions: 200, fallbackImpressions: 50 })).toBeCloseTo(0.25);
  });

  it('reads the ids asked in one render together, in parts of the route cap', async () => {
    const read = vi.fn((ids: readonly string[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, stats(id, 1, 0)] as const))),
    );
    const store = createShowcaseStatsStore({ from: '2026-12-01', to: '2026-12-22' }, read);
    const ids = Array.from({ length: MAX_STATS_IDS + 5 }, (_, n) => `id-${n}`);
    for (const id of ids) store.want(id);
    store.want('id-0'); // asked twice, read once
    expect(store.get('id-0')).toBe('loading');
    await vi.waitFor(() => expect(store.get(`id-${MAX_STATS_IDS + 4}`)).not.toBe('loading'));
    expect(read.mock.calls.map(([part]) => part.length)).toEqual([MAX_STATS_IDS, 5]);
    expect(store.get('id-3')).toMatchObject({ impressions: 1 });
  });

  it('marks the ids of a failed read as failed, never as zero', async () => {
    const store = createShowcaseStatsStore({ from: '2026-12-01', to: '2026-12-22' }, () =>
      Promise.resolve(null),
    );
    store.want('a');
    await vi.waitFor(() => expect(store.get('a')).toBe('failed'));
  });
});

describe('showcase performance card', () => {
  const mount = (published = true) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ShowcasePerformance showcaseId={ID} published={published} />
      </NextIntlClientProvider>,
    );

  it('shows views, clicks, click rate, cart adds and fallback share of the last 30 days, and says they are approximate', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        from: 'x',
        to: 'y',
        truncated: false,
        showcases: [stats(ID, 2000, 30, 12, 500)],
      },
    });
    mount();
    expect(await screen.findByText('2,000')).toBeTruthy();
    expect(screen.getByText('30')).toBeTruthy();
    expect(screen.getByText('1.5%')).toBeTruthy();
    expect(screen.getByText('Cart add taps')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('Shown on fallback')).toBeTruthy();
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.getByText(/Approximate numbers/)).toBeTruthy();
    const path = String(call.mock.calls[0]![1]);
    expect(path.startsWith(`engagement/admin/showcase-stats?ids=${ID}&`)).toBe(true);
  });

  it('reads again for another period', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { from: 'x', to: 'y', truncated: false, showcases: [stats(ID, 0, 0)] },
    });
    mount();
    expect((await screen.findAllByText('-')).length).toBe(2); // no views: no click rate, no fallback share
    await act(async () => {
      screen.getByRole('radio', { name: '7 days' }).click();
      await Promise.resolve();
    });
    const spans = call.mock.calls.map(([, path]) => {
      const query = new URLSearchParams(String(path).split('?')[1]);
      return [query.get('from'), query.get('to')];
    });
    expect(spans).toHaveLength(2);
    const days = ([from, to]: (string | null)[]) =>
      (Date.parse(to!) - Date.parse(from!)) / 86_400_000 + 1;
    expect(spans.map(days)).toEqual([30, 7]);
  });

  it('says so when the numbers cannot be read', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 500, code: 'internal' } });
    mount();
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
  });

  it('explains the zeros of a showcase buyers have not seen yet', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { from: 'x', to: 'y', truncated: false, showcases: [stats(ID, 0, 0)] },
    });
    mount(false);
    expect(await screen.findByText(/numbers start after it is published/)).toBeTruthy();
  });
});

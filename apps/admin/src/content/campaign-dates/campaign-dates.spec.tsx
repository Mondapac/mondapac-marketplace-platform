// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { CampaignDatesNote, HiddenByCampaign } from './campaign-notes.tsx';
import {
  MAX_CONTENT_CAMPAIGN_IDS,
  createContentCampaignsStore,
  namedCampaigns,
  type CampaignsValue,
  type HoldingCampaign,
} from './content-campaigns.ts';

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const campaign = (state: HoldingCampaign['state'], n = 1, days = '01-10'): HoldingCampaign => ({
  id: `c-${state}-${n}`,
  name: `${state} ${n}`,
  state,
  startsAt: '2027-01-01T00:00:00Z',
  endsAt: `2027-${days}T14:00:00Z`,
});
const RUNNING = campaign('RUNNING');
const NEXT = campaign('SCHEDULED');
const OVER = campaign('ENDED');
const held = (...campaigns: HoldingCampaign[]) => ({
  id: 'p1',
  hidden: campaigns.every(({ state }) => state !== 'RUNNING'),
  campaigns,
});
const answers = (items: readonly unknown[], byCampaignDates = true) =>
  call.mockResolvedValue({ ok: true, status: 200, body: { byCampaignDates, items } } as never);

const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone={ZONE}>
      {node}
    </NextIntlClientProvider>,
  );
const note = (value: CampaignsValue, canOpen = true) =>
  show(<CampaignDatesNote kind="POPUP" value={value} zone={ZONE} canOpen={canOpen} />).container;

beforeEach(() => {
  vi.clearAllMocks();
  // A time names its year only when that is not the year of today: the clock decides it.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T00:00:00.000Z') });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('the campaigns to name', () => {
  it('names every running one, else the next one, else all that ended, the last first', () => {
    const second = campaign('RUNNING', 2);
    expect(namedCampaigns(held(OVER, RUNNING, second, NEXT))).toEqual([RUNNING, second]);
    expect(namedCampaigns(held(OVER, NEXT, campaign('SCHEDULED', 2)))).toEqual([NEXT]);
    const later = campaign('ENDED', 2, '01-20');
    expect(namedCampaigns(held(OVER, later, campaign('ENDED', 3, '01-05')))).toEqual([
      later,
      OVER,
      campaign('ENDED', 3, '01-05'),
    ]);
  });
});

describe('the store', () => {
  it('reads the ids of one render together, in parts of the route cap', async () => {
    answers([{ ...held(NEXT), id: 'id-3' }]);
    const store = createContentCampaignsStore('SLIDE');
    const ids = Array.from({ length: MAX_CONTENT_CAMPAIGN_IDS + 5 }, (_, n) => `id-${n}`);
    for (const id of [...ids, 'id-0']) store.want(id);
    expect(store.get('id-3')).toBe('loading');
    await vi.waitFor(() => expect(store.get(ids.at(-1)!)).toBeNull());
    expect(store.get('id-3')).toMatchObject({ hidden: true });
    const asked = call.mock.calls.map(
      ([, path]) => new URLSearchParams(path.split('?')[1]).get('ids')!.split(',').length,
    );
    expect(asked).toEqual([MAX_CONTENT_CAMPAIGN_IDS, 5]);
    expect(call.mock.calls[0]?.[1]).toContain('kind=SLIDE');
  });

  it('marks a failed read as failed, never as shown', async () => {
    call.mockRejectedValue(new Error('offline'));
    const store = createContentCampaignsStore('POPUP');
    store.want('a');
    await vi.waitFor(() => expect(store.get('a')).toBe('failed'));
  });
});

describe('the note of an editor', () => {
  it('says until when buyers see a piece of a running campaign', () => {
    note(held(RUNNING));
    expect(screen.getByText('A campaign sets when this popup shows')).toBeTruthy();
    // 14:00 UTC is midnight in Brisbane.
    expect(screen.getByText(/“RUNNING 1” is running until Jan 11, 2027, 12:00 AM\./)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open campaign “RUNNING 1”' });
    expect(link.getAttribute('href')).toBe('/campaigns/c-RUNNING-1');
  });

  it('says it is hidden before the start and after the end', () => {
    note(held(NEXT));
    expect(screen.getByText('Hidden until its campaign starts')).toBeTruthy();
    cleanup();
    note(held(OVER));
    expect(screen.getByText('Hidden because its campaign has ended')).toBeTruthy();
    expect(screen.getByText(/out of every ended campaign/)).toBeTruthy();
  });

  it('names every ended campaign, because each keeps the piece hidden', () => {
    note(held(OVER, campaign('ENDED', 2, '01-20')));
    expect(screen.getByText('Hidden because its campaigns have ended')).toBeTruthy();
    expect(screen.getByText(/“ENDED 1” ended on/)).toBeTruthy();
    expect(screen.getByText(/“ENDED 2” ended on/)).toBeTruthy();
  });

  it('names the campaign without a link to an admin who may not open it', () => {
    note(held(NEXT), false);
    expect(screen.getByText(/“SCHEDULED 1” runs from/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows nothing when no campaign decides, and says so when that is not known', () => {
    expect(note(null).textContent).toBe('');
    expect(note('loading').textContent).toBe('');
    expect(note('failed').textContent).toContain('could not check');
  });
});

describe('the note of a list row', () => {
  const row = () =>
    show(<HiddenByCampaign store={createContentCampaignsStore('POPUP')} id="p1" zone={ZONE} />);

  it('says the piece is hidden, with the campaign and its dates', async () => {
    answers([held(NEXT)]);
    row();
    expect(await screen.findByText('Hidden by campaign')).toBeTruthy();
    expect(screen.getByText('“SCHEDULED 1” starts Jan 1, 2027')).toBeTruthy();
  });

  it('adds nothing while the campaign runs or the Market does not use campaign dates', async () => {
    answers([held(RUNNING)]);
    const running = row();
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(running.container.textContent).toBe('');
    answers([], false);
    const off = row();
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(off.container.textContent).toBe('');
  });

  it('says when the dates could not be checked', async () => {
    call.mockResolvedValue({ ok: false, status: 503 } as never);
    row();
    expect(await screen.findByText('Campaign dates not checked')).toBeTruthy();
  });
});

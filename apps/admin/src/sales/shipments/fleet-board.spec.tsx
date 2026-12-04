// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { FleetBoardView } from './fleet-board.tsx';
import type { FleetBoard, FleetBoardRow } from './fleet-board-types.ts';

const call = vi.mocked(callApi);
afterEach(cleanup);

const row = (over: Partial<FleetBoardRow>): FleetBoardRow => ({
  fleet: 'uber_direct',
  displayName: 'Uber Direct',
  enabled: true,
  shipments: 6,
  active: 2,
  problems: 1,
  noUpdate: 1,
  medianBookedToDeliveredMinutes: 125,
  feed: 'webhook',
  lastFeedAt: '2026-12-04T01:00:00.000Z',
  ...over,
});
const board = (range: 'today' | '7d', fleets: FleetBoardRow[]): FleetBoard => ({
  range,
  since: '2026-12-03T14:00:00.000Z',
  noUpdateMinutes: 30,
  fleets,
});
const FLEETS = [
  row({}),
  row({ fleet: 'zoom2u', displayName: 'Zoom2u', enabled: false }),
  row({ fleet: 'auspost', displayName: 'Australia Post', shipments: 0, active: 0, problems: 0 }),
];
const show = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <FleetBoardView zone="Australia/Brisbane" />
    </NextIntlClientProvider>,
  );

describe('Fleet board', () => {
  it('shows the numbers of a live fleet, and words for an inactive one and one with nothing', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: board('today', FLEETS) });
    show();
    const table = await screen.findByRole('table');
    const uber = within(table).getByRole('row', { name: /Uber Direct/ });
    expect(uber.textContent).toContain('2 h 5 min');
    expect(uber.textContent).toContain('Sends updates');
    expect(
      within(table).getByRole('columnheader', { name: 'No status change > 30 min' }),
    ).toBeTruthy();
    expect(within(table).getByRole('row', { name: /Zoom2u/ }).textContent).toContain(
      'Not active in this Market',
    );
    expect(within(table).getByRole('row', { name: /Australia Post/ }).textContent).toContain(
      'No deliveries today',
    );
    expect(call).toHaveBeenCalledWith('GET', 'shipping/admin/fleet-board?range=today');
  });

  it('asks again for the last 7 days and words the empty fleet for that period', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: board('today', FLEETS) });
    show();
    await screen.findByRole('table');
    call.mockResolvedValue({ ok: true, status: 200, body: board('7d', FLEETS) });
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith('GET', 'shipping/admin/fleet-board?range=7d'),
    );
    await waitFor(() =>
      expect(screen.getAllByText('No deliveries in the last 7 days').length).toBeGreaterThan(0),
    );
  });

  it('says so when the board cannot be loaded, and loads again on Try again', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 503, code: 'shipping.unavailable' },
    });
    show();
    expect(await screen.findByText('The fleet board could not be loaded.')).toBeTruthy();
    call.mockResolvedValue({ ok: true, status: 200, body: board('today', FLEETS) });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table')).toBeTruthy();
  });
});

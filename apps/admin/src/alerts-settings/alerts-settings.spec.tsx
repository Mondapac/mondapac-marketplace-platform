// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { callApi } from '../api/client.ts';
import { AdminAlertsPanel } from './admin-alerts-panel.tsx';
import { OrderAlertsPanel } from './order-alerts-panel.tsx';
import {
  ADMIN_ALERTS_PATH,
  adminAlertsInForceOf,
  ALERT_KINDS,
  kindsOf,
  NO_ALERTS,
  ORDER_ALERTS_PATH,
  sentValue,
  settingOf,
  withKind,
  type AlertsAnswer,
} from './types.ts';

const call = vi.mocked(callApi);
const NONE: AlertsAnswer = { settings: [] };
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');

beforeEach(() => {
  vi.clearAllMocks();
  call.mockImplementation(
    (method, _path, body) =>
      Promise.resolve(
        method === 'GET'
          ? { ok: true, status: 200, body: { history: [] } }
          : {
              ok: true,
              status: 200,
              body: {
                settings: (body as { changes: { code: string; value: string }[] }).changes.map(
                  ({ code, value }) => ({ code, value, version: 1, updatedAt: null }),
                ),
              },
            },
      ) as never,
  );
});
afterEach(cleanup);

describe('alert settings values', () => {
  it('checks each number against its bounds', () => {
    expect(sentValue('order-alerts-first-seconds', ' 5 ')).toBe('5');
    for (const bad of ['4', '31', '', '5.5', 'x']) {
      expect(sentValue('order-alerts-first-seconds', bad)).toBeNull();
    }
    expect(sentValue('order-alerts-silence-minutes', '15')).toBe('15');
    expect(sentValue('admin-alerts-rings', '6')).toBeNull();
  });

  it('keeps the urgent kinds in the order the API keeps them', () => {
    const two = withKind('review-held', 'offer-queue-backlog', true);
    expect(two).toBe('offer-queue-backlog,review-held');
    expect(withKind('review-held', 'review-held', false)).toBe(NO_ALERTS);
    expect(kindsOf(NO_ALERTS)).toEqual([]);
    expect(kindsOf('review-held,unknown')).toEqual(['review-held']);
  });

  it('refuses a malformed answer of what is in force', () => {
    expect(adminAlertsInForceOf({ urgent: ['review-held'], rings: 2 })).toEqual({
      urgent: ['review-held'],
      rings: 2,
    });
    for (const bad of [null, {}, { urgent: 'x', rings: 3 }, { urgent: [], rings: 0 }]) {
      expect(adminAlertsInForceOf(bad)).toBeNull();
    }
  });

  it('falls back to the launch value of a row the API did not name', () => {
    expect(settingOf(NONE, 'order-alerts-tone').value).toBe('rising');
  });
});

describe('OrderAlertsPanel', () => {
  const mount = (canManage = true, acceptanceHref: string | null = '/settings/order-acceptance') =>
    render(
      wrap(
        <OrderAlertsPanel
          initial={NONE}
          canManage={canManage}
          csrfToken="csrf"
          acceptanceHref={acceptanceHref}
        />,
      ),
    );

  it('saves only what changed, with the version the admin saw', async () => {
    mount();
    fireEvent.change(field('Sound'), { target: { value: 'bell' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Loud' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Sellers can turn the order sound off' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Counter screen' }));
    fireEvent.change(field('Silence button lasts (minutes)'), { target: { value: '10' } });
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toEqual([
      'PUT',
      ORDER_ALERTS_PATH,
      {
        changes: [
          { code: 'order-alerts-tone', value: 'bell', expectedVersion: 0 },
          { code: 'order-alerts-volume', value: 'loud', expectedVersion: 0 },
          { code: 'order-alerts-silence-minutes', value: '10', expectedVersion: 0 },
          { code: 'order-alerts-seller-off', value: 'off', expectedVersion: 0 },
          { code: 'order-alerts-counter-screen', value: 'off', expectedVersion: 0 },
        ],
      },
      'csrf',
    ]);
  });

  it('has phone notifications off until an admin turns them on', async () => {
    mount();
    const phones = screen.getByRole('switch', { name: 'Phone notifications' });
    expect(phones.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(phones);
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]![2]).toEqual({
      changes: [{ code: 'order-alerts-phone-notifications', value: 'on', expectedVersion: 0 }],
    });
  });

  it('refuses a number out of bounds and sends nothing', async () => {
    mount();
    fireEvent.change(field('Repeat during the first 2 minutes (seconds)'), {
      target: { value: '2' },
    });
    save();
    await waitFor(() =>
      expect(screen.getAllByText('Enter a whole number from 5 to 30.').length).toBeGreaterThan(0),
    );
    expect(puts()).toHaveLength(0);
  });

  it('is read only without the manage key', () => {
    mount(false);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(field('Sound').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('points to Order acceptance for the reminder time, without a link where it does not open', () => {
    mount();
    expect(screen.getByRole('link', { name: 'Set in Order acceptance' })).toBeTruthy();
    cleanup();
    mount(true, null);
    expect(screen.queryByRole('link', { name: 'Set in Order acceptance' })).toBeNull();
    expect(screen.getByText('Set in Order acceptance.')).toBeTruthy();
  });

  it('keeps the draft and compares it when someone saved first', async () => {
    mount();
    fireEvent.change(field('Sound'), { target: { value: 'bell' } });
    call.mockImplementation(
      (method) =>
        Promise.resolve(
          method === 'PUT'
            ? { ok: false, failure: { status: 409, code: 'settings.conflict' } }
            : {
                ok: true,
                status: 200,
                body: {
                  history: [],
                  settings: [
                    { code: 'order-alerts-tone', value: 'phone', version: 4, updatedAt: null },
                  ],
                },
              },
        ) as never,
    );
    save();
    await screen.findByRole('button', { name: 'Show what changed' });
    expect(field('Sound').value).toBe('bell');
    save();
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]![2]).toEqual({
      changes: [{ code: 'order-alerts-tone', value: 'bell', expectedVersion: 4 }],
    });
  });
});

describe('AdminAlertsPanel', () => {
  it('lists every kind, and saves the chosen ones as one value', async () => {
    render(wrap(<AdminAlertsPanel initial={NONE} canManage csrfToken="csrf" />));
    const group = screen.getByRole('group', { name: 'Which notifications are urgent' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(ALERT_KINDS.length);
    fireEvent.click(within(group).getByLabelText('A review is held for moderation'));
    fireEvent.click(within(group).getByLabelText('A price change is held'));
    save();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]!.slice(1, 3)).toEqual([
      ADMIN_ALERTS_PATH,
      {
        changes: [
          {
            code: 'admin-alerts-urgent',
            value: 'price-hold-opened,review-held',
            expectedVersion: 0,
          },
        ],
      },
    ]);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import type { WaitingOrdersAnswer } from '@mondapac/ui';
import messages from '../../messages/en.json';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const chime = { ready: vi.fn(() => true), unlock: vi.fn(), play: vi.fn() };
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  createChime: () => chime,
}));

import { callApi } from '../api/client.ts';
import { SellerNotifications } from './seller-notifications.tsx';
import { ordersAnswered } from './orders-answered.ts';
import { showsNoticeBell, type Notice } from './types.ts';

const call = vi.mocked(callApi);
const SLOW = 10_000;
const OLD = '0190a000-0000-7000-8000-000000000001';
const NEW = '0190a000-0000-7000-8000-000000000002';
const ORDER = '0190a000-0000-7000-8000-0000000000a1';
const OFFER = '0190a000-0000-7000-8000-0000000000b1';
const PRODUCT = '0190a000-0000-7000-8000-0000000000c1';
const VARIANT = '0190a000-0000-7000-8000-0000000000d1';
const notice = (id: string, over: Partial<Notice> = {}): Notice => ({
  id,
  kind: 'seller.order-paid',
  params: { sellerOrderId: ORDER, items: 2 },
  createdAt: '2026-10-18T10:00:00.000Z',
  read: false,
  ...over,
});

let counts: { unread: number; newest: Notice | null }[] = [];
let visibility: DocumentVisibilityState = 'visible';
let seesOrders = true;
/** The Market accepts orders by itself unless a test says otherwise: then only notices ring. */
const AUTOMATIC: WaitingOrdersAnswer = {
  acceptance: 'automatic',
  waiting: 0,
  repeating: 0,
  nearestAcceptBy: null,
  remindFrom: null,
  newestPaidAt: null,
  now: '2026-10-18T10:00:00.000Z',
};
/** The shop's Order alerts settings, as the API answers them. */
let shopAlerts: () => unknown = () => null;
/** The waiting orders, or the status of a failed read. */
let waiting: () => WaitingOrdersAnswer | number = () => AUTOMATIC;

function answer(path: string, method: string) {
  if (path.endsWith('/unread-count')) {
    const next = counts.length > 1 ? counts.shift()! : counts[0]!;
    return { ok: true as const, status: 200, body: next };
  }
  if (path === 'sellers/store-settings/order-alerts') {
    return { ok: true as const, status: 200, body: shopAlerts() };
  }
  if (path === 'ordering/seller/orders/waiting') {
    const body = waiting();
    return typeof body === 'number'
      ? { ok: false as const, failure: { status: body, code: 'x' } }
      : { ok: true as const, status: 200, body };
  }
  if (method === 'POST') return { ok: true as const, status: 200, body: { marked: 1 } };
  return { ok: true as const, status: 200, body: { items: [notice(NEW)], next: null } };
}

const unreadCalls = () => call.mock.calls.filter(([, path]) => path.endsWith('/unread-count'));
const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <SellerNotifications csrfToken="csrf-1" seesOrders={seesOrders} />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  window.localStorage.clear();
  counts = [{ unread: 0, newest: null }];
  visibility = 'visible';
  seesOrders = true;
  waiting = () => AUTOMATIC;
  shopAlerts = () => null;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  call.mockImplementation((method, path) => Promise.resolve(answer(path, method)));
  chime.unlock.mockResolvedValue(true);
  chime.play.mockResolvedValue(true);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SellerNotifications polling', () => {
  it('asks for the count at once and every 30 s, and shows it on the bell', async () => {
    counts = [{ unread: 3, newest: notice(OLD) }];
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications, 3 unread' })));
    expect(unreadCalls()).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(unreadCalls()).toHaveLength(2);
  });

  const hide = (hidden: boolean) => {
    visibility = hidden ? 'hidden' : 'visible';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
  };

  it('goes on asking in a hidden tab while the sound is on, and rings there', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    hide(true);
    counts = [{ unread: 1, newest: notice(NEW) }];
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(unreadCalls()).toHaveLength(2);
    await waitFor(() => expect(chime.play).toHaveBeenCalledWith('rising', 1));
  });

  it('pauses in a hidden tab while the sound is off, and asks again as soon as it is back', async () => {
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    hide(true);
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(unreadCalls()).toHaveLength(1);
    hide(false);
    await waitFor(() => expect(unreadCalls()).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(unreadCalls()).toHaveLength(3);
  });
});

describe('SellerNotifications of a commission change', () => {
  const day = 20270301;
  const rates = { fromBps: 1500, toBps: 1650, startsOn: day };
  it.each([
    [
      'commission-rate-changed',
      { moment: 'scheduled', ...rates },
      /^From 1 Mar 2027, your commission changes from 15% to 16\.5%$/,
    ],
    [
      'commission-rate-changed',
      { moment: 'cancelled', ...rates },
      /^The commission change on 1 Mar 2027 is cancelled\. It stays 15%$/,
    ],
    [
      'commission-rate-changed',
      { moment: 'started', ...rates, toBps: 1400 },
      /^Your commission is now 14%\. It was 15%$/,
    ],
    [
      'commission-rate-changed',
      { moment: 'scheduled', ...rates, toBps: 1500 },
      /^From 1 Mar 2027, your commission changes in some categories$/,
    ],
    [
      'moved-products-commission-changed',
      { moment: 'scheduled', ...rates, products: 3, category: 'Pantry > Sweets' },
      /^From 1 Mar 2027, your commission for 3 products now in Pantry > Sweets changes from 15% to 16\.5%$/,
    ],
    [
      'moved-products-commission-changed',
      { moment: 'cancelled', ...rates, products: 1, category: 'Pantry > Sweets' },
      /^The commission change for 1 product on 1 Mar 2027 is cancelled\. It stays 15%$/,
    ],
    [
      'category-commission-changed',
      { moment: 'scheduled', ...rates, category: 'Pantry > Dates' },
      /^From 1 Mar 2027, your commission for Pantry > Dates changes from 15% to 16\.5%$/,
    ],
    [
      'category-commission-changed',
      { moment: 'cancelled', ...rates, category: 'Pantry > Dates' },
      /^The commission change for Pantry > Dates on 1 Mar 2027 is cancelled\. It stays 15%$/,
    ],
    [
      'category-commission-changed',
      { moment: 'started', ...rates, toBps: 1400, category: 'Pantry > Dates' },
      /^Your commission for Pantry > Dates is now 14%\. It was 15%$/,
    ],
    [
      'exclusive-commission-changed',
      { moment: 'scheduled', startsOn: day },
      /^From 1 Mar 2027, the commission for new exclusive customers changes\. .* keep their terms$/,
    ],
    [
      'exclusive-commission-changed',
      { moment: 'cancelled', startsOn: day },
      /exclusive customers on 1 Mar 2027 is cancelled$/,
    ],
    [
      'exclusive-commission-changed',
      { moment: 'started', startsOn: day },
      /terms for new exclusive customers are better now$/,
    ],
    [
      'dispute-deadline-changed',
      { change: 'earlier', startsOn: day },
      /^The time to contact us about a disputed payment is shorter for disputes opened from 1 Mar 2027\. Open disputes keep the date they have$/,
    ],
    [
      'dispute-deadline-changed',
      { change: 'later', startsOn: day },
      /disputed payment is longer .* Open disputes keep the date they have$/,
    ],
    [
      'payout-setting-changed',
      { setting: 'payout-hold-carrier', from: 7, to: 14, moment: 'scheduled', startsOn: day },
      /^From 1 Mar 2027, new hold after a courier delivery: 14 days instead of 7 days$/,
    ],
    [
      'payout-setting-changed',
      { setting: 'payout-days', from: 18, to: 2, moment: 'cancelled', startsOn: day },
      /^The change of your payout days on 1 Mar 2027 is cancelled\. It stays: Tue(sday)? and Fri(day)?$/,
    ],
    [
      'payout-setting-changed',
      { setting: 'payout-time', from: 600, to: 570, moment: 'started', startsOn: day },
      /^New payout time since 1 Mar 2027: 09:30 instead of 10:00$/,
    ],
    [
      'payout-setting-changed',
      { setting: 'payout-approval', from: 0, to: 1, moment: 'scheduled', startsOn: day },
      /new approval of payouts: we approve each payout instead of automatic$/,
    ],
    [
      'payout-setting-changed',
      { setting: 'payout-minimum', from: 5000, to: 9000, moment: 'scheduled', startsOn: day },
      /^From 1 Mar 2027, your smallest payout is higher$/,
    ],
  ] as const)('words %s, %o, and opens Earnings', async (kind, params, words) => {
    const item = notice(NEW, { kind: `seller.${kind}`, params });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.startsWith('notifications/seller/notices?')
          ? { ok: true as const, status: 200, body: { items: [item], next: null } }
          : answer(path, method),
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const text = await screen.findByText(
      (_, element) =>
        element?.tagName !== 'A' &&
        words.test((element?.textContent ?? '').replace(/[\u2066-\u2069\u200e]/g, '')),
    );
    expect(text.closest('a')?.getAttribute('href')).toBe('/earnings');
  });

  it.each([
    [
      'order-disputed',
      /^A buyer disputed the payment of an order with their bank\. The money is on hold\. Contact us about this order$/,
    ],
    [
      'order-dispute-reminder',
      /^Reminder: we need your answer about a disputed payment\. Contact us about this order$/,
    ],
  ] as const)('words %s and opens its order', async (kind, words) => {
    const item = notice(NEW, { kind: `seller.${kind}`, params: { sellerOrderId: ORDER } });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.startsWith('notifications/seller/notices?')
          ? { ok: true as const, status: 200, body: { items: [item], next: null } }
          : answer(path, method),
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const text = await screen.findByText(
      (_, element) => element?.tagName !== 'A' && words.test(element?.textContent ?? ''),
    );
    expect(text.closest('a')?.getAttribute('href')).toBe(`/orders/${ORDER}`);
  });

  it('shows the bell to a member who may see the earnings', () => {
    expect(showsNoticeBell(['commission-payouts.earnings.view'])).toBe(true);
  });
});

describe('SellerNotifications when it cannot ring', () => {
  const failing = (status: number) =>
    call.mockResolvedValue({ ok: false, failure: { status, code: 'x' } });

  it('says that the session is gone, with one short sound, and stops asking', async () => {
    failing(401);
    window.history.replaceState(null, '', '/orders?stage=new');
    mount();
    const strip = await screen.findByRole('alert');
    expect(strip.textContent).toContain('You are signed out. New orders will not ring');
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/session-ended?next=%2Forders%3Fstage%3Dnew',
    );
    await waitFor(() => expect(chime.play).toHaveBeenCalledWith('stopped', 1));
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    expect(unreadCalls()).toHaveLength(1);
    expect(chime.play).toHaveBeenCalledTimes(1);
    window.history.replaceState(null, '', '/');
  });

  it('comes back by itself after a sign-in from another tab', async () => {
    failing(401);
    mount();
    await screen.findByRole('alert');
    call.mockImplementation((method, path) => Promise.resolve(answer(path, method)));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    const before = unreadCalls().length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(unreadCalls()).toHaveLength(before + 1);
  });

  it('stays quiet about it in a second tab, and where the sound is off', async () => {
    window.localStorage.setItem('mp.seller.notices.ended', 'yes');
    failing(401);
    mount();
    await screen.findByRole('alert');
    expect(chime.play).not.toHaveBeenCalled();
    cleanup();
    window.localStorage.clear();
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    const before = unreadCalls().length;
    mount();
    await waitFor(() => expect(unreadCalls().length).toBeGreaterThan(before));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(chime.play).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns of a lost connection only after two minutes without an answer, until it is back', async () => {
    vi.useFakeTimers();
    const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
    mount();
    await pass(0);
    failing(0);
    await pass(30); // the first poll that fails
    await pass(119);
    expect(screen.queryByText(/No connection/)).toBeNull();
    await pass(2);
    expect(screen.getByRole('status').textContent).toContain('New orders may not ring');
    call.mockImplementation((method, path) => Promise.resolve(answer(path, method)));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await pass(0);
    expect(screen.queryByText(/No connection/)).toBeNull();
  });

  it('warns the same when the answer never comes at all', async () => {
    vi.useFakeTimers();
    call.mockReturnValue(new Promise(() => {}));
    mount();
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(screen.getByText(/No connection/)).toBeTruthy();
  });
});

describe('SellerNotifications sound', () => {
  it('does not ring for orders already waiting, rings once for a new one, and says so', async () => {
    counts = [
      { unread: 1, newest: notice(OLD) },
      { unread: 2, newest: notice(NEW) },
      { unread: 2, newest: notice(NEW) },
    ];
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    expect(chime.play).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(chime.play).toHaveBeenCalledTimes(1));
    expect(screen.getByText('2 unread notifications')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(chime.play).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('mp.seller.notices.heard')).toBe(NEW);
  });

  it('rings its own sound for the answer-soon reminder, and the order sound for a new order', async () => {
    const reminder = (id: string) =>
      notice(id, { kind: 'seller.order-answer-soon', params: { sellerOrderId: ORDER } });
    counts = [
      { unread: 1, newest: notice(OLD) },
      { unread: 2, newest: reminder(NEW) },
    ];
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(chime.play).toHaveBeenCalledTimes(1));
    expect(chime.play).toHaveBeenLastCalledWith('reminder', 1);
    // A new order rings with this device's tone, the rising notes until another is chosen.
    const NEWER = '0190a000-0000-7000-8000-000000000003';
    counts = [{ unread: 3, newest: notice(NEWER) }];
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(chime.play).toHaveBeenCalledTimes(2));
    expect(chime.play).toHaveBeenLastCalledWith('rising', 1);
  });

  it('does not ring a reminder already waiting when the panel opens, and says what it is', async () => {
    counts = [
      {
        unread: 1,
        newest: notice(NEW, { kind: 'seller.order-answer-soon', params: { sellerOrderId: ORDER } }),
      },
    ];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : {
              ok: true as const,
              status: 200,
              body: {
                items: [
                  notice(NEW, {
                    kind: 'seller.order-answer-soon',
                    params: { sellerOrderId: ORDER },
                  }),
                ],
                next: null,
              },
            },
      ),
    );
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    expect(chime.play).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const row = await screen.findByText(/Answer soon/);
    expect(screen.getByText(/still waiting for you to accept or reject it/)).toBeTruthy();
    fireEvent.click(row);
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/orders/${ORDER}`));
  });

  it('does not ring when an older unread notice becomes the newest after a read', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', NEW);
    counts = [{ unread: 1, newest: notice(OLD) }];
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    expect(chime.play).not.toHaveBeenCalled();
  });

  it('stays silent when muted on this device, and the switch is in the drawer', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    counts = [{ unread: 1, newest: notice(NEW) }];
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    expect(chime.play).not.toHaveBeenCalled();
    // The count call can resolve before the bell's label re-renders, so wait for the label too.
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Order sound', pressed: false }));
    expect(window.localStorage.getItem('mp.seller.notices.sound')).toBe('on');
  });

  it('rings for an order that another new notice hides behind', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    const NEWER = '0190a000-0000-7000-8000-000000000003';
    // The count names only the newest notice, a review; the list also holds the new order.
    counts = [{ unread: 2, newest: notice(NEWER, { kind: 'seller.review-posted' }) }];
    mount();
    await waitFor(() => expect(chime.play).toHaveBeenCalledWith('rising', 1));
    expect(window.localStorage.getItem('mp.seller.notices.heard')).toBe(NEWER);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(chime.play).toHaveBeenCalledTimes(1);
  });

  it("keeps this device's sound and volume, and tests them", async () => {
    window.localStorage.setItem('mp.seller.notices.volume', 'nonsense');
    counts = [{ unread: 1, newest: notice(OLD) }];
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sound settings' }));
    expect(screen.getByRole('radio', { name: 'Maximum' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Phone ring' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Loud' }));
    expect(chime.play).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Test sound' }));
    expect(chime.play).toHaveBeenLastCalledWith('phone', 0.5);
    expect(window.localStorage.getItem('mp.seller.notices.tone')).toBe('phone');
    expect(window.localStorage.getItem('mp.seller.notices.volume')).toBe('loud');

    counts = [{ unread: 2, newest: notice(NEW) }];
    chime.play.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(chime.play).toHaveBeenCalledWith('phone', 0.5));

    fireEvent.click(screen.getByRole('switch', { name: 'Order sound' }));
    expect(window.localStorage.getItem('mp.seller.notices.sound')).toBe('off');
    expect(screen.getByRole('button', { name: 'Order sound', pressed: false })).toBeTruthy();
  });

  it('asks another tab to ring when the browser blocks sound in this one', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    chime.play.mockResolvedValue(false);
    counts = [{ unread: 1, newest: notice(NEW) }];
    const posted: unknown[] = [];
    const channels: FakeChannel[] = [];
    class FakeChannel {
      onmessage?: (event: { data: unknown }) => void;
      constructor() {
        channels.push(this);
      }
      postMessage(data: unknown) {
        posted.push(data);
      }
      close() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    mount();
    await waitFor(() =>
      expect(posted).toContainEqual(expect.objectContaining({ sound: 'rising', gain: 1 })),
    );
    // And rings, once, when another tab asks.
    chime.play.mockClear();
    chime.play.mockResolvedValue(true);
    const request = { token: 't1', sound: 'reminder', gain: 0.5 };
    channels.at(-1)?.onmessage?.({ data: request });
    channels.at(-1)?.onmessage?.({ data: request });
    await waitFor(() => expect(chime.play).toHaveBeenCalledWith('reminder', 0.5));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(chime.play).toHaveBeenCalledTimes(1);
  });

  it('offers to turn on sound while the browser blocks it', async () => {
    chime.unlock.mockResolvedValue(false);
    mount();
    const enable = await screen.findByRole('button', { name: 'Turn on sound' });
    expect(screen.getByRole('status').textContent).toContain(
      'Order sound is blocked by the browser.',
    );
    chime.unlock.mockResolvedValue(true);
    fireEvent.click(enable);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on sound' })).toBeNull());
  });
});

describe('SellerNotifications drawer', () => {
  it('lists unread first, switches tabs, and opens a notice on its order after marking it read', async () => {
    counts = [{ unread: 1, newest: notice(NEW) }];
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const link = await screen.findByRole('link', { name: /New order with 2 items/ });
    expect(link.getAttribute('href')).toBe(`/orders/${ORDER}`);
    expect(call).toHaveBeenCalledWith('GET', 'notifications/seller/notices?show=unread');
    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('GET', 'notifications/seller/notices?show=read'),
    );
    fireEvent.click(await screen.findByRole('link', { name: /New order with 2 items/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/orders/${ORDER}`));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `notifications/seller/notices/${NEW}/read`,
      {},
      'csrf-1',
    );
  });

  it("shows the customer's short name, as text, when the list carries one", async () => {
    counts = [{ unread: 1, newest: notice(NEW) }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.includes('?show=')
          ? {
              ok: true as const,
              status: 200,
              body: {
                items: [{ ...notice(NEW), customerShortName: '<b>Maryam</b> R.' }],
                next: null,
              },
            }
          : answer(path, method),
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const link = await screen.findByRole('link', {
      name: /New order from <b>Maryam<\/b> R\. with 2\u00a0items is paid/,
    });
    expect(link.querySelector('b')).toBeNull();
  });

  it('marks all as read', async () => {
    counts = [{ unread: 1, newest: notice(NEW) }];
    mount();
    // A loaded CI runner can take longer than the 1 s default for each step, so wait for the
    // events themselves (up to SLOW) instead of a fixed short window.
    fireEvent.click(
      await screen.findByRole('button', { name: 'Notifications, 1 unread' }, { timeout: SLOW }),
    );
    const markAll = await screen.findByRole(
      'button',
      { name: 'Mark all as read' },
      { timeout: SLOW },
    );
    // The button stays disabled until the list has loaded; a click before that is ignored.
    await waitFor(() => expect(markAll.hasAttribute('disabled')).toBe(false), { timeout: SLOW });
    fireEvent.click(markAll);
    await waitFor(
      () =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'notifications/seller/notices/read-all',
          {},
          'csrf-1',
        ),
      { timeout: SLOW },
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications' })), {
      timeout: SLOW,
    });
  }, 30_000);

  it.each([
    [
      'low stock',
      { kind: 'seller.low-stock', params: { offerId: OFFER, variantId: VARIANT, onlyLeft: 2 } },
      /Low stock: 2\u00a0units left of an offer/,
      `/offers/${OFFER}/stock`,
    ],
    [
      'a rejected held price',
      {
        kind: 'seller.price-hold-decided',
        params: {
          offerId: OFFER,
          variantId: VARIANT,
          recordId: VARIANT,
          outcome: 'rejected',
          priceKind: 'special',
        },
      },
      /Your special price change was rejected/,
      `/offers/${OFFER}/prices`,
    ],
    [
      'an Offer that needs changes',
      {
        kind: 'seller.offer-changes-requested',
        params: { offerId: OFFER, productId: PRODUCT, reason: 'description-claim' },
      },
      /Your offer needs changes: the description makes a claim/,
      `/offers/${OFFER}`,
    ],
    [
      'an image taken down',
      {
        kind: 'seller.image-taken-down',
        params: { productId: PRODUCT, imageId: VARIANT, reason: 'rights' },
      },
      /A product image was taken down after a rights claim/,
      `/products/${PRODUCT}`,
    ],
    [
      'a brand proposal turned down',
      {
        kind: 'seller.brand-proposal-decided',
        params: { brandId: VARIANT, outcome: 'turned-down' },
      },
      /Your brand proposal was not accepted/,
      '/products',
    ],
    [
      'a brand proposal approved',
      {
        kind: 'seller.brand-proposal-decided',
        params: { brandId: VARIANT, outcome: 'approved' },
      },
      /Your brand proposal was approved and is in the brand list/,
      '/products',
    ],
    [
      'a brand proposal back under review',
      { kind: 'seller.brand-proposal-reopened', params: { brandId: VARIANT } },
      /Your brand proposal is back under review/,
      '/products',
    ],
    [
      'a tag suspended',
      {
        kind: 'seller.offer-tag-changed',
        params: { offerId: OFFER, tagId: VARIANT, change: 'suspended' },
      },
      /A certification tag was suspended and the offer is off sale/,
      `/offers/${OFFER}`,
    ],
    [
      'the store approved',
      { kind: 'seller.access-changed', params: { change: 'approved' } },
      /Your store is approved/,
      '/',
    ],
    [
      'a new review',
      {
        kind: 'seller.review-posted',
        params: { reviewId: VARIANT, productId: PRODUCT, rating: 1 },
      },
      /A customer review of one of your products is published: 1\s+star/,
      '/reviews',
    ],
    [
      'a hidden review',
      { kind: 'seller.review-hidden', params: { reviewId: VARIANT, productId: PRODUCT } },
      /A customer review of one of your products was hidden by the platform/,
      '/reviews',
    ],
    [
      'a restored review',
      { kind: 'seller.review-restored', params: { reviewId: VARIANT, productId: PRODUCT } },
      /A customer review of one of your products is visible again/,
      '/reviews',
    ],
    [
      'an order that did not arrive in good order',
      { kind: 'seller.delivery-problem', params: {} },
      /A customer said an order did not arrive in good order/,
      '/reviews',
    ],
    [
      "a product's yearly food facts check",
      { kind: 'seller.food-facts-confirmation-due', params: { productId: PRODUCT } },
      /Are the food facts of a product still correct\? Please check them/,
      `/products/${PRODUCT}`,
    ],
    [
      'a turned-down business activity change',
      {
        kind: 'seller.activity-request-decided',
        params: { requestId: VARIANT, outcome: 'turned-down' },
      },
      /Your business activity change was not approved/,
      '/settings/store-profile#business-activities',
    ],
  ])('opens %s on its page', async (_label, over, text, href) => {
    counts = [{ unread: 1, newest: null }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.includes('?show=')
          ? {
              ok: true as const,
              status: 200,
              body: { items: [notice(NEW, over as Partial<Notice>)], next: null },
            }
          : answer(path, method),
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const link = await screen.findByRole('link', { name: text });
    expect(link.getAttribute('href')).toBe(href);
  });

  it('shows a certificate notice, which has no seller page yet, as a row that only marks it read', async () => {
    counts = [{ unread: 1, newest: null }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.includes('?show=')
          ? {
              ok: true as const,
              status: 200,
              body: {
                items: [
                  notice(NEW, {
                    kind: 'seller.certificate-expiring',
                    params: { sellerCertificationId: VARIANT, days: 14 },
                  }),
                ],
                next: null,
              },
            }
          : answer(path, method),
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    expect(
      await screen.findByRole('button', { name: /Your certificate expires in 14\u00a0days/ }),
    ).toBeTruthy();
    const row = screen.getByRole('button', { name: /Your certificate expires in 14/ });
    fireEvent.click(row);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `notifications/seller/notices/${NEW}/read`,
        {},
        'csrf-1',
      ),
    );
    expect(push).not.toHaveBeenCalled();
  });
});

describe('SellerNotifications while orders wait for an answer', () => {
  const START = Date.parse('2026-10-18T10:00:00.000Z');
  const later = (seconds: number) => new Date(START + seconds * 1000).toISOString();
  /** Two orders, the first to be answered within 27 minutes, the reminder from 17 on. */
  const two = (over: Partial<WaitingOrdersAnswer> = {}): WaitingOrdersAnswer => ({
    acceptance: 'manual',
    waiting: 2,
    repeating: 2,
    nearestAcceptBy: later(27 * 60),
    remindFrom: later(17 * 60),
    newestPaidAt: later(-5),
    now: new Date().toISOString(),
    ...over,
  });
  const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
  const rings = () => chime.play.mock.calls;
  const strip = () => screen.queryByRole('region', { name: /waiting for your answer/ });
  const button = (name: string) => screen.getByRole('button', { name });

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    document.title = 'Products | Mondapac';
  });

  it('rings at once, softly first, every 10 s and after two minutes every 30 s', async () => {
    waiting = () => two();
    mount();
    await pass(0);
    expect(rings()).toEqual([['rising', 0.5]]);
    await pass(20);
    expect(rings().slice(1)).toEqual([
      ['rising', 0.7],
      ['rising', 1],
    ]);
    await pass(100); // to the second minute
    expect(rings()).toHaveLength(13);
    await pass(60);
    expect(rings()).toHaveLength(15);
    // The answers come every 30 s only; the rhythm between them is the panel's own.
    expect(call.mock.calls.filter(([, path]) => path.endsWith('/waiting'))).toHaveLength(7);
  });

  it('says it in the strip and the tab title, and takes both away with the last answer', async () => {
    waiting = () => two();
    mount();
    await pass(0);
    expect(strip()?.textContent).toContain(
      '2 orders are waiting for your answer. Answer the first within 27 min.',
    );
    // Only the number of orders is announced, not the countdown.
    expect(screen.getByRole('status').textContent).toBe('2 orders are waiting for your answer.');
    expect(document.title).toBe('(2) New orders · Products | Mondapac');
    document.title = 'Orders | Mondapac'; // another page
    await pass(0);
    expect(document.title).toBe('(2) New orders · Orders | Mondapac');

    waiting = () => two({ waiting: 0, repeating: 0, nearestAcceptBy: null, newestPaidAt: null });
    const before = rings().length;
    act(() => ordersAnswered());
    await pass(0);
    expect(strip()).toBeNull();
    expect(document.title).toBe('Orders | Mondapac');
    await pass(60);
    expect(rings()).toHaveLength(before);
  });

  it('stops within 30 s when the order is answered on another device', async () => {
    waiting = () => two();
    mount();
    await pass(5);
    waiting = () => two({ waiting: 0, repeating: 0, nearestAcceptBy: null, newestPaidAt: null });
    await pass(25);
    const before = rings().length;
    await pass(60);
    expect(rings()).toHaveLength(before);
    expect(strip()).toBeNull();
  });

  it('follows the settings of the shop and the platform within minutes', async () => {
    waiting = () => two();
    mount();
    await pass(0);
    const inForce = {
      tone: 'bell',
      volume: 'loud',
      repeat: true,
      firstSeconds: 20,
      laterSeconds: 25,
      silenceMinutes: 2,
      sellerMayTurnOff: false,
      counterScreen: true,
      phoneNotifications: false,
    };
    const shop = { tone: null, volume: null, repeat: null, phoneNotifications: true };
    shopAlerts = () => ({ version: 0, shop, platform: inForce, inForce });
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    await pass(330);
    chime.play.mockClear();
    await pass(50);
    expect(rings()).toEqual([
      ['bell', 0.5],
      ['bell', 0.5],
    ]);
    expect(button('Silence 2 min')).toBeTruthy();
    // Kept on for every shop: neither the quick button nor the switch turns it off.
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(button('Sound settings'));
    expect(screen.queryByRole('button', { name: 'Order sound' })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('switch', { name: 'Order sound' }).disabled).toBe(
      true,
    );
    expect(screen.getByRole('link', { name: 'Order alert settings' }).getAttribute('href')).toBe(
      '/settings/order-alerts',
    );
  });

  it('rings once per order and offers no silence where the shop wants no repeats', async () => {
    window.localStorage.setItem('mp.seller.notices.defaults', JSON.stringify({ repeat: false }));
    waiting = () => two();
    mount();
    await pass(300);
    expect(rings()).toEqual([['rising', 1]]);
    expect(strip()).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Silence/ })).toBeNull();
  });

  it('is silent for 5 minutes on this device, and a new order ends the silence', async () => {
    waiting = () => two();
    mount();
    await pass(0);
    fireEvent.click(button('Silence 5 min'));
    await pass(0);
    expect(strip()?.textContent).toMatch(/Silenced here until 10:05/);
    await pass(299);
    expect(rings()).toHaveLength(1);
    await pass(1);
    expect(rings()).toHaveLength(2);
    expect(button('Silence 5 min')).toBeTruthy();

    fireEvent.click(button('Silence 5 min'));
    await pass(0);
    waiting = () => two({ waiting: 3, repeating: 3, newestPaidAt: later(320) });
    await pass(45);
    expect(rings().slice(2, 4)).toEqual([
      ['rising', 0.5],
      ['rising', 0.7],
    ]);
  });

  it('can be turned back on before the silence ends', async () => {
    waiting = () => two();
    mount();
    await pass(0);
    fireEvent.click(button('Silence 5 min'));
    await pass(0);
    fireEvent.click(button('Turn the sound back on'));
    await pass(0);
    expect(rings()).toHaveLength(2);
  });

  it('changes to the reminder every 15 s close to the deadline', async () => {
    waiting = () => two({ remindFrom: later(60) });
    mount();
    await pass(59);
    expect(rings().every(([sound]) => sound === 'rising')).toBe(true);
    chime.play.mockClear();
    await pass(31);
    expect(rings()).toEqual([
      ['reminder', 1],
      ['reminder', 1],
      ['reminder', 1],
    ]);
  });

  it('rings once outside business hours, and again and again from opening', async () => {
    waiting = () => two({ repeating: 0, remindFrom: null });
    mount();
    await pass(90);
    expect(rings()).toEqual([['rising', 0.5]]);
    expect(strip()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Silence 5 min' })).toBeNull();
    waiting = () => two();
    await pass(60);
    expect(rings().length).toBeGreaterThan(3);
  });

  it('asks again as soon as a deadline passes', async () => {
    waiting = () => two({ waiting: 1, repeating: 1, nearestAcceptBy: later(4), remindFrom: null });
    mount();
    await pass(0);
    waiting = () => two({ waiting: 0, repeating: 0, nearestAcceptBy: null, newestPaidAt: null });
    await pass(6);
    expect(strip()).toBeNull();
    expect(rings()).toHaveLength(1);
  });

  it("follows the server's clock, not a wrong one on the device", async () => {
    const hour = 3600;
    waiting = () =>
      two({
        now: new Date(Date.now() + hour * 1000).toISOString(),
        nearestAcceptBy: later(hour + 27 * 60),
        remindFrom: later(hour + 17 * 60),
      });
    mount();
    await pass(0);
    expect(strip()?.textContent).toContain('within 27 min');
    expect(rings()).toEqual([['rising', 0.5]]);
  });

  it('speaks for the notices of the same orders: they do not ring as well', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    counts = [{ unread: 1, newest: notice(NEW) }];
    waiting = () => two({ repeating: 0, remindFrom: null });
    mount();
    await pass(70);
    expect(rings()).toEqual([['rising', 0.5]]);
  });

  it('rings three times for a new order the Market accepted by itself', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    counts = [{ unread: 1, newest: notice(NEW) }];
    mount();
    await pass(300);
    expect(rings()).toEqual([
      ['rising', 1],
      ['rising', 1],
      ['rising', 1],
    ]);
  });

  it('falls back to the notices while the waiting orders cannot be read', async () => {
    window.localStorage.setItem('mp.seller.notices.heard', OLD);
    counts = [{ unread: 1, newest: notice(NEW) }];
    waiting = () => 503;
    mount();
    await pass(0);
    expect(rings()).toEqual([['rising', 1]]);
    expect(strip()).toBeNull();
  });

  it('stops ringing once it is signed out, but for the one "stopped" sound', async () => {
    waiting = () => two();
    mount();
    await pass(1);
    chime.play.mockClear();
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'x' } });
    await pass(29);
    chime.play.mockClear();
    await pass(120);
    expect(rings()).toHaveLength(0);
    expect(strip()).toBeNull();
  });

  it('does not ring with the sound off, but still shows the strip; turned on, it rings', async () => {
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    waiting = () => two();
    mount();
    await pass(60);
    expect(rings()).toHaveLength(0);
    expect(strip()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Silence 5 min' })).toBeNull();
    window.localStorage.setItem('mp.seller.notices.sound', 'on');
    act(
      () =>
        void window.dispatchEvent(new StorageEvent('storage', { key: 'mp.seller.notices.sound' })),
    );
    await pass(0);
    expect(rings()).toHaveLength(1);
  });

  it('rings in one of two tabs only', async () => {
    waiting = () => two();
    mount();
    mount();
    await pass(20);
    expect(rings()).toHaveLength(3);
  });

  it('goes on in a hidden tab', async () => {
    waiting = () => two();
    mount();
    await pass(0);
    visibility = 'hidden';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await pass(60);
    expect(rings()).toHaveLength(7);
  });

  it('asks nothing for a member who may not see orders', async () => {
    seesOrders = false;
    waiting = () => two();
    mount();
    await pass(60);
    expect(call.mock.calls.some(([, path]) => path.endsWith('/waiting'))).toBe(false);
    expect(strip()).toBeNull();
  });
});

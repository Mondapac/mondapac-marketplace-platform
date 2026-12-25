// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import { toast } from '@mondapac/ui';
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
import { CounterScreen } from './counter-screen.tsx';
import type { CounterAnswer, CounterOrder } from './types.ts';

const call = vi.mocked(callApi);
const LIST = 'ordering/seller/orders/counter';
const NOW = '2026-12-23T10:00:00.000Z';
const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`;
const inMinutes = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
const order = (n: number, over: Partial<CounterOrder> = {}): CounterOrder => ({
  sellerOrderId: id(n),
  reference: `MP-${n}`,
  deliveryMethod: 'pickup',
  acceptBy: inMinutes(20 + n),
  lines: [{ productName: 'Lamb shoulder', variantLabel: '1 kg', quantity: 2 }],
  ...over,
});

let list: Partial<CounterAnswer> | { status: number; code: string } = {};
let answers: { status: number; code: string } | null = null;
let visibility: DocumentVisibilityState = 'visible';
const locks: { release: () => Promise<void>; drop: () => void }[] = [];
const request = vi.fn();

function reply(method: string, path: string) {
  const failed = (failure: { status: number; code: string }) => ({ ok: false as const, failure });
  const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
  if (path === LIST) {
    if ('status' in list) return failed(list);
    const orders = list.orders ?? [];
    // The device's clock is an hour behind the server's: the deadlines must not care.
    return ok({ acceptance: 'manual', waiting: orders.length, orders, now: NOW, ...list });
  }
  if (path === 'ordering/seller/orders/waiting') {
    const waiting = 'status' in list ? 0 : (list.orders?.length ?? 0);
    return ok({
      acceptance: 'manual',
      waiting,
      repeating: waiting,
      nearestAcceptBy: waiting === 0 ? null : inMinutes(21),
      remindFrom: null,
      newestPaidAt: waiting === 0 ? null : NOW,
      now: NOW,
    });
  }
  if (path.endsWith('/unread-count')) return ok({ unread: 0, newest: null });
  if (method === 'POST') return answers === null ? ok({}) : failed(answers);
  return ok(null);
}

function mount(props: Partial<Parameters<typeof CounterScreen>[0]> = {}) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <CounterScreen csrfToken="csrf-1" canAccept canReject teamHref={null} {...props} />
    </NextIntlClientProvider>,
  );
}
const button = (name: string) => screen.getByRole('button', { name });
const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
/** Opened, and past the moment in which a tap on a card that just moved does not count. */
async function start(props?: Parameters<typeof mount>[0]) {
  mount(props);
  fireEvent.click(button('Start'));
  await pass(0);
  await pass(1);
}
const answersSent = () => call.mock.calls.filter(([method]) => method === 'POST');

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: Date.parse(NOW) - 3_600_000 });
  window.localStorage.clear();
  list = {};
  answers = null;
  visibility = 'visible';
  locks.length = 0;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  request.mockImplementation(() => {
    const target = new EventTarget();
    const drop = () => void target.dispatchEvent(new Event('release'));
    const lock = Object.assign(target, { release: () => Promise.resolve(drop()), drop });
    locks.push(lock);
    return Promise.resolve(lock);
  });
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  call.mockImplementation((method, path) => Promise.resolve(reply(method, path)));
  chime.unlock.mockResolvedValue(true);
  chime.play.mockResolvedValue(true);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(async () => {
  // The stack outlives a test; a closed notification leaves after a short animation.
  toast.dismiss();
  await vi.runOnlyPendingTimersAsync();
  cleanup();
  vi.useRealTimers();
});

describe('the Counter screen before Start', () => {
  it('asks for a tap, which unlocks the sound, and reads nothing until then', async () => {
    mount({ teamHref: '/settings/team' });
    await pass(60);
    expect(call).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByText(/doesn't ring until you tap Start/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add a team member' }).getAttribute('href')).toBe(
      '/settings/team',
    );
    fireEvent.click(button('Start'));
    await pass(0);
    expect(chime.unlock).toHaveBeenCalled();
    expect(call.mock.calls.map(([, path]) => path)).toContain(LIST);
  });

  it('leaves for the orders', () => {
    mount();
    fireEvent.click(button('Exit'));
    expect(push).toHaveBeenCalledWith('/orders');
  });
});

describe('the Counter screen', () => {
  it('is calm with no order waiting, and says that it rings', async () => {
    await start();
    expect(screen.getByRole('main').dataset['state']).toBe('calm');
    expect(screen.getByText('No orders waiting')).toBeTruthy();
    expect(screen.getByText('Sound on')).toBeTruthy();
    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.getByText('Volume: Maximum')).toBeTruthy();
    fireEvent.click(button('Test sound'));
    await pass(0);
    expect(chime.play).toHaveBeenCalledWith('rising', 1);
  });

  it('shows a new order in its cards, rings, and counts down on the server clock', async () => {
    await start();
    expect(chime.play).not.toHaveBeenCalled();
    list = {
      orders: [
        order(1),
        order(2, { lines: [{ productName: null, variantLabel: null, quantity: 1 }] }),
      ],
    };
    await pass(30);
    await pass(1);
    expect(screen.getByRole('main').dataset['state']).toBe('waiting');
    expect(screen.getByRole('heading', { level: 1, name: '2 new orders' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('2 orders are waiting for your answer.');
    const card = within(screen.getByRole('listitem', { name: 'Order MP-1' }));
    expect(card.getByText('Pickup in person · 2 items')).toBeTruthy();
    expect(card.getByText('Lamb shoulder')).toBeTruthy();
    expect(card.getByText(/21 min|20 min/)).toBeTruthy();
    expect(screen.getByText('Product name not available')).toBeTruthy();
    // A new order begins softly.
    expect(chime.play).toHaveBeenCalledWith('rising', 0.5);
    fireEvent.click(button('Silence 5 min'));
    await pass(0);
    expect(screen.getByText(/Silenced here until/)).toBeTruthy();
    expect(button('Turn the sound back on')).toBeTruthy();
  });

  it('accepts on one tap through its own route; a second tap does not take the next order', async () => {
    list = { orders: [order(1), order(2)] };
    await start();
    fireEvent.click(screen.getAllByRole('button', { name: 'Accept' })[0]!);
    await pass(0);
    expect(answersSent()).toEqual([['POST', `${LIST}/${id(1)}/accept`, {}, 'csrf-1']]);
    // The answer on its way still lists the order: it stays away.
    expect(screen.queryByRole('listitem', { name: 'Order MP-1' })).toBeNull();
    expect(screen.getByText('Order MP-1 accepted.')).toBeTruthy();
    const heading = screen.getByRole('heading', { level: 1, name: '1 new order' });
    expect(document.activeElement).toBe(heading);
    fireEvent.click(button('Accept'));
    await pass(0);
    expect(answersSent()).toHaveLength(1);
    await pass(1);
    fireEvent.click(button('Accept'));
    await pass(0);
    expect(answersSent()).toHaveLength(2);
  });

  it('keeps the card and says so when the answer did not arrive', async () => {
    list = { orders: [order(1)] };
    await start();
    answers = { status: 503, code: 'unavailable' };
    fireEvent.click(button('Accept'));
    await pass(0);
    expect(screen.getByText('Order MP-1 was not accepted. Try again.')).toBeTruthy();
    expect(button('Accept')).toBeTruthy();
  });

  it('takes away an order that was answered elsewhere', async () => {
    list = { orders: [order(1)] };
    await start();
    answers = { status: 409, code: 'ordering.seller-order-cancelled' };
    fireEvent.click(button('Accept'));
    await pass(0);
    expect(screen.getByText('Order MP-1 no longer needs an answer.')).toBeTruthy();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('rejects with a reason through its own route', async () => {
    list = { orders: [order(1)] };
    await start();
    fireEvent.click(button('Reject…'));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getAllByRole('radio')[0]!);
    fireEvent.click(dialog.getByRole('button', { name: 'Reject and refund' }));
    await pass(0);
    expect(answersSent().map(([, path]) => path)).toEqual([`${LIST}/${id(1)}/reject`]);
    expect(screen.queryByRole('listitem', { name: 'Order MP-1' })).toBeNull();
  });

  it('offers only what the role may do', async () => {
    list = { orders: [order(1)] };
    await start({ canReject: false });
    expect(button('Accept')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reject…' })).toBeNull();
    expect(screen.getByText('To reject an order, ask the Seller Owner.')).toBeTruthy();
    cleanup();
    await start({ canAccept: false, canReject: false });
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.getByText('Your role cannot answer orders. Ask the Seller Owner.')).toBeTruthy();
  });

  it('drops an order at its deadline and tells of the ones past the first 50', async () => {
    list = { orders: [order(1, { acceptBy: inMinutes(0.25) }), order(2)], waiting: 53 };
    await start();
    expect(screen.getAllByRole('listitem', { name: /^Order MP/ })).toHaveLength(2);
    expect(screen.getByText(/^51 more orders are waiting/)).toBeTruthy();
    await pass(20);
    expect(screen.queryByRole('listitem', { name: 'Order MP-1' })).toBeNull();
    expect(screen.getByRole('listitem', { name: 'Order MP-2' })).toBeTruthy();
  });

  it('says that orders are accepted by themselves where the platform does that', async () => {
    list = { acceptance: 'automatic' };
    await start();
    expect(screen.getByText(/Orders are accepted automatically/)).toBeTruthy();
  });

  it('warns when the sound of this device is off, and turns it on', async () => {
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    await start();
    expect(screen.getByText(/Order sound is off on this device/)).toBeTruthy();
    expect(screen.getByText('Sound off')).toBeTruthy();
    fireEvent.click(button('Turn on sound'));
    await pass(0);
    expect(screen.queryByText(/Order sound is off/)).toBeNull();
  });
});

describe('the Counter screen when it cannot ring', () => {
  const broken = () => screen.getByRole('alert').textContent;

  it('turns red after two minutes without an answer, and recovers', async () => {
    list = { orders: [order(1)] };
    await start();
    list = { status: 0, code: 'network' };
    await pass(30);
    expect(screen.getByText('Connecting…')).toBeTruthy();
    expect(screen.getByRole('listitem', { name: 'Order MP-1' })).toBeTruthy();
    await pass(125);
    expect(screen.getByRole('main').dataset['state']).toBe('broken');
    expect(broken()).toContain("This screen isn't ringing");
    expect(broken()).toContain('No connection');
    expect(screen.queryByRole('listitem')).toBeNull();
    list = {};
    fireEvent.click(button('Try again'));
    await pass(0);
    expect(screen.getByRole('main').dataset['state']).toBe('calm');
  });

  it('turns red also with the sound off, and leads back here after signing in', async () => {
    window.localStorage.setItem('mp.seller.notices.sound', 'off');
    list = { status: 401, code: 'session.required' };
    await start();
    expect(broken()).toContain('You have been signed out');
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/session-ended?next=%2Fcounter',
    );
  });

  it.each([
    [403, 'access.denied', 'Your role no longer includes orders'],
    [409, 'ordering.counter-screen-off', 'turned the counter screen off'],
  ])('says why at %s %s', async (status, code, text) => {
    list = { status, code };
    await start();
    expect(broken()).toContain(text);
  });
});

describe('keeping the screen on', () => {
  it('holds the lock while running, takes it again when the page is back, and lets it go', async () => {
    await start();
    expect(request).toHaveBeenCalledExactlyOnceWith('screen');
    visibility = 'hidden';
    act(() => locks[0]!.drop());
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(request).toHaveBeenCalledTimes(1);
    visibility = 'visible';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await pass(0);
    expect(request).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/may turn its screen off/)).toBeNull();
    const released = vi.fn();
    (locks[1] as unknown as EventTarget).addEventListener('release', released);
    cleanup();
    expect(released).toHaveBeenCalled();
  });

  it('says so when the device refuses, and asks again within a minute', async () => {
    request.mockRejectedValueOnce(new DOMException('low battery', 'NotAllowedError'));
    await start();
    expect(screen.getByText(/may turn its screen off/)).toBeTruthy();
    await pass(61);
    expect(screen.queryByText(/may turn its screen off/)).toBeNull();
  });

  it('says so when the browser cannot', async () => {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined });
    await start();
    expect(screen.getByText(/This browser can't keep the screen on/)).toBeTruthy();
  });
});

describe('the store status on the Counter screen', () => {
  it('stands beside the other buttons, and not on the red screen', async () => {
    await start({ status: <p>Paused</p> });
    expect(screen.getByText('Paused')).toBeTruthy();
    list = { status: 401, code: 'identity.session-required' };
    await pass(60);
    expect(document.querySelector('[data-state="broken"]')).not.toBeNull();
    expect(screen.queryByText('Paused')).toBeNull();
  });
});

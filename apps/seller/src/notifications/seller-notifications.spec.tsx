// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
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
import type { Notice } from './types.ts';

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

function answer(path: string, method: string) {
  if (path.endsWith('/unread-count')) {
    const next = counts.length > 1 ? counts.shift()! : counts[0]!;
    return { ok: true as const, status: 200, body: next };
  }
  if (method === 'POST') return { ok: true as const, status: 200, body: { marked: 1 } };
  return { ok: true as const, status: 200, body: { items: [notice(NEW)], next: null } };
}

const unreadCalls = () => call.mock.calls.filter(([, path]) => path.endsWith('/unread-count'));
const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <SellerNotifications csrfToken="csrf-1" />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  window.localStorage.clear();
  counts = [{ unread: 0, newest: null }];
  visibility = 'visible';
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
    fireEvent.click(await screen.findByRole('button', { name: /Order sound off/ }));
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
    expect(screen.getByRole('button', { name: /Order sound off/ })).toBeTruthy();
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

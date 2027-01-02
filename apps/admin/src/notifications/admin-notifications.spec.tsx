// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import en from '../../messages/en.json';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const chime = { ready: vi.fn(() => true), unlock: vi.fn(), play: vi.fn() };
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  createChime: () => chime,
}));

import { callApi } from '../api/client.ts';
import { AdminNotifications } from './admin-notifications.tsx';
import { showsNoticeBell, type AdminNotice, type AdminNoticeParams } from './types.ts';

const call = vi.mocked(callApi);
const OLD = '0190a000-0000-7000-8000-000000000001';
const NEW = '0190a000-0000-7000-8000-000000000002';
const SELLER = '0190a000-0000-7000-8000-0000000000b1';
const notice = (id: string, over: Partial<AdminNotice> = {}): AdminNotice => ({
  id,
  kind: 'admin.seller-file-submitted',
  params: { sellerId: SELLER, fileKind: 'onboarding' },
  createdAt: '2026-10-18T10:00:00.000Z',
  read: false,
  ...over,
});
const LISTED: readonly AdminNotice[] = [
  notice('0190a000-0000-7000-8000-000000000014', {
    kind: 'admin.seller-certificate-submitted',
    params: { sellerId: SELLER, sellerCertificationId: OLD, submission: 'renewal' },
  }),
  notice('0190a000-0000-7000-8000-000000000013', {
    kind: 'admin.product-revision-submitted',
    params: { productId: OLD, revisionId: NEW },
  }),
  notice('0190a000-0000-7000-8000-000000000012', {
    params: { sellerId: SELLER, fileKind: 'identity-change' },
    read: true,
  }),
  notice('0190a000-0000-7000-8000-000000000011', {
    kind: 'admin.price-hold-opened',
    params: { recordId: OLD, offerId: NEW, direction: 'down' },
  }),
  notice('0190a000-0000-7000-8000-000000000010', {
    kind: 'admin.delivery-fallback-over-cap',
    params: { sellerId: SELLER, sellerOrderId: OLD },
  }),
  notice('0190a000-0000-7000-8000-00000000000f', {
    kind: 'admin.platform-import-finished',
    params: { importId: OLD, outcome: 'stopped' },
  }),
  notice('0190a000-0000-7000-8000-00000000000e', {
    kind: 'admin.review-held',
    params: { reviewId: OLD },
  }),
  notice('0190a000-0000-7000-8000-00000000000d', {
    kind: 'admin.review-reported',
    params: { reviewId: NEW },
  }),
  notice('0190a000-0000-7000-8000-00000000000c', {
    kind: 'admin.seller-review-alert',
    params: { sellerId: SELLER, alert: 'arrival-problems' },
  }),
];

let counts: { unread: number; newest: AdminNotice | null }[] = [];
let visibility: DocumentVisibilityState = 'visible';

function answer(path: string, method: string) {
  if (path.endsWith('/unread-count')) {
    const next = counts.length > 1 ? counts.shift()! : counts[0]!;
    return { ok: true as const, status: 200, body: next };
  }
  if (method === 'POST') return { ok: true as const, status: 200, body: { marked: 1 } };
  return { ok: true as const, status: 200, body: { items: LISTED, next: null } };
}

const unreadCalls = () => call.mock.calls.filter(([, path]) => path.endsWith('/unread-count'));
const mount = (props: Partial<Parameters<typeof AdminNotifications>[0]> = {}, locale = 'en-AU') =>
  render(
    <NextIntlClientProvider locale={locale} messages={en} timeZone="UTC">
      <AdminNotifications csrfToken="csrf-1" {...props} />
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
});

describe('AdminNotifications polling', () => {
  it('asks for the count at once and every 60 s, and caps the badge at 99+', async () => {
    counts = [{ unread: 140, newest: notice(OLD) }];
    mount();
    const bell = await screen.findByRole('button', { name: 'Notifications, 140 unread' });
    expect(bell.textContent).toBe('99+');
    expect(call).toHaveBeenCalledWith('GET', 'notifications/admin/notices/unread-count');
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(unreadCalls()).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(unreadCalls()).toHaveLength(2);
  });

  const hide = (hidden: boolean) => {
    visibility = hidden ? 'hidden' : 'visible';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
  };

  it('goes on in a hidden tab while a sound is on, marked as a background poll', async () => {
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    hide(true);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(unreadCalls()).toHaveLength(2);
    // The sixth argument is `background`: the poll does not extend the admin's idle session.
    expect(unreadCalls()[1]).toEqual([
      'GET',
      'notifications/admin/notices/unread-count',
      undefined,
      undefined,
      undefined,
      true,
    ]);
    hide(false);
    await waitFor(() => expect(unreadCalls()).toHaveLength(3));
    expect(unreadCalls()[2]).toHaveLength(2);
  });

  it('pauses in a hidden tab while every sound is off, and asks again as soon as it is back', async () => {
    window.localStorage.setItem('mp.admin.notices.urgent', 'off');
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    hide(true);
    await act(() => vi.advanceTimersByTimeAsync(240_000));
    expect(unreadCalls()).toHaveLength(1);
    hide(false);
    await waitFor(() => expect(unreadCalls()).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(unreadCalls()).toHaveLength(3);
  });

  it('stops asking once the admin may no longer see notices, and says so', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 403, code: 'access.denied' } });
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(unreadCalls()).toHaveLength(1);
    expect(await screen.findByText('You no longer have access to notifications.')).toBeTruthy();
    // Given back: one press goes on.
    call.mockImplementation((method, path) => Promise.resolve(answer(path, method)));
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() =>
      expect(screen.queryByText('You no longer have access to notifications.')).toBeNull(),
    );
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(unreadCalls()).toHaveLength(3);
  });
});

describe('AdminNotifications sound', () => {
  const CAP = { kind: 'admin.assistant-spend-cap-reached', params: { cap: 'daily' } } as const;
  const NEWER = '0190a000-0000-7000-8000-000000000003';
  const lists = (items: readonly AdminNotice[]) =>
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );

  it('keeps the review queues silent by default: the badge and the live region change', async () => {
    counts = [
      { unread: 1, newest: notice(OLD) },
      { unread: 2, newest: notice(NEW) },
    ];
    lists([notice(NEW), notice(OLD)]);
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(screen.getByText('2 unread notifications')).toBeTruthy());
    expect(chime.play).not.toHaveBeenCalled();
  });

  it('switched on in the drawer, rings once and softer for a new burst of a review queue', async () => {
    counts = [
      { unread: 1, newest: notice(OLD) },
      { unread: 3, newest: notice(NEW, { kind: 'admin.price-hold-opened' }) },
    ];
    lists([notice(NEW, { kind: 'admin.price-hold-opened' }), notice(OLD)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sound settings' }));
    expect(screen.getByRole('switch', { name: 'Urgent alerts' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Other notifications' }));
    expect(window.localStorage.getItem('mp.admin.notices.sound')).toBe('on');
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(chime.play).toHaveBeenCalledTimes(1));
    expect(chime.play).toHaveBeenCalledWith('rising', 0.5);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(chime.play).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('mp.admin.notices.heard')).toBe(NEW);
  });

  describe('an urgent alert', () => {
    const minutes = (n: number) => act(() => vi.advanceTimersByTimeAsync(n * 60_000));
    beforeEach(() => {
      vi.useFakeTimers();
      window.localStorage.setItem('mp.admin.notices.heard', OLD);
      counts = [{ unread: 1, newest: notice(NEW, CAP) }];
      lists([notice(NEW, CAP)]);
    });

    it('rings three times, a minute apart, and then no more', async () => {
      mount();
      await minutes(0);
      expect(chime.play).toHaveBeenCalledTimes(1);
      expect(chime.play).toHaveBeenLastCalledWith('rising', 1);
      await minutes(1);
      expect(chime.play).toHaveBeenCalledTimes(2);
      await minutes(1);
      expect(chime.play).toHaveBeenCalledTimes(3);
      await minutes(5);
      expect(chime.play).toHaveBeenCalledTimes(3);
    });

    it('goes on ringing on the next page, since each page mounts the bell anew', async () => {
      mount();
      await minutes(0);
      cleanup();
      mount();
      await minutes(0);
      expect(chime.play).toHaveBeenCalledTimes(1);
      await minutes(1);
      expect(chime.play).toHaveBeenCalledTimes(2);
    });

    it('stops once the drawer is opened', async () => {
      mount();
      await minutes(0);
      fireEvent.click(screen.getByRole('button', { name: 'Notifications, 1 unread' }));
      await minutes(5);
      expect(chime.play).toHaveBeenCalledTimes(1);
    });

    it('stops once it is read somewhere else, though newer notices wait', async () => {
      mount();
      await minutes(0);
      counts = [{ unread: 1, newest: notice(NEWER) }];
      lists([notice(NEWER)]);
      await minutes(5);
      expect(chime.play).toHaveBeenCalledTimes(1);
      expect(window.localStorage.getItem('mp.admin.notices.repeat')).toBeNull();
    });

    it('is one, and rings as often, as the Admin alerts settings say', async () => {
      mount({ alerts: { urgent: ['review-held'], rings: 2 } });
      await minutes(3);
      // The spend cap is no longer urgent, so it is one of the others: off.
      expect(chime.play).not.toHaveBeenCalled();
      counts = [{ unread: 2, newest: notice(NEWER, { kind: 'admin.review-held', params: {} }) }];
      lists([notice(NEWER, { kind: 'admin.review-held', params: {} }), notice(NEW, CAP)]);
      await minutes(5);
      expect(chime.play).toHaveBeenCalledTimes(2);
    });

    it('rings even when a newer notice of a silent queue hides it from the count', async () => {
      counts = [{ unread: 2, newest: notice(NEWER) }];
      lists([notice(NEWER), notice(NEW, CAP)]);
      mount();
      await minutes(0);
      expect(chime.play).toHaveBeenCalledTimes(1);
      await minutes(1);
      expect(chime.play).toHaveBeenCalledTimes(2);
    });

    it('is silent when switched off on this device', async () => {
      window.localStorage.setItem('mp.admin.notices.urgent', 'off');
      mount();
      await minutes(5);
      expect(chime.play).not.toHaveBeenCalled();
    });
  });

  it('says that the idle session ended, since no alert can ring then', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    mount();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'You are signed out. Alerts will not ring until you sign in.',
    );
    await waitFor(() => expect(chime.play).toHaveBeenCalledWith('stopped', 1));
  });

  it('offers to turn on sound while the browser blocks it', async () => {
    chime.unlock.mockResolvedValue(false);
    mount();
    const enable = await screen.findByRole('button', { name: 'Turn on sound' });
    chime.unlock.mockResolvedValue(true);
    fireEvent.click(enable);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on sound' })).toBeNull());
  });
});

describe('AdminNotifications drawer', () => {
  it('shows all eight kinds, linking only those with an admin page', async () => {
    counts = [{ unread: 3, newest: notice(NEW) }];
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 3 unread' }));
    expect(call).toHaveBeenCalledWith('GET', 'notifications/admin/notices?show=unread');
    const certificate = await screen.findByRole('button', {
      name: /A seller submitted a certificate renewal for review/,
    });
    expect(certificate.closest('a')).toBeNull();
    expect(screen.getByRole('button', { name: /A product version is waiting for review/ }));
    const seller = screen.getByRole('link', { name: /A seller changed their business details/ });
    expect(seller.getAttribute('href')).toBe(`/sellers/${SELLER}`);
    const price = screen.getByRole('link', { name: /A price drop is held for approval/ });
    expect(price.getAttribute('href')).toBe('/price-holds');
    const delivery = screen.getByRole('link', { name: /A delivery cost more than its quote/ });
    expect(delivery.getAttribute('href')).toBe('/settings/delivery');
    const imported = screen.getByRole('link', { name: /A product import stopped part way/ });
    expect(imported.getAttribute('href')).toBe(`/catalog/products/import?id=${OLD}`);
    const held = screen.getByRole('link', { name: /A review is held for moderation/ });
    expect(held.getAttribute('href')).toBe('/reviews');
    const reported = screen.getByRole('link', { name: /A seller reported a review/ });
    expect(reported.getAttribute('href')).toBe('/reviews');
    const alert = screen.getByRole('link', { name: /did not arrive in good order/ });
    expect(alert.getAttribute('href')).toBe('/reviews');
  });

  it('marks a notice without a page read in place, and opens a linked one after marking it', async () => {
    counts = [{ unread: 3, newest: notice(NEW) }];
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 3 unread' }));
    const product = await screen.findByRole('button', { name: /A product version/ });
    expect(product.textContent).toContain('Unread');
    fireEvent.click(product);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'notifications/admin/notices/0190a000-0000-7000-8000-000000000013/read',
        {},
        'csrf-1',
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /A product version/ }).textContent).not.toContain(
        'Unread',
      ),
    );
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: /A price drop/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/price-holds'));
  });

  it('shows an error with Retry, and marks all as read', async () => {
    counts = [{ unread: 1, newest: notice(NEW) }];
    call.mockImplementationOnce((method, path) => Promise.resolve(answer(path, method)));
    call.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, failure: { status: 503, code: 'access.unavailable' } }),
    );
    mount();
    await waitFor(() => expect(unreadCalls()).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: /A product version/ });
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'notifications/admin/notices/read-all',
        {},
        'csrf-1',
      ),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications' })));
  });
});

describe('admin notice bell', () => {
  it('is shown to an admin holding any one of the four review permissions', () => {
    expect(showsNoticeBell(['pricing.price-hold.decide'])).toBe(true);
    expect(showsNoticeBell(['certification.seller-certificate.review'])).toBe(true);
    expect(showsNoticeBell(['catalog.product.approve', 'identity.role.manage'])).toBe(true);
    expect(showsNoticeBell(['sellers.seller-file.review'])).toBe(true);
    expect(showsNoticeBell(['shipping.delivery-settings.view'])).toBe(true);
    expect(showsNoticeBell(['catalog.platform-import.run'])).toBe(true);
    expect(showsNoticeBell(['reviews.moderation.queue'])).toBe(true);
    expect(showsNoticeBell(['identity.role.manage'])).toBe(false);
    expect(showsNoticeBell([])).toBe(false);
  });
});

describe('AdminNotifications overdue system request notice', () => {
  const overdue = (id: string, area: string, requestId: string) =>
    notice(id, {
      kind: `admin.system-request-overdue-${area}`,
      params: { requestId, number: 12, ageDays: 9 },
    });

  async function openWith(items: readonly AdminNotice[]) {
    counts = [{ unread: items.length, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(
      await screen.findByRole('button', { name: `Notifications, ${items.length} unread` }),
    );
  }

  it('words the age and links every area kind to the request', async () => {
    const areas = [
      'people',
      'money',
      'delivery',
      'catalogue',
      'certification',
      'marketplace',
      'content',
      'review-policy',
    ];
    const items = areas.map((area, index) =>
      overdue(`0190a000-0000-7000-8000-0000000000${(0x30 + index).toString(16)}`, area, OLD),
    );
    await openWith(items);
    const links = await screen.findAllByRole('link', {
      name: /SR-12 has waited 9 days for review/,
    });
    expect(links).toHaveLength(areas.length);
    for (const link of links) expect(link.getAttribute('href')).toBe(`/system-requests/${OLD}`);
  });

  it('builds no link when the request id is not a UUID, and says "1 day" for one day', async () => {
    await openWith([
      notice('0190a000-0000-7000-8000-000000000040', {
        kind: 'admin.system-request-overdue-money',
        params: { requestId: '../x?y=1', number: 3, ageDays: 1 },
      }),
    ]);
    const row = await screen.findByRole('button', { name: /SR-3 has waited 1 day for review/ });
    expect(row.closest('a')).toBeNull();
  });

  it('shows the bell to a reviewer of a system request area', () => {
    expect(showsNoticeBell(['system-requests.catalogue.review'])).toBe(true);
    expect(showsNoticeBell(['system-requests.request.view'])).toBe(false);
  });
});

describe('AdminNotifications refund cap notice', () => {
  const reached = (id: string, limit: 'count' | 'amount' | 'unset', sellerId: string = SELLER) =>
    notice(id, { kind: 'admin.seller-refund-limit-reached', params: { sellerId, limit } });

  async function openWith(items: readonly AdminNotice[]) {
    counts = [{ unread: items.length, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(
      await screen.findByRole('button', { name: `Notifications, ${items.length} unread` }),
    );
  }

  it('says that a payout hold remains after a seller is back, and links to the seller', async () => {
    await openWith([
      notice('0190a000-0000-7000-8000-000000000024', {
        kind: 'admin.seller-reinstated-hold-remains',
        params: { sellerId: SELLER },
      }),
    ]);
    const link = await screen.findByRole('link', { name: /payout hold remains/ });
    expect(link.getAttribute('href')).toBe(`/sellers/${SELLER}`);
  });

  it('words each limit and links to the seller', async () => {
    await openWith([
      reached('0190a000-0000-7000-8000-000000000021', 'count'),
      reached('0190a000-0000-7000-8000-000000000022', 'amount'),
      reached('0190a000-0000-7000-8000-000000000023', 'unset'),
    ]);
    for (const name of [
      /A seller reached the refund count limit/,
      /A seller reached the refund amount limit/,
      /A seller tried to refund with no refund limit set/,
    ]) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe(`/sellers/${SELLER}`);
    }
  });

  it('builds no link when the seller id is not a UUID', async () => {
    await openWith([reached('0190a000-0000-7000-8000-000000000024', 'count', '../admin?x=1')]);
    const row = await screen.findByRole('button', {
      name: /A seller reached the refund count limit/,
    });
    expect(row.closest('a')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('AdminNotifications assistant spend cap notice', () => {
  it('words each cap and links to the assistant settings', async () => {
    const items = [
      notice(NEW, { kind: 'admin.assistant-spend-cap-reached', params: { cap: 'daily' } }),
      notice(OLD, { kind: 'admin.assistant-spend-cap-reached', params: { cap: 'monthly' } }),
    ];
    counts = [{ unread: 2, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const daily = await screen.findByRole('link', {
      name: /shopping assistant reached its daily spend cap and is switched off until tomorrow/,
    });
    expect(daily.getAttribute('href')).toBe('/settings/assistant');
    expect(
      screen.getByRole('link', { name: /monthly spend cap and is switched off until next month/ }),
    ).toBeTruthy();
  });

  it('shows the bell to an admin who may view the assistant settings', () => {
    expect(showsNoticeBell(['assistant.settings.view'])).toBe(true);
  });
});

describe('AdminNotifications email text notice', () => {
  it('links to the email', async () => {
    const item = notice(NEW, {
      kind: 'admin.mail-text-changed',
      params: { textId: '0190a000-0000-7000-8000-000000000031' },
    });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items: [item], next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const links = await screen.findAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toContain(
      '/settings/emails/open/0190a000-0000-7000-8000-000000000031',
    );
  });
});

describe('AdminNotifications connection notice', () => {
  it.each([
    ['google-sign-in', 'Google sign-in'],
    ['facebook-sign-in', 'Facebook sign-in'],
    ['abn-lookup', 'ABN Lookup'],
  ] as const)('names the service and the change, and opens it: %s', async (service, name) => {
    const item = notice(NEW, {
      kind: 'admin.connection-changed',
      params: { service, action: 'replaced' },
    });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items: [item], next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const row = (await screen.findByText(name)).closest('li')!;
    expect(row.textContent).toContain(`A key of ${name} was replaced`);
    expect(row.querySelector('a')?.getAttribute('href')).toBe(`/settings/connections/${service}`);
  });

  it('shows the bell to an admin who may see the connections', () => {
    expect(showsNoticeBell(['settings.connections.view'])).toBe(true);
  });
});

describe('AdminNotifications commission notice', () => {
  it.each([
    [
      'scheduled',
      'general-rate',
      /A change in Commission and payouts is scheduled: the general rate\./,
    ],
    [
      'cancelled',
      'exclusive-customer',
      /cancelled before it started: sellers’ exclusive customers/,
    ],
    [
      'started',
      'general-rate',
      /A new value is in force in Commission and payouts: the general rate/,
    ],
    [
      'started',
      'payout-hold-carrier',
      /in force in Commission and payouts: the hold after courier/,
    ],
    ['scheduled', 'dispute-lead-days', /is scheduled: the seller’s dispute deadline\./],
  ] as const)('says that a change is %s and links to the page', async (decision, setting, name) => {
    const item = notice(NEW, { kind: 'admin.commission-change', params: { decision, setting } });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items: [item], next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const link = await screen.findByRole('link', { name });
    expect(link.getAttribute('href')).toBe('/settings/commission-payouts');
  });

  it.each([
    [
      'setting',
      'scheduled',
      /^A change of one seller’s payout terms is scheduled: the payout days\./,
    ],
    [
      'setting',
      'cancelled',
      /^A change of one seller’s payout terms was cancelled .*: the payout days\./,
    ],
    ['rate', 'scheduled', /^A change of one seller’s commission rate is scheduled\./],
    [
      'rate',
      'cancelled',
      /^A change of one seller’s commission rate was cancelled before it started\./,
    ],
  ] as const)(
    'says that a change of the %s of one seller is %s and links to the seller',
    async (what, decision, name) => {
      const sellerId = '0190a000-0000-7000-8000-000000000001';
      const params =
        what === 'rate' ? { decision, sellerId } : { decision, setting: 'payout-days', sellerId };
      const item = notice(NEW, { kind: `admin.seller-${what}-change`, params });
      counts = [{ unread: 1, newest: item }];
      call.mockImplementation((method, path) =>
        Promise.resolve(
          path.endsWith('/unread-count') || method === 'POST'
            ? answer(path, method)
            : { ok: true as const, status: 200, body: { items: [item], next: null } },
        ),
      );
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe(`/sellers/${sellerId}`);
    },
  );

  it('shows the bell to an admin who may change the commission', () => {
    expect(showsNoticeBell(['commission-payouts.market-commission.manage'])).toBe(true);
  });
});

describe('AdminNotifications email delivery notice', () => {
  it.each([
    ['staff-address', 'email to a colleague', '/settings/admins'],
    ['account-list', "Amazon's own block list", '/settings/email-sending'],
    ['events-stopped', 'Bounces and complaints', '/settings/email-sending'],
  ] as const)(
    'says what is wrong (%s), and links to where it is put right',
    async (problem, words, href) => {
      const item = notice(NEW, { kind: 'admin.mail-delivery-problem', params: { problem } });
      counts = [{ unread: 1, newest: item }];
      call.mockImplementation((method, path) =>
        Promise.resolve(
          path.endsWith('/unread-count') || method === 'POST'
            ? answer(path, method)
            : { ok: true as const, status: 200, body: { items: [item], next: null } },
        ),
      );
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
      const row = (await screen.findByText(words)).closest('li')!;
      expect(row.querySelector('a')?.getAttribute('href')).toBe(href);
    },
  );
});

describe('AdminNotifications in-house rollback notice', () => {
  it('words the task, stage and reason and links to the AI models settings', async () => {
    const items = [
      notice(NEW, {
        kind: 'admin.ai-in-house-rolled-back',
        params: { task: 'chat', stage: 'default', reason: 'errors' },
      }),
      notice(OLD, {
        kind: 'admin.ai-in-house-rolled-back',
        params: { task: 'vision', stage: 'percent', reason: 'guard' },
      }),
    ];
    counts = [{ unread: 2, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const chat = await screen.findByRole('link', {
      name: /Chat: the in-house model was rolled back from Default because its error rate passed the limit/,
    });
    expect(chat.getAttribute('href')).toBe('/settings/ai-models');
    expect(
      screen.getByRole('link', {
        name: /Vision: .* from Percent because too many of its answers were rejected/,
      }),
    ).toBeTruthy();
  });

  it('shows the bell to an admin who manages AI models', () => {
    expect(showsNoticeBell(['settings.ai-models.manage'])).toBe(true);
  });
});

describe('AdminNotifications phone notification delivery notice', () => {
  it('names the service and the reason, and links to its row', async () => {
    const kind = 'admin.push-delivery-failing';
    const items = [
      notice(NEW, { kind, params: { service: 'apple', reason: 'refused' } }),
      notice(OLD, { kind, params: { service: 'google', reason: 'no-answer' } }),
    ];
    counts = [{ unread: 2, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const refused = await screen.findByRole('link', { name: /Apple refuses Mondapac's key/ });
    expect(refused.getAttribute('href')).toBe('/settings/order-alerts#setting-push-delivery-apple');
    expect(screen.getByRole('link', { name: /Google doesn't answer/ })).toBeTruthy();
  });

  it('shows the bell to an admin who sees the Order alerts settings', () => {
    expect(showsNoticeBell(['settings.order-alerts.view'])).toBe(true);
  });
});

describe('AdminNotifications Offer queue backlog notice', () => {
  it('words each reason and links to the Offers tab of the review queue', async () => {
    const items = [
      notice(NEW, {
        kind: 'admin.offer-queue-backlog',
        params: { reason: 'age', count: 3, hours: 26 },
      }),
      notice(OLD, {
        kind: 'admin.offer-queue-backlog',
        params: { reason: 'size', count: 61, hours: 2 },
      }),
    ];
    counts = [{ unread: 2, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const age = await screen.findByRole('link', {
      name: /Offer review queue is behind: the oldest Offer has waited 26 business hours/,
    });
    expect(age.getAttribute('href')).toBe('/review?type=offer');
    expect(
      screen.getByRole('link', { name: /Offer review queue is behind: 61 Offers are waiting/ }),
    ).toBeTruthy();
  });

  it('shows the bell to an admin who may approve products and Offers', () => {
    expect(showsNoticeBell(['catalog.product.approve'])).toBe(true);
  });
});

describe('AdminNotifications language turned off notice', () => {
  it('names the language and, until the Languages page exists, only marks the row read', async () => {
    const items = [
      notice(NEW, { kind: 'admin.language-turned-off', params: { language: 'fa' } }),
      notice(OLD, { kind: 'admin.language-turned-off', params: { language: 'fil' } }),
    ];
    counts = [{ unread: 2, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const persian = await screen.findByRole('button', {
      name: /Persian was turned off for buyers/,
    });
    expect(persian.closest('a')).toBeNull();
    expect(screen.getByRole('button', { name: /Filipino was turned off for buyers/ })).toBeTruthy();
  });

  it("names the language in the page's own language", async () => {
    const item = notice(NEW, { kind: 'admin.language-turned-off', params: { language: 'fa' } });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items: [item], next: null } },
      ),
    );
    mount({}, 'de-AU');
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    expect(
      await screen.findByRole('button', { name: /Persisch was turned off for buyers/ }),
    ).toBeTruthy();
  });

  it('says "a buyer language" when the code is not in the registry', async () => {
    const item = notice(NEW, {
      kind: 'admin.language-turned-off',
      params: { language: 'xx' as never },
    });
    counts = [{ unread: 1, newest: item }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items: [item], next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    expect(
      await screen.findByRole('button', { name: /A buyer language was turned off for buyers/ }),
    ).toBeTruthy();
  });

  it('shows the bell to an admin who manages languages', () => {
    expect(showsNoticeBell(['languages.language.manage'])).toBe(true);
  });
});

describe('AdminNotifications slider notice', () => {
  const SLIDER = '0190a000-0000-7000-8000-0000000000a1';
  const alert = (
    id: string,
    value: 'no-live-slide' | 'link-broken' | 'ending-soon' | 'no-phone-picture',
    sliderId: string = SLIDER,
  ) => notice(id, { kind: 'admin.slider-alert', params: { sliderId, alert: value } });

  it('words each warning and links to the slider', async () => {
    const items = [
      alert('0190a000-0000-7000-8000-000000000031', 'ending-soon'),
      alert('0190a000-0000-7000-8000-000000000032', 'link-broken'),
      alert('0190a000-0000-7000-8000-000000000033', 'no-live-slide'),
      alert('0190a000-0000-7000-8000-000000000034', 'no-phone-picture'),
    ];
    counts = [{ unread: items.length, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 4 unread' }));
    for (const name of [
      /A slide of a slider on the site ends within 3 days/,
      /has a link that no longer opens/,
      /A page shows a slider that has no slide to show now/,
      /A slide of a published slider has no phone picture/,
    ]) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe(`/content/sliders/${SLIDER}`);
    }
  });
});

describe('AdminNotifications campaign notice', () => {
  const CAMPAIGN = '0190a000-0000-7000-8000-0000000000c1';
  const alert = (id: string, value: 'near-limit' | 'used-up', campaignId: string = CAMPAIGN) =>
    notice(id, { kind: 'admin.campaign-budget-alert', params: { campaignId, alert: value } });

  it('words both budget notices and links to the campaign, and to nothing for a broken id', async () => {
    const items = [
      alert('0190a000-0000-7000-8000-000000000041', 'near-limit'),
      alert('0190a000-0000-7000-8000-000000000042', 'used-up'),
      alert('0190a000-0000-7000-8000-000000000043', 'used-up', '../settings'),
    ];
    counts = [{ unread: items.length, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 3 unread' }));
    const near = await screen.findByRole('link', { name: /A campaign has used 80% of its budget/ });
    expect(near.getAttribute('href')).toBe(`/campaigns/${CAMPAIGN}`);
    const used = screen.getAllByRole('link', { name: /has used its whole budget/ });
    expect(used.map((link) => link.getAttribute('href'))).toEqual([`/campaigns/${CAMPAIGN}`]);
  });
});

describe('AdminNotifications held cancels notice', () => {
  it('opens the payout account of the seller for each news about "this wasn\'t me"', async () => {
    const sellerId = '0198a000-0000-7000-8000-0000000000a1';
    const items = (
      ['reported', 'withdrawn', 'pause-ended', 'pause-ending', 'no-pause'] as const
    ).map((news) =>
      notice(news, { kind: 'admin.payout-account-reported', params: { sellerId, news } }),
    );
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    for (const name of [
      /payout account was reported\. Payouts are on hold/,
      /took back .*this wasn't me/,
      /payout pause at Stripe ended/,
      /payout pause at Stripe ends within 2 days/,
      /came more than 14 days after the change/,
    ]) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe(`/payout-accounts/${sellerId}`);
    }
  });

  it('says why sellers cannot accept orders and opens the store or the settings', async () => {
    const sellerId = '0198a000-0000-7000-8000-0000000000a1';
    const items = (['store-hours', 'acceptance-rules'] as const).map((cause) =>
      notice(cause, { kind: 'admin.cancels-held', params: { sellerId, cause } }),
    );
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    for (const [name, href] of [
      [/opening hours of a store cannot be read/, `/sellers/${sellerId}`],
      [/order acceptance settings cannot be read/, '/settings/order-acceptance'],
    ] as const) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe(href);
    }
  });
});

describe('AdminNotifications log-in code notice', () => {
  it('says how full the hour is, or that only the popup stopped, and links to Buyer sign-in', async () => {
    const alerts: AdminNoticeParams[] = [
      { share: 'market', level: 'half' },
      { share: 'market', level: 'most' },
      { share: 'market', level: 'reached' },
      { share: 'popup', level: 'reached' },
    ];
    const items = alerts.map((params, index) =>
      notice(`e${index}`, { kind: 'admin.email-code-cap', params }),
    );
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    for (const name of [
      /^(?=.*Half of this hour's)/,
      /80% of this hour's/,
      /code emails are used up/,
      /sign-up popup used its share/,
    ]) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe('/settings/buyer-sign-in');
    }
  });
});

describe('AdminNotifications wallet notice', () => {
  it('says which number of the wallet changed and how, and links to its page', async () => {
    const items = [
      ['admin-issue-cap', 'waiting', /a change needs a second admin.*an admin gives alone/],
      ['promo-expiry-months', 'started', /now in force.*how long promotional credit lasts/],
      ['not-known-yet', 'cancelled', /a change was cancelled.*a limit or time/],
    ] as const;
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : {
              ok: true as const,
              status: 200,
              body: {
                items: items.map(([setting, news]) =>
                  notice(setting, {
                    kind: 'admin.wallet-limit-changed',
                    params: { setting, news },
                  }),
                ),
                next: null,
              },
            },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    for (const [, , name] of items) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe('/settings/wallet');
    }
  });

  it('says how many store credit records disagree and links to the wallet settings', async () => {
    const items = [1, 2].map((mismatches) =>
      notice(`w${mismatches}`, { kind: 'admin.wallet-books-mismatch', params: { mismatches } }),
    );
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    for (const name of [/1 place where store credit records/, /2 places where store credit/]) {
      const link = await screen.findByRole('link', { name });
      expect(link.getAttribute('href')).toBe('/settings/wallet');
    }
  });

  it('links a refund whose store credit is stuck to its order, and never to a malformed id', async () => {
    const orderId = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f701';
    const items = [orderId, '../x'].map((id, index) =>
      notice(`c${index}`, { kind: 'admin.order-credit-stuck', params: { orderId: id } }),
    );
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    const links = await screen.findAllByRole('link', { name: /store credit part of a refund/ });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([`/orders/${orderId}`]);
  });

  it('says when it is the payment of an order that waits', async () => {
    const orderId = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f701';
    const items = [
      notice('p1', { kind: 'admin.order-credit-stuck', params: { orderId, step: 'payment' } }),
    ];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^Notifications/ }));
    const link = await screen.findByRole('link', { name: /payment of an order is not settled/ });
    expect(link.getAttribute('href')).toBe(`/orders/${orderId}`);
  });
});

describe('AdminNotifications risky rule change', () => {
  it('names the rule, or says "a rule" for one this panel does not know, and opens the Rules page', async () => {
    const items = [
      notice(NEW, { kind: 'admin.law-rule-risk', params: { rule: 'tax-status-evidence' } }),
      notice(OLD, {
        kind: 'admin.law-rule-risk',
        params: { rule: 'later-rule' as never, decision: 'cancelled' },
      }),
      notice(OLD, {
        kind: 'admin.law-rule-risk',
        params: { rule: 'sign-in-records' as never, decision: 'hold-ended' as never },
      }),
    ];
    counts = [{ unread: 2, newest: items[0]! }];
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path.endsWith('/unread-count') || method === 'POST'
          ? answer(path, method)
          : { ok: true as const, status: 200, body: { items, next: null } },
      ),
    );
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    const links = await screen.findAllByRole('link', { name: /A change of a rule|legal hold/ });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/settings/tax/rules',
      '/settings/tax/rules',
      '/settings/tax/rules',
    ]);
    expect(links[0]!.textContent).toMatch(/was scheduled or started: how long GST evidence/);
    expect(links[1]!.textContent).toMatch(/was cancelled before it started: a law or tax rule/);
    expect(links[2]!.textContent).toMatch(/ends in 30 days: how long sign-in records are kept/);
    expect(showsNoticeBell(['settings.law-rules.manage'])).toBe(true);
  });
});

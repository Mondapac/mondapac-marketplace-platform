// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { AccountSettings } from '../src/account/settings.tsx';
import { Header } from '../src/shell/header.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';

// "Notifications on this device" in Settings against the API's answers and a browser with push: only
// the switch gives consent, opening the site only confirms, and signing out ends the subscription.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account/settings',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: () => undefined,
    replace: () => undefined,
    refresh: () => undefined,
  }),
}));

const PATH = 'notifications/me/push';
const KEY = 'AQID';
const DEVICE = '0190a000-0000-7000-8000-0000000000d1';
const OTHER = '0190a000-0000-7000-8000-0000000000d2';
const NOT_FOUND = { status: 404, body: { code: 'notifications.push-device-not-found' } };

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
let marketing: unknown;
let calls: { method: string; path: string; body: unknown; token?: string }[];
let api: { publicKey: string | null; devices: string[] };

/** The browser: its permission and its one subscription. */
let permission: NotificationPermission;
let subscription: { key: string } | null;
let order: string[];

const subscriptionOf = (key: string) => ({
  options: { applicationServerKey: Uint8Array.from(atob(key), (c) => c.charCodeAt(0)).buffer },
  toJSON: () => ({ endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } }),
  unsubscribe: () => {
    order.push('unsubscribe');
    subscription = null;
    return Promise.resolve(true);
  },
});
const closed = vi.fn();
const registration = {
  getNotifications: () => Promise.resolve([{ close: closed }]),
  pushManager: {
    getSubscription: () =>
      Promise.resolve(subscription === null ? null : subscriptionOf(subscription.key)),
    subscribe: ({ applicationServerKey }: { applicationServerKey: string }) => {
      order.push('subscribe');
      subscription = { key: applicationServerKey };
      return Promise.resolve(subscriptionOf(applicationServerKey));
    },
  },
};

function browser(push: boolean) {
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve(registration),
      getRegistration: () => Promise.resolve(registration),
      register: () => Promise.resolve(registration),
    },
  });
  if (!push) {
    Reflect.deleteProperty(window, 'PushManager');
    Reflect.deleteProperty(window, 'Notification');
    return;
  }
  Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      get permission() {
        return permission;
      },
      requestPermission: () => {
        order.push('permission');
        return Promise.resolve(permission);
      },
    },
  });
}

/** `POST devices` keeps the device, `DELETE` drops it, unless `answers` says otherwise. */
function answerOf(method: string, path: string): Answer {
  const fixed = answers[`${method} ${path}`];
  if (fixed !== undefined) return fixed;
  if (method === 'GET' && path === PATH) {
    return {
      status: 200,
      body: {
        ...api,
        limit: 10,
        granted: true,
        marketing,
        devices: api.devices.map((id) => ({ id })),
      },
    };
  }
  if (method === 'POST' && path === `${PATH}/devices`) {
    api.devices = [DEVICE, ...api.devices];
    return { status: 201, body: { id: DEVICE } };
  }
  if (method === 'POST' && path === `${PATH}/devices/confirm`) {
    return api.devices.includes(DEVICE) ? { status: 200, body: { id: DEVICE } } : NOT_FOUND;
  }
  if (method === 'DELETE' && path.startsWith(PATH)) {
    api.devices = path === PATH ? [] : api.devices.filter((id) => !path.endsWith(id));
    return { status: 204 };
  }
  return { status: 404, body: { code: 'not-found' } };
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  calls = [];
  order = [];
  permission = 'granted';
  subscription = null;
  closed.mockClear();
  api = { publicKey: KEY, devices: [] };
  marketing = {
    ...{ perWindow: 1, windowDays: 14, timeZone: 'Australia/Brisbane' },
    quiet: { from: '20:30', until: '08:00' },
  };
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: {
        accountId: 'a1',
        email: 'jo.citizen@example.com',
        displayName: 'Jo',
        appearance: null,
        csrfToken: 'csrf-1',
      },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET customers/me/email-preferences': { status: 200, body: { marketing: false } },
    'POST identity/customer/sign-out': { status: 200 },
  };
  browser(true);
  forgetCsrfToken();
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = url.replace(/^\/api\//, '');
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const { 'x-csrf-token': token } = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method, path, body, token });
    const answer = answerOf(method, path);
    return Promise.resolve(
      new Response(answer.status === 204 ? null : JSON.stringify(answer.body ?? {}), {
        status: answer.status,
      }),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const sample = await loadAccount();
const open = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialCustomer={null}>
        <Header delivery={{ label: 'Kedron 4031' }} />
        <main>
          <AccountArea source={{ ...sample, live: true }}>
            <AccountSettings palette="B" textSize="auto" />
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
const words = messages.account.settings.phone;
const card = async () => within(await screen.findByRole('region', { name: words.title }));
const toggle = async () => (await card()).getByRole<HTMLInputElement>('switch');
const writes = () => calls.filter(({ method, path }) => method !== 'GET' && path.startsWith(PATH));
const ONLY_EMAIL = messages.account.settings['email-only'];

describe('notifications on this device', () => {
  it('are not offered, and leave no trace, while the Market has them off', async () => {
    api.publicKey = null;
    open();
    await waitFor(() => expect(calls.some(({ path }) => path === PATH)).toBe(true));
    expect(await screen.findByText(ONLY_EMAIL)).toBeTruthy();
    expect(screen.queryByText(words.title)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('promise the limits in force, and none that the API does not name', async () => {
    open();
    const limits =
      /at most 1 marketing message in 14 days, emails included, and none from 8:30 pm to 8 am \(Brisbane time\)/i;
    expect((await card()).getByText(limits)).toBeTruthy();
    for (const absent of [undefined, null, { perWindow: 2, windowDays: 7 }]) {
      cleanup();
      marketing = absent;
      open();
      expect((await card()).getByText(words['body-plain'])).toBeTruthy();
    }
  });

  it('go on only by the switch: permission first, then the consent with its words', async () => {
    open();
    expect((await toggle()).checked).toBe(false);
    expect((await card()).getByText(/We send at most 1 marketing message/)).toBeTruthy();
    // Not the only way any more.
    expect(screen.queryByText(ONLY_EMAIL)).toBeNull();
    expect([writes(), order]).toEqual([[], []]);
    fireEvent.click(await toggle());
    await (await card()).findByText(words.done.on);
    expect((await toggle()).checked).toBe(true);
    expect(order).toEqual(['permission', 'subscribe']);
    expect(writes()[0]).toMatchObject({
      method: 'POST',
      path: `${PATH}/devices`,
      body: {
        endpoint: 'https://push.test/1',
        keys: { p256dh: 'p', auth: 'a' },
        wording: 'phone-1',
      },
    });
  });

  it('go off here, and the browser forgets its subscription', async () => {
    api.devices = [DEVICE];
    subscription = { key: KEY };
    open();
    expect((await toggle()).checked).toBe(true);
    fireEvent.click(await toggle());
    await (await card()).findByText(words.done.off);
    expect((await toggle()).checked).toBe(false);
    expect(writes().at(-1)).toMatchObject({ method: 'DELETE', path: `${PATH}/devices/${DEVICE}` });
    expect(subscription).toBeNull();
  });

  it('are never turned on again by opening the site: a device turned off elsewhere is dropped', async () => {
    subscription = { key: KEY };
    open();
    expect((await toggle()).checked).toBe(false);
    expect(subscription).toBeNull();
    expect(writes().every(({ path }) => path === `${PATH}/devices/confirm`)).toBe(true);
  });

  it('keep the subscription while the API cannot answer', async () => {
    subscription = { key: KEY };
    answers[`POST ${PATH}/devices/confirm`] = {
      status: 503,
      body: { code: 'notifications.push-unavailable' },
    };
    open();
    await toggle();
    expect(subscription).not.toBeNull();
  });

  it('can be stopped on every device', async () => {
    api.devices = [DEVICE, OTHER];
    subscription = { key: KEY };
    open();
    expect((await card()).getByText('On for 1 other device.')).toBeTruthy();
    fireEvent.click((await card()).getByRole('button', { name: words['all-off'] }));
    await (await card()).findByText(words.done['all-off']);
    expect(writes().at(-1)).toMatchObject({ method: 'DELETE', path: PATH });
    expect([(await toggle()).checked, subscription]).toEqual([false, null]);
    // The pressed button is gone.
    await waitFor(() => expect(document.activeElement?.textContent).toBe(words.done['all-off']));
  });

  it('say that they are off also where the Market no longer offers them', async () => {
    api = { publicKey: null, devices: [DEVICE] };
    subscription = { key: KEY };
    open();
    fireEvent.click(await toggle());
    expect(await (await card()).findByText(words.done.off)).toBeTruthy();
  });

  it('never record the consent for another customer who signed in here meanwhile', async () => {
    answers[`POST ${PATH}/devices`] = { status: 403, body: { code: 'request.csrf' } };
    open();
    await toggle();
    const first = answers['GET identity/customer/session']!;
    answers['GET identity/customer/session'] = {
      status: 200,
      body: { ...(first.body as object), email: 'sam@example.com', csrfToken: 'csrf-2' },
    };
    fireEvent.click(await toggle());
    await waitFor(() => expect(subscription).toBeNull());
    await waitFor(() =>
      expect((screen.getAllByRole('switch').at(-1) as HTMLInputElement).ariaDisabled).toBeNull(),
    );
    const sent = calls.filter((c) => c.method === 'POST' && c.path === `${PATH}/devices`);
    // Once, with the token of the page the buyer pressed on.
    expect(sent.map(({ token }) => token)).toEqual(['csrf-1']);
    expect(api.devices).toEqual([]);
  });

  it('ask again when the buyer comes back, while it is not clear whose device this is', async () => {
    subscription = { key: KEY };
    const confirm = `POST ${PATH}/devices/confirm`;
    answers[confirm] = { status: 503, body: { code: 'access.unavailable' } };
    open();
    await toggle();
    delete answers[confirm];
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(subscription).toBeNull());
    expect(closed).toHaveBeenCalled();
  });

  it.each([
    ['notifications.push-device-limit', 409, 'You already have 10 devices with notifications.'],
    ['access.unavailable', 503, words.problem.unavailable],
  ])('say why they stayed off: %s', async (code, status, text) => {
    answers[`POST ${PATH}/devices`] = { status, body: { code } };
    open();
    fireEvent.click(await toggle());
    expect((await (await card()).findByRole('alert')).textContent).toContain(text);
    expect([(await toggle()).checked, subscription]).toEqual([false, null]);
  });

  it('ask for nothing more when the buyer refuses the permission', async () => {
    permission = 'default';
    open();
    await toggle();
    permission = 'denied';
    fireEvent.click(await toggle());
    const alert = await (await card()).findByRole('alert');
    expect(alert.textContent).toBe(words.reason.blocked);
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect((await toggle()).disabled).toBe(true);
    expect([order, writes()]).toEqual([['permission'], []]);
  });

  it('show an iPhone how to get there', async () => {
    browser(false);
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU)');
    open();
    expect((await toggle()).disabled).toBe(true);
    expect((await card()).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      words.iphone.share,
      words.iphone.add,
      words.iphone.open,
    ]);
    vi.restoreAllMocks();
  });

  it('end in this browser at sign-out', async () => {
    api.devices = [DEVICE];
    subscription = { key: KEY };
    open();
    await toggle();
    const banner = within(screen.getByRole('banner'));
    fireEvent.click(await banner.findByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(subscription).toBeNull());
    expect(closed).toHaveBeenCalled();
  });
});

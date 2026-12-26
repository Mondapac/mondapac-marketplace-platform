import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { AccountArea } from '../../src/account/account-area.tsx';
import { AccountSettings } from '../../src/account/settings.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { loadAccount } from '../../src/storefront/source.ts';

// "Notifications on this device" in Settings (marketing plan PR 5.5) over a mocked API and browser:
// ?s=off | on | blocked | iphone | limit, and ?lang=fa for the approved Persian words, right to left.
const q = new URLSearchParams(location.search);
const scenario = q.get('s') ?? 'off';
const persian = q.get('lang') === 'fa';

const id = (n: number) => ({ id: `0190a000-0000-7000-8000-0000000000${n + 10}` });
const devices =
  { on: [id(1), id(2)], limit: Array.from({ length: 10 }, (_, n) => id(n + 2)) }[scenario] ?? [];
const answers: Record<string, unknown> = {
  'GET identity/customer/session': {
    accountId: 'a1',
    email: 'jo.citizen@example.com',
    displayName: 'Jo Citizen',
    appearance: null,
    csrfToken: 'csrf-1',
  },
  'GET customers/me/addresses': { addresses: [], limit: 10 },
  'GET customers/me/email-preferences': { marketing: true },
  'GET notifications/me/push': {
    publicKey: 'AQID',
    limit: 10,
    marketing: {
      perWindow: 2,
      windowDays: 7,
      timeZone: 'Australia/Brisbane',
      quiet: { from: '20:00', until: '09:00' },
    },
    granted: devices.length > 0,
    devices,
  },
  'POST notifications/me/push/devices/confirm': id(1),
};
window.fetch = (input, init) => {
  const key = `${init?.method ?? 'GET'} ${(input as string).replace(/^\/api\//, '')}`;
  const limit = key === 'POST notifications/me/push/devices';
  const body = limit ? { code: 'notifications.push-device-limit' } : answers[key];
  const status = limit ? 409 : body === undefined ? 404 : 200;
  return Promise.resolve(new Response(JSON.stringify(body ?? {}), { status }));
};

const subscription = {
  options: { applicationServerKey: null },
  toJSON: () => ({ endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } }),
  unsubscribe: () => Promise.resolve(true),
};
const pushManager = {
  getSubscription: () => Promise.resolve(scenario === 'on' ? subscription : null),
  subscribe: () => Promise.resolve(subscription),
};
const registration = { pushManager };
const define = (on: object, name: string, value: unknown) =>
  Object.defineProperty(on, name, { configurable: true, value });
define(navigator, 'serviceWorker', {
  ready: Promise.resolve(registration),
  getRegistration: () => Promise.resolve(registration),
  register: () => Promise.resolve(registration),
});
if (scenario === 'iphone') {
  define(navigator, 'userAgent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  Reflect.deleteProperty(window, 'PushManager');
} else {
  define(window, 'PushManager', class {});
  const permission = scenario === 'blocked' ? 'denied' : 'granted';
  define(window, 'Notification', {
    permission,
    requestPermission: () => Promise.resolve(permission),
  });
}

const texts = structuredClone(messages);
if (persian) {
  document.documentElement.lang = 'fa';
  document.documentElement.dir = 'rtl';
  Object.assign(texts.account.settings.phone, {
    title: 'اعلان روی این دستگاه',
    offers: 'پیشنهادها و خبرها',
    body: 'پیشنهادها، کوپن‌ها و خبرهای ما را روی همین گوشی یا کامپیوتر بگیرید، حتی وقتی سایت بسته است. در هفته حداکثر دو پیام تبلیغاتی می‌فرستیم (ایمیل‌ها هم حساب می‌شوند) و شب‌ها پیامی نمی‌آید. هر وقت بخواهید همین‌جا خاموشش کنید.',
  });
}

const source = { ...(await loadAccount()), live: true };
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={persian ? 'fa' : 'en'} messages={texts} timeZone="UTC">
    <StoreProvider live initialCustomer={source.customer}>
      <main>
        <AccountArea source={source}>
          <AccountSettings palette="B" textSize="auto" />
        </AccountArea>
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

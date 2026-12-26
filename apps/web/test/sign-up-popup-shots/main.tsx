import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { rememberBeenHere } from '../../src/account/been-here.ts';
import { LoginModal } from '../../src/account/login-modal.tsx';
import { PromoPopup } from '../../src/popup/promo-popup.tsx';
import { PageFrame } from '../../src/shell/page-frame.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { loadCheckout } from '../../src/storefront/source.ts';

// The sign-up popup over a mocked API. ?known: somebody logged in here before; ?rtl: right to left with
// a Persian admin text; ?art=designed|picture-text|broken|desktop-only: the pictures of guest sign-up PR
// 1.4; ?offer: the first order discount of PR 3.1; ?large: the site's own large text; ?providers: Google and Facebook; ?keyboard=N: what a keyboard leaves, in px.
const q = new URLSearchParams(location.search);
const persian = q.has('rtl');
if (persian) document.documentElement.dir = 'rtl';
if (q.has('keyboard')) {
  const view = Object.assign(new EventTarget(), {
    height: innerHeight,
    offsetTop: 0,
    scale: 1,
  });
  Object.defineProperty(window, 'visualViewport', { value: view });
  // As a phone does it: the keyboard is there while a field has the keyboard focus.
  const fit = () => {
    const typing = document.activeElement instanceof HTMLInputElement;
    view.height = typing ? Number(q.get('keyboard')) : innerHeight;
    document.body.dataset.keyboard = String(typing);
    view.dispatchEvent(new Event('resize'));
  };
  addEventListener('focusin', () => setTimeout(fit, 150));
}
sessionStorage.setItem('mp-popup-pages', '4');
if (q.has('known')) rememberBeenHere();

if (q.has('large')) document.documentElement.dataset.textSize = 'large';
const look = q.get('art');
const drawing = (place: string) =>
  `/art/${look === 'picture-text' ? 'plain' : look === 'broken' ? 'missing' : persian ? 'fa' : 'en'}-${place}.svg`;
const art =
  look === null
    ? undefined
    : {
        look: look === 'picture-text' ? 'picture-text' : 'designed',
        desktop: { src: drawing('side') },
        ...(look === 'desktop-only' ? {} : { phone: { src: drawing('top') } }),
        alt:
          look === 'picture-text'
            ? ''
            : persian
              ? 'هر هفته تازه، از فروشنده‌های محلی'
              : 'Fresh every week, from local sellers',
      };

const popup = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  versionNo: 1,
  format: 'modal',
  signUp: true,
  art,
  headline: persian ? 'خرید بعدی را راحت‌تر کنید' : 'Make your next shop easier',
  body: persian
    ? 'با ایمیل خود یک حساب بسازید. کمتر از یک دقیقه وقت می‌گیرد.'
    : 'Create an account with your email. It takes less than a minute.',
  benefits: persian
    ? ['سبد شما نگه داشته می‌شود', 'پیگیری سفارش‌ها در یک جا', 'نشانی‌ها آماده می‌مانند']
    : ['Keep your cart on every device', 'Track your orders in one place', 'Save your addresses'],
  ...(q.has('offer')
    ? {
        offerText: persian ? '‏۱۰ دلار تخفیف' : '$10 off',
        terms: persian
          ? 'فقط خرید اول · حداقل خرید ۳۵ دلار.'
          : 'First order only · Min. spend $35.',
      }
    : {}),
  trigger: 'page-number',
  delaySeconds: 0,
  restDays: 14,
  maxViews: 3,
  pageNumber: 3,
  holdoutPercent: 0,
};
const codes: Record<string, [number, object]> = {
  '111111': [400, { code: 'code.invalid', details: { attemptsLeft: 3 } }],
  '222222': [429, { code: 'code.locked', details: { retryAfterSeconds: 86_400 } }],
};
let signedIn = false;
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
window.fetch = async (input, init) => {
  const path = (input as string).replace(/^\/api\//, '');
  const reply = (status: number, body: object = {}) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status });
  if (path.startsWith('popup?')) return reply(200, { popups: [popup], globalRestDays: 2 });
  if (path === 'identity/customer/session')
    return signedIn
      ? reply(200, { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'c' })
      : reply(401, { code: 'session.invalid' });
  if (path === 'identity/customer/social/providers')
    return reply(200, { providers: q.has('providers') ? ['google', 'facebook'] : [] });
  if (path === 'identity/customer/email-code') {
    await later(300);
    if (!(init!.body as string).includes('@'))
      return reply(400, {
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'email', code: 'invalid' }] },
      });
    return reply(202, { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 2 });
  }
  if (path === 'identity/customer/email-code/verify') {
    const { code } = JSON.parse(init!.body as string) as { code: string };
    const [status, body] = codes[code] ?? [
      200,
      { code: 'welcome-required', email: 'jo@example.com', windowSeconds: 1800 },
    ];
    return reply(status, { statusCode: status, ...body });
  }
  if (path === 'identity/customer/email-code/sign-up') {
    signedIn = true;
    return reply(200, { code: 'signed-in', csrfToken: 'c' });
  }
  if (path === 'customers/me/addresses') return reply(200, { addresses: [], limit: 10 });
  return reply(path.startsWith('popup/') ? 204 : 404);
};

const { customer } = await loadCheckout();
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live initialCustomer={null}>
      <LoginModal customer={customer} />
      <PageFrame>
        <main id="main" className="wrap">
          <h1>Fresh groceries</h1>
          <p>Fruit, vegetables and everyday food from local sellers.</p>
        </main>
      </PageFrame>
      <PromoPopup consentPending={false} />
    </StoreProvider>
  </NextIntlClientProvider>,
);

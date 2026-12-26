import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import './shots.css';
import { LoginModal } from '../../src/account/login-modal.tsx';
import { ConsentBar } from '../../src/consent/consent-bar.tsx';
import { CookieSettings } from '../../src/consent/cookie-settings.tsx';
import { GOOGLE_SCRIPT_SRC } from '../../src/one-tap/google-script.ts';
import { OneTap } from '../../src/one-tap/one-tap.tsx';
import { Dock } from '../../src/shell/dock.tsx';
import { PageFrame } from '../../src/shell/page-frame.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { loadCheckout } from '../../src/storefront/source.ts';

// ?at=confirm|created|link|problem|expired|disabled|throttled|failed|checking|done|bar|settings, ?rtl, ?palette=D (the other colours an admin may choose), ?long (a long address).
const q = new URLSearchParams(location.search);
const at = q.get('at') ?? 'confirm';
if (q.has('rtl')) document.documentElement.dir = 'rtl';
if (q.has('palette')) document.documentElement.dataset.palette = q.get('palette')!;
sessionStorage.setItem('mp-popup-pages', '2');

const email = q.has('long')
  ? 'a.very.long.address.of.somebody.who.shops.here@mail.department.example.com'
  : 'jo@example.com';
const append = document.head.append.bind(document.head);
document.head.append = (...nodes) => {
  for (const node of nodes) {
    if (!(node instanceof HTMLScriptElement) || node.src !== GOOGLE_SCRIPT_SRC) {
      append(node);
      continue;
    }
    let answer: (given: { credential: string }) => void = () => undefined;
    window.google = {
      accounts: {
        id: {
          initialize: ({ callback }) => {
            answer = callback;
          },
          prompt: () =>
            setTimeout(() => answer({ credential: `h.${btoa(JSON.stringify({ email }))}.s` }), 50),
          cancel: () => undefined,
        },
      },
    };
    setTimeout(() => node.dispatchEvent(new Event('load')), 0);
  }
};
const root = {
  confirm: { code: 'confirm-needed', windowSeconds: 600 },
  failed: { code: 'confirm-needed', windowSeconds: 600 },
  link: { code: 'link-required' },
  created: { code: 'confirm-needed', windowSeconds: 600 },
  done: { code: 'signed-in', csrfToken: 'c' },
}[at];
const refusal: readonly [number, string] = {
  expired: [400, 'one-tap.expired'] as const,
  disabled: [403, 'account.disabled'] as const,
  throttled: [429, 'request.throttled'] as const,
}[at] ?? [400, 'one-tap.rejected'];
let signedIn = false;
window.fetch = async (input, init) => {
  const path = (input as string).replace(/^\/api\//, '');
  const reply = (status: number, body: object = {}) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status });
  if (path === 'identity/customer/session')
    return signedIn
      ? reply(200, { accountId: 'a1', email, displayName: 'Jo', csrfToken: 'c' })
      : reply(401, { code: 'session.invalid' });
  if (path.endsWith('/one-tap/start')) return reply(200, { code: 'one-tap.started', nonce: 'n' });
  if (path.endsWith('/one-tap/confirm')) {
    if (at !== 'created') return reply(503);
    signedIn = true;
    return reply(200, { code: 'signed-in', csrfToken: 'c' });
  }
  if (path.endsWith('/one-tap')) {
    if (at === 'checking') await new Promise(() => undefined);
    signedIn = at === 'done';
    return root === undefined ? reply(refusal[0], { code: refusal[1] }) : reply(200, root);
  }
  if (path === 'customers/me/addresses') return reply(200, { addresses: [], limit: 10 });
  return reply(init?.method === 'POST' ? 204 : 404);
};

const { customer } = await loadCheckout();
const cookies = at === 'bar' || at === 'settings';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live initialCustomer={null}>
      <LoginModal customer={customer} />
      <PageFrame>
        <main id="main" className="wrap">
          <h1>{at === 'settings' ? 'Cookie settings' : 'Fresh groceries'}</h1>
          {at === 'settings' ? (
            <div className="state cookies">
              <section className="cookie-group">
                <h2>Optional</h2>
                <CookieSettings
                  initial={null}
                  analyticsAvailable
                  campaignsAvailable
                  googleAvailable
                />
              </section>
            </div>
          ) : (
            <p>Fruit, vegetables and everyday food from local sellers.</p>
          )}
        </main>
        {at === 'bar' ? (
          <Dock>
            <ConsentBar initial={null} analyticsAvailable campaignsAvailable googleAvailable />
          </Dock>
        ) : null}
      </PageFrame>
      <OneTap
        mark={cookies ? null : { clientId: 'x', nonce: null }}
        agreed={!cookies}
        consentPending={false}
      />
    </StoreProvider>
  </NextIntlClientProvider>,
);

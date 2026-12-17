import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AppearancePanel } from '../../src/appearance/appearance-panel.tsx';
import type { LogoAnswer } from '../../src/appearance/types.ts';

// Scenarios: `empty`, `filled` (main, mark and footer logo), `conflict` (a save is refused).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'empty';
const pic = (imageId: string, width: number, height: number) => ({ imageId, width, height });
const filled: LogoAnswer = {
  version: 3,
  main: pic('11111111-1111-4111-8111-111111111111', 400, 80),
  mark: pic('22222222-2222-4222-8222-222222222222', 128, 128),
  footer: pic('33333333-3333-4333-8333-333333333333', 400, 80),
  footerEnabled: true,
  altText: 'Mondapac halal marketplace',
};
const empty: LogoAnswer = {
  version: 0,
  main: null,
  mark: null,
  footer: null,
  footerEnabled: false,
  altText: null,
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  const json = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (init?.method === 'PUT') {
    return json(409, { code: 'storefront.conflict' });
  }
  if (path.endsWith('/logo') && !init?.method) return json(200, { ...filled, version: 4 });
  return json(200, {});
};
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: 16 }}>
      <AppearancePanel initial={scenario === 'empty' ? empty : filled} canManage csrfToken="csrf" />
    </div>
  </NextIntlClientProvider>,
);

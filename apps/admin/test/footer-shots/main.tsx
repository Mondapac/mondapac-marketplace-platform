import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { FooterEditor } from '../../src/content/footer/footer-editor.tsx';
import { viewOf } from '../../src/content/footer/test-data.ts';

const hash = window.location.hash.slice(1);
const base = viewOf();
const long = {
  ...base,
  blockedFields: hash === 'blocked' ? ['about.text'] : [],
  draft: {
    ...base.draft,
    document: {
      ...base.draft.document,
      columns: [
        {
          id: 'shop',
          title: 'Shop',
          links: [
            {
              id: 'offers',
              label: 'Offers',
              target: { kind: 'site-page' as const, key: 'offers' },
              shown: true,
            },
            {
              id: 'browse',
              label: 'Browse products',
              target: { kind: 'site-page' as const, key: 'browse' },
              shown: true,
            },
            {
              id: 'ext',
              label: 'Partner',
              target: { kind: 'external' as const, url: 'https://xn--pple-43d.com/' },
              shown: false,
            },
          ],
        },
        base.draft.document.columns[1]!,
      ],
    },
  },
};

window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '');
  const body = path.startsWith('catalog/') ? { defaultLocale: 'en-AU', categories: [] } : long;
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-[1400px] p-4">
      <FooterEditor
        view={hash === 'readonly' ? long : long}
        canEdit={hash !== 'readonly'}
        canPublish={hash !== 'readonly'}
        csrfToken="c"
        zone="Australia/Brisbane"
      />
    </div>
  </NextIntlClientProvider>,
);

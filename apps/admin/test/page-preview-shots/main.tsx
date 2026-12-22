import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageActions } from '../../src/content/pages/page-actions.tsx';
import { PageEditorHeader } from '../../src/content/pages/page-editor-header.tsx';
import { page } from '../../src/content/pages/test-data.ts';

// The page editor's Preview (PR 1.1) over a running buyer site: the mocked `/api/` answers a
// one-time link to STOREFRONT (default http://storefront.localhost:3003). `#reader`: an admin with
// the read permission only; `#published`: a page with no draft; `#refused`: no customer origin.
const STOREFRONT =
  new URLSearchParams(window.location.search).get('site') ?? 'http://storefront.localhost:3003';
const view = window.location.hash.slice(1);
let minted = 0;
window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  if (path.endsWith('/preview')) {
    if (view === 'refused') {
      return Promise.resolve(
        new Response(JSON.stringify({ code: 'storefront.preview-unavailable', message: 'x' }), {
          status: 503,
        }),
      );
    }
    const version = (
      JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { version?: string }
    ).version;
    minted += 1;
    const tail = `${version === 'published' ? 'Pub' : 'Dra'}${minted}`.padEnd(43, 'x');
    return Promise.resolve(
      new Response(
        JSON.stringify({
          url: `${STOREFRONT}/page-preview?token=mpp1_${tail}`,
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
          version,
          versionNo: version === 'published' ? 2 : 3,
        }),
        { status: 200 },
      ),
    );
  }
  return Promise.resolve(new Response('{}', { status: 404 }));
}) as typeof fetch;

const detail = view === 'published' ? page({ hasDraft: false }) : page();
const admin = view !== 'reader';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto flex max-w-7xl flex-col gap-4 p-4 md:p-6">
      <PageEditorHeader
        page={detail}
        tab="content"
        zone="Australia/Brisbane"
        canEdit
        actions={
          <PageActions
            page={detail}
            canPublish={admin}
            canArchive={admin}
            csrfToken="tok"
            zone="Australia/Brisbane"
          />
        }
      />
    </main>
  </NextIntlClientProvider>,
);

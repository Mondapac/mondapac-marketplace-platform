import { Button } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PhotoStep } from '../../src/catalog/import/photo-step.tsx';

// Views: missing, all, sending, paused, closed, problems, zip-error (all but the first two add
// pictures through the file input; the mocked API answers by view).
const view = new URLSearchParams(location.search).get('view') ?? 'missing';
const NAMES = Array.from(
  { length: 24 },
  (_, i) => `lamb-cut-${String(i + 1).padStart(2, '0')}.jpg`,
);
const have = view === 'all' ? NAMES.length : view === 'missing' ? 15 : 0;
let hang: (() => void) | null = null;
window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^.*\/api\//, '');
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  if (!path.endsWith('/photos')) return json({}, 404);
  if (init?.method === 'POST') {
    const name = (JSON.parse(init.body as string) as { name: string }).name;
    if (view === 'sending')
      return new Promise<Response>((resolve) => (hang = () => resolve(new Response('{}'))));
    if (view === 'paused') return json({ code: 'access.unavailable' }, 503);
    if (view === 'closed') return json({ code: 'import.photos-closed' }, 409);
    if (view === 'problems' && name.endsWith('03.jpg'))
      return json({ code: 'file.unreadable' }, 422);
    if (view === 'problems' && name.startsWith('other'))
      return json({ code: 'import.photo-not-named' }, 422);
    return json({ name });
  }
  return json({
    names: NAMES.map((name, i) => ({ name, staged: i < have })),
    stagedCount: have,
    stagedBytes: have * 900_000,
    maxPhotos: 1500,
    maxBytes: 400 * 1024 * 1024,
    open: true,
  });
}) as typeof fetch;
void hang;

function Page() {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PhotoStep
        importId="01990000-0000-7000-8000-000000000001"
        csrfToken="tok"
        onBusyChange={setBusy}
      />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" disabled={busy}>
          Back
        </Button>
        <Button disabled={busy}>Import 24 products</Button>
      </div>
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <header className="flex items-center justify-between border-b border-line px-4 py-2">
      <span className="font-semibold">MondaPac Admin</span>
    </header>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <Page />
    </main>
  </NextIntlClientProvider>,
);

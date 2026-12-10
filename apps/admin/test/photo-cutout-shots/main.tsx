import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CutoutBanner } from '../../src/photo-cutout/cutout-banner.tsx';
import { CutoutPanel } from '../../src/photo-cutout/cutout-panel.tsx';
import type { PhotoCutout } from '../../src/photo-cutout/types.ts';

// Views: off, on, viewer (read-only), studio-off, banner (any admin page while on).
const view = new URLSearchParams(location.search).get('view') ?? 'off';
const OFF: PhotoCutout = {
  mode: 'off',
  dailyCap: 100,
  version: 0,
  studioOn: true,
  runsLast24h: 0,
  changedAt: null,
};
const ON: PhotoCutout = {
  mode: 'local-cpu',
  dailyCap: 100,
  version: 1,
  studioOn: true,
  runsLast24h: 37,
  changedAt: '2026-12-10T03:00:00Z',
};
const initial =
  view === 'on' || view === 'viewer' || view === 'banner'
    ? ON
    : view === 'studio-off'
      ? { ...OFF, studioOn: false }
      : OFF;
window.fetch = ((input: string) => {
  const path = input.replace(/^.*\/api\//, '');
  const status = path.startsWith('catalog/admin/photo-studio/cutout') ? 200 : 404;
  return Promise.resolve(new Response(JSON.stringify(initial), { status }));
}) as typeof fetch;

const content =
  view === 'banner' ? (
    <>
      <CutoutBanner />
      <PageHeader title="Orders" className="mb-4" />
      <p className="text-sm">The rest of the page.</p>
    </>
  ) : (
    <CutoutPanel
      initial={initial}
      canManage={view !== 'viewer'}
      csrfToken="tok"
      zone="Australia/Brisbane"
    />
  );
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <header className="flex items-center justify-between border-b border-line px-4 py-2">
      <span className="font-semibold">MondaPac Admin</span>
    </header>
    <main className="mx-auto max-w-7xl p-4 md:p-6">{content}</main>
  </NextIntlClientProvider>,
);

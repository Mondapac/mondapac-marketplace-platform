import { PageHeader, SettingsPage } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CheckPhotoPanel } from '../../src/photo-cutout/check-photo-panel.tsx';
import { CutoutBanner } from '../../src/photo-cutout/cutout-banner.tsx';
import { CutoutPanel } from '../../src/photo-cutout/cutout-panel.tsx';
import { ReprocessPanel } from '../../src/photo-cutout/reprocess-panel.tsx';
import { StudioPanel } from '../../src/photo-cutout/studio-panel.tsx';
import type { StudioReprocess } from '../../src/photo-cutout/studio-reprocess.ts';
import type { StudioSettings } from '../../src/photo-cutout/studio-settings.ts';
import type { PhotoCutout } from '../../src/photo-cutout/types.ts';

// Views: off, on, viewer (read-only), studio-off, banner (any admin page while on), studio-on
// (phase 3a: the studio on with a warm white background, fill 80, shadow 60), reprocess (phase 3b:
// 7,000 photos waiting with the cutout on, for the Re-process all section and its dialog).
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
  view === 'on' || view === 'viewer' || view === 'banner' || view === 'reprocess'
    ? ON
    : view === 'studio-off'
      ? { ...OFF, studioOn: false }
      : OFF;
const STUDIO: StudioSettings = {
  enabled: view !== 'studio-off' && view !== 'off',
  backgroundHex: `#${view === 'studio-on' ? 'FAF7F2' : 'FFFFFF'}`,
  fillPercent: view === 'studio-on' ? 80 : 85,
  shadowStrength: view === 'studio-on' ? 60 : 40,
  retouchStrength: 50,
  invisibleMark: true,
  cutoutMode: initial.mode,
  version: initial.version,
  changedAt: view === 'off' ? null : '2026-12-10T03:00:00Z',
};
const REPROCESS: StudioReprocess =
  view === 'reprocess'
    ? {
        studioEnabled: true,
        version: 3,
        waiting: 7000,
        legacy: 1240,
        cutoutMode: 'local-cpu',
        pressMax: 5000,
        estimateSeconds: 125_000,
      }
    : {
        studioEnabled: STUDIO.enabled,
        version: STUDIO.version,
        waiting: 0,
        legacy: 0,
        cutoutMode: initial.mode,
        pressMax: 5000,
        estimateSeconds: 0,
      };
window.fetch = ((input: string) => {
  const path = input.replace(/^.*\/api\//, '');
  if (path.startsWith('catalog/admin/photo-studio/check-photo')) {
    // check-found: a seller's photo, deleted since; check-none: a picture with no mark (3g).
    const answer =
      view === 'check-none'
        ? { result: 'none', clarity: 0.03, width: 1200, height: 900 }
        : {
            result: 'found',
            mark: 3735928559,
            owner: {
              imageId: '01990000-0000-7000-8000-00000000a001',
              productId: '01990000-0000-7000-8000-00000000a002',
              productCode: 'P-000042',
              productScope: 'SELLER',
              sellerId: '01990000-0000-7000-8000-00000000a003',
              photoState: 'deleted',
              markedAt: '2026-12-11T03:00:00Z',
            },
            clarity: 0.78,
            width: 1600,
            height: 1600,
          };
    return Promise.resolve(new Response(JSON.stringify(answer), { status: 200 }));
  }
  if (path.startsWith('catalog/admin/photo-studio/reprocess')) {
    return Promise.resolve(new Response(JSON.stringify(REPROCESS), { status: 200 }));
  }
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
    <SettingsPage title="Photo studio">
      <StudioPanel initial={STUDIO} csrfToken="tok" zone="Australia/Brisbane" />
      <ReprocessPanel initial={REPROCESS} csrfToken="tok" />
      <CutoutPanel
        initial={{ ...initial, studioOn: STUDIO.enabled }}
        canManage={view !== 'viewer'}
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
      <CheckPhotoPanel csrfToken="tok" zone="Australia/Brisbane" />
    </SettingsPage>
  );
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <header className="flex items-center justify-between border-b border-line px-4 py-2">
      <span className="font-semibold">MondaPac Admin</span>
    </header>
    <main className="mx-auto max-w-7xl p-4 md:p-6">{content}</main>
  </NextIntlClientProvider>,
);

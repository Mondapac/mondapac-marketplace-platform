import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PhotosSection } from '../../src/catalog/photos-section.tsx';
import type { PhotoQuota, ProductPhoto } from '../../src/catalog/types.ts';

// A stand-in for the Photos section of the seller product form with the month's background
// removal (photo studio phase 2d), from mocked answers. `?s=` picks the scenario.

const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? 'manual';
const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const photo = (
  n: number,
  background: 'removed' | 'requested' | 'kept',
  state: 'studio' | 'processing' = 'studio',
): ProductPhoto => ({
  imageId: id(n),
  width: 1200,
  height: 1200,
  createdAt: '2026-12-10T01:00:00Z',
  studio: { state, choice: 'studio', flags: [], background },
});
const used = { manual: 12, warning: 24, reached: 30, requested: 13 }[scenario] ?? 12;
const quota: PhotoQuota = {
  available: true,
  cutoutMode: 'manual',
  cutoutsPerMonth: 30,
  used,
  resetsOn: '2027-01-01',
};
// `forced` (photo studio 3c): Mondapac forced the Original of the first photo.
const forced: ProductPhoto = {
  ...photo(1, 'removed'),
  studio: {
    state: 'original-used',
    choice: 'original',
    flags: [],
    background: 'removed',
    originalForced: true,
  },
};
const library =
  scenario === 'requested'
    ? [photo(1, 'removed'), photo(2, 'requested'), photo(3, 'kept')]
    : scenario === 'forced'
      ? [forced, photo(2, 'kept'), photo(3, 'kept')]
      : [photo(1, 'removed'), photo(2, 'kept'), photo(3, 'kept')];

globalThis.fetch = () =>
  Promise.resolve(
    new Response(JSON.stringify(scenario === 'requested' ? { images: library } : quota), {
      headers: { 'content-type': 'application/json' },
    }),
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-5xl p-4">
      <PhotosSection
        productId={id(0xb1)}
        csrfToken="csrf"
        library={library}
        quota={quota}
        upgradeUrl="https://www.mondapac.com.au/help/contact?topic=selling"
        imageIds={library.map((item) => item.imageId)}
        onImageIds={() => undefined}
      />
    </main>
  </NextIntlClientProvider>,
);

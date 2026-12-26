import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CATEGORY, IMG, read } from '../../src/catalog/version-review/fixtures.ts';
import type { RevisionImage } from '../../src/catalog/version-review/types.ts';
import { VersionReview } from '../../src/catalog/version-review/version-review.tsx';

// The product version review with the photo studio part of phase 3c (and the copied-photo hint of
// 3e on photos 1 and 3, the Looks fine mark of 3d-2 on photo 4): four photos (studio shown,
// original chosen with warnings, in progress, no studio version), and the Compare dialog. The
// photos are served by run.mjs (`?version=studio` = the studio picture).
const images: RevisionImage[] = [
  {
    imageId: IMG(1),
    position: 1,
    state: 'clean',
    width: 1600,
    height: 1600,
    studio: { state: 'studio', choice: 'studio', flags: [], background: 'removed' },
    // Photo studio 3e: the same picture was seen first on another seller's product.
    copiedFrom: {
      productId: '01990000-0000-7000-8000-0000000000e1',
      imageId: '01990000-0000-7000-8000-0000000000e2',
      productCode: 'P0004812',
    },
  },
  {
    imageId: IMG(3),
    position: 2,
    state: 'clean',
    width: 1200,
    height: 900,
    studio: {
      state: 'original-used',
      choice: 'original',
      flags: ['blurry', 'dark', 'cut-off'],
      background: 'kept',
      // PR 2: a reviewer forced this photo's Original.
      originalForced: true,
    },
  },
  {
    imageId: IMG(4),
    position: 3,
    state: 'clean',
    width: 1600,
    height: 1200,
    studio: { state: 'processing', choice: 'studio', flags: [], background: 'requested' },
    // Photo studio 3e: seen first on a product that was deleted since.
    copiedFrom: {
      productId: '01990000-0000-7000-8000-0000000000e3',
      imageId: '01990000-0000-7000-8000-0000000000e4',
      productCode: null,
    },
  },
  {
    imageId: IMG(5),
    position: 4,
    state: 'clean',
    width: 640,
    height: 480,
    studio: { state: 'unavailable', choice: 'studio', flags: ['small'], background: 'kept' },
    // Photo studio 3d-2: a reviewer marked its warning Looks fine.
    looksFine: true,
  },
];

// The admin's photo actions (PR 2) answer as the API does.
window.fetch = ((input: string, init?: RequestInit) => {
  const sent = () => JSON.parse(init?.body as string) as Record<string, boolean>;
  const body = input.endsWith('/original-forced')
    ? { forced: sent().forced, choice: 'original' }
    : input.endsWith('/looks-fine')
      ? { looksFine: sent().looksFine }
      : { queued: true, settingsVersion: 4 };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

// `?tax`: a product whose tax category differs from its category's (tax PR 1.4).
const differs = new URLSearchParams(location.search).has('tax');
const shownRead = differs
  ? {
      ...read,
      tax: {
        categoryDefault: 'gst_free',
        atSubmit: { taxCategoryCode: 'gst_free' },
        sellerReason: 'This oil is sold as a cosmetic, not as food.',
        differs: true,
      },
    }
  : read;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-[1200px] p-4">
      <VersionReview
        read={{
          ...shownRead,
          revision: { ...read.revision, imageIds: images.map((i) => i.imageId) },
        }}
        images={images}
        categoryNames={{ [CATEGORY(1)]: 'Oils', [CATEGORY(2)]: 'Olive oils' }}
        canDecide
        canTakeDown
        csrfToken="csrf"
        nextHref={null}
      />
    </main>
  </NextIntlClientProvider>,
);

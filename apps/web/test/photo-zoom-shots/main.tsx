import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../review-photos-shots/shots.css';
import { ProductPage } from '../../src/product/product-page.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import type { PhotoSet, ZoomPhoto } from '../../src/storefront/photos.ts';
import { sampleProduct } from '../../src/storefront/sample-product.ts';

// The product page with its lightbox, over the sample store. ?photos=N (the files come from the
// PHOTOS folder of run.mjs, repeated when there are fewer), ?hard=1 for a long name with a special
// price, ?dir=rtl for a right-to-left page.
const q = new URLSearchParams(location.search);
const rtl = q.get('dir') === 'rtl';
const hard = q.has('hard');
const names = (q.get('names') ?? 'a').split(',');
const files = Array.from({ length: Number(q.get('photos') ?? 1) }, (_, i) => ({
  name: names[i % names.length]!,
  i,
}));
const photos = files.map(({ name, i }) => `/photo/${name}/large?${i}`);
// Sizes of the files, as the API sends them: name:width:height.
const shape = new Map(
  (q.get('shapes') ?? '').split(',').map((entry) => {
    const [name, width, height] = entry.split(':');
    return [name, { width: Number(width), height: Number(height) }] as const;
  }),
);
const sets: PhotoSet[] = files.map(({ name }, i) => ({
  largest: photos[i]!,
  srcSet: `${photos[i]} 1600w`,
  sources: [],
  ...(shape.get(name) ?? { width: 1600, height: 1600 }),
}));
const zooms: ZoomPhoto[] = files.map(({ name, i }) => ({
  src: `/photo/${name}/zoom?${i}`,
  sources: [],
}));

document.documentElement.dir = rtl ? 'rtl' : 'ltr';
// The build lowers :dir(rtl) to :lang(...), so a right-to-left run also needs a right-to-left language.
document.documentElement.lang = rtl ? 'fa' : 'en';

const sample = sampleProduct('whole-chicken')!;
const [first, ...rest] = sample.offers;
const offer = hard
  ? {
      ...first,
      price: { amount: 112_650, currency: 'AUD' },
      wasPrice: { amount: 114_800, currency: 'AUD' },
      onSpecial: true,
    }
  : first;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider>
      <main className="page" style={{ padding: 24 }}>
        <ProductPage
          product={{
            ...sample,
            name: hard
              ? 'Extra virgin cold pressed olive oil with lemon and wild thyme, family value pack, 2 x 1.5 L glass bottles'
              : 'Dried red kidney beans, 1 kg',
            offers: [offer, ...rest],
            photos,
            photoThumbs: photos,
            photoSets: sets,
            photoZooms: zooms,
          }}
          category={undefined}
        />
      </main>
    </StoreProvider>
  </NextIntlClientProvider>,
);

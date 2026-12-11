import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import '../../app/globals.css';
import messages from '../../messages/en.json';
import { Gallery } from '../../src/product/gallery.tsx';
import type { PhotoSet, ZoomPhoto } from '../../src/storefront/photos.ts';

// Photo studio 3f screenshots: the product gallery with three photos and its enlarged view.
const names = ['pasta', 'oil', 'flour'];
const photos = names.map((n) => `/photo/${n}/large`);
const sets: PhotoSet[] = photos.map((src) => ({
  largest: src,
  srcSet: `${src} 1600w`,
  width: 1600,
  height: 1600,
  sources: [],
}));
const zooms: ZoomPhoto[] = names.map((n) => ({ src: `/photo/${n}/zoom`, sources: [] }));
const dir = new URLSearchParams(location.search).get('dir') ?? 'ltr';
document.documentElement.dir = dir;
// The build lowers :dir(rtl) to :lang(...), so a right-to-left run also needs a right-to-left language.
document.documentElement.lang = dir === 'rtl' ? 'fa' : 'en';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <main style={{ maxInlineSize: 640, margin: '16px auto', padding: '0 16px' }}>
      <Gallery
        name="Durum wheat spaghetti 500 g"
        category="pantry"
        photos={photos}
        thumbs={photos}
        sets={sets}
        zooms={zooms}
        certifications={[]}
        special={false}
      />
    </main>
  </NextIntlClientProvider>,
);

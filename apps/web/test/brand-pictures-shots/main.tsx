import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import { directionOf } from '../../src/i18n/locale.ts';
import '../../app/globals.css';
import { BrandPage } from '../../src/brands/brand-page.tsx';
import { BrandsPage } from '../../src/brands/brands-page.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { brandImageBuilder } from '../../src/storefront/brands.ts';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import { sampleBrandIndex, sampleBrandPage } from '../../src/storefront/sample-brands.ts';

// The buyer brand pages with brand pictures (brands v2 phase 2): `?s=page` a brand with a logo and a
// header, `?s=plain` the same brand without pictures (monogram, neutral header), `?s=az` the A to Z
// list with logos on some tiles. `?s=focus-left`, `-centre` and `-right` cut the header around a focus
// point; `?s=fa` and `?s=fallback` are a Persian page with a translated text and with the English one
// (brands upgrade PR 3.3; the interface words stay English here). Pictures come from this page's own origin (run.mjs draws them).
const s = new URLSearchParams(location.search).get('s') ?? 'page';
const locale = s === 'fa' || s === 'fallback' ? 'fa' : 'en';
document.documentElement.lang = locale;
document.documentElement.dir = directionOf(locale);
const FOCUS_X: Readonly<Record<string, number>> = { 'focus-left': 0, 'focus-right': 100 };
const images = brandImageBuilder(location.origin, 'AU');
const LOGO = '0190a000-0000-7000-8000-000000000501';
const HEADER = '0190a000-0000-7000-8000-000000000502';
const first = sampleBrandIndex().sections[0]!.brands[0]!;
const sample = sampleBrandPage(first.slug, 1, 12, false)!;
const page =
  s === 'plain'
    ? sample
    : {
        ...sample,
        brand: {
          ...sample.brand,
          logo: { ...images(LOGO, 'logo')!, alt: `${sample.brand.name} logo` },
          header: { ...images(HEADER, 'header')!, focus: { x: FOCUS_X[s] ?? 50, y: 50 } },
          summaryLocale: s === 'fa' ? 'fa' : 'en',
          ...(s === 'fa'
            ? {
                summary: 'Saffron & Co آسیاب ادویهٔ خانوادگی در غرب سیدنی، با ادویه\u200cهای تازه.',
              }
            : {}),
        },
      };
const base = sampleBrandIndex();
const index = {
  ...base,
  sections: base.sections.map((section, n) => ({
    ...section,
    brands: section.brands.map((brand, m) =>
      (n + m) % 2 === 0
        ? { ...brand, logo: { ...images(LOGO, 'logo')!, alt: `${brand.name} logo` } }
        : brand,
    ),
  })),
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={locale} messages={messages}>
    <StoreProvider
      cartSource={SAMPLE_CART_SOURCE}
      initialLiveCart={null}
      photoBase={null}
      departments={{}}
      initialDeliverTo={null}
      deliverGuess={null}
      live={false}
    >
      <div className="page">
        {s === 'az' ? <BrandsPage index={index} /> : <BrandPage page={page} />}
      </div>
    </StoreProvider>
  </NextIntlClientProvider>,
);

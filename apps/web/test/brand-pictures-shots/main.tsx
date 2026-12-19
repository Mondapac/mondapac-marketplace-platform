import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BrandPage } from '../../src/brands/brand-page.tsx';
import { BrandsPage } from '../../src/brands/brands-page.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { brandImageBuilder } from '../../src/storefront/brands.ts';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import { sampleBrandIndex, sampleBrandPage } from '../../src/storefront/sample-brands.ts';

// The buyer brand pages with brand pictures (brands v2 phase 2): `?s=page` a brand with a logo and a
// header, `?s=plain` the same brand without pictures (monogram, neutral header), `?s=az` the A to Z
// list with logos on some tiles. Pictures come from this page's own origin (run.mjs draws them).
const s = new URLSearchParams(location.search).get('s') ?? 'page';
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
          header: images(HEADER, 'header')!,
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
  <NextIntlClientProvider locale="en" messages={messages}>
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

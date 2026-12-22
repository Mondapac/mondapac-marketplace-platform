import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ShowcaseSection } from '../../src/home/showcase-section.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { brandImageBuilder } from '../../src/storefront/brands.ts';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import type { ShowcaseView } from '../../src/storefront/types.ts';

// Brand and category showcases on the buyer home (showcases phase 3 part 2), for screenshots.
// `?s=brand-row | category-row | category-grid`, `&dir=rtl`. Brand logos come from this origin
// (run.mjs draws them); some brands have none (monogram) and some categories no picture (art).
const q = new URLSearchParams(location.search);
const s = q.get('s') ?? 'brand-row';
document.documentElement.dir = q.get('dir') === 'rtl' ? 'rtl' : 'ltr';
const images = brandImageBuilder(location.origin, 'AU');
const LOGO = '0190a000-0000-7000-8000-000000000501';
const names = [
  'Saffron Co',
  'Green Acre',
  'Al Noor',
  'Harvest Table',
  'Blue Gum',
  'Desert Rose',
  'Olive & Co',
  'Sunrise Bakery',
  'Fresh Fields',
  'Mira',
];
const brands = names.map((name, n) => ({
  id: `b${n}`,
  name,
  href: `/brands/b${n}`,
  ...(n % 3 === 1 ? {} : { logo: { ...images(LOGO, 'logo')!, alt: `${name} logo` } }),
}));
const cats = [
  'Fresh meat',
  'Bakery',
  'Dairy',
  'Fruit and vegetables',
  'Pantry',
  'Drinks',
  'Frozen',
  'Sweets',
  'Snacks',
  'Spices',
];
const codes = [
  'meat',
  'bakery',
  'dairy',
  'produce',
  'pantry',
  'drinks',
  'frozen',
  'sweets',
  'snacks',
  'spices',
];
const categories = cats.map((name, n) => ({
  id: `c${n}`,
  name,
  href: `/c/${codes[n]}`,
  code: codes[n]!,
  ...(n % 4 === 1 ? { imageUrl: `/catalog/brand-images/AU/${LOGO}/l256.webp` } : {}),
}));
const base: ShowcaseView = {
  id: 'v',
  content: 'brand',
  layout: 'tile-row',
  title: 'Shop by brand',
  titleKey: 'brands',
  href: '/brands',
  rows: 2,
  colour: { preset: q.get('colour') === 'brand' ? 'brand' : 'plain' },
  compact: false,
  devices: 'all',
  card: { discountBadge: true, timeLeft: true, rating: true, addToCart: true },
  items: [],
  tiles: brands,
};
const view: ShowcaseView =
  s === 'category-row'
    ? {
        ...base,
        content: 'category',
        title: 'Shop by category',
        titleKey: 'categories',
        tiles: categories,
      }
    : s === 'category-grid'
      ? {
          ...base,
          content: 'category',
          layout: 'grid',
          title: 'Shop by category',
          titleKey: 'categories',
          tiles: categories,
        }
      : base;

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
        <ShowcaseSection view={view} />
      </div>
    </StoreProvider>
  </NextIntlClientProvider>,
);

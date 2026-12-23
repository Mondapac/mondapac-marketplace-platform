import { NextIntlClientProvider } from 'next-intl';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BrowsePanel } from '../../src/shell/browse-panel.tsx';
import { Rail } from '../../src/shell/rail.tsx';
import { StoreProvider, useStore } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import type { LeftMenuLink } from '../../src/storefront/left-menu.ts';
import type { Category } from '../../src/storefront/types.ts';

// `?s=published`: an admin's Browse menu and left menu; `?s=default`: neither read (usual ones).
const scenario = new URLSearchParams(location.search).get('s') ?? 'published';
const published = scenario === 'published';

const shortcuts: readonly LeftMenuLink[] = [
  { id: 'a', href: '/offers', icon: 'tag', label: 'Special prices', message: 'browse.specials' },
  { id: 'b', href: '/c/meat', icon: 'meat', label: 'Fresh meat for Eid' },
  {
    id: 'c',
    href: 'https://example.com/recipes',
    icon: null,
    label: 'Recipes blog',
    external: true,
  },
];
const links: readonly LeftMenuLink[] = [
  { id: 'h', href: '/', icon: 'home', label: 'Home', message: 'rail.home' },
  { id: 'o', href: '/offers', icon: 'tag', label: 'Offers', message: 'rail.offers' },
  { id: 's', href: '/sellers', icon: 'store', label: 'Sellers', message: 'rail.sellers' },
  { id: 'w', href: '/sell', icon: 'store', label: 'Sell with us', message: 'rail.sell' },
  { id: 'b', href: '/brands', icon: null, label: 'Brands', message: 'brands.title', more: true },
];
const category = (code: string, name: string): Category =>
  ({ code, name, children: [] }) as unknown as Category;
const categories = [
  category('meat', 'Meat and poultry'),
  category('seafood', 'Seafood'),
  category('bakery', 'Bakery'),
  category('pantry', 'Pantry'),
];

function Open() {
  const { setBrowseOpen } = useStore();
  useEffect(() => setBrowseOpen(true), [setBrowseOpen]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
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
        <BrowsePanel categories={categories} {...(published ? { shortcuts, links } : {})} />
        <div className="body">
          <Rail {...(published ? { links } : {})} />
          <main className="main" style={{ minHeight: 600 }} />
        </div>
        <Open />
      </div>
    </StoreProvider>
  </NextIntlClientProvider>,
);

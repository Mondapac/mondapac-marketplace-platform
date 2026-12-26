// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { Metadata } from 'next';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { COMING_SOON } from '../src/shell/coming-soon.tsx';
import { StoreShell } from '../src/shell/store-shell.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';
import { SAMPLE_DELIVERY_LOCATOR } from '../src/storefront/sample-delivery.ts';
import { SAMPLE_CONTENT } from '../src/storefront/sample-home.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/offers',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
}));

beforeEach(() => {
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

// jsdom gives import.meta.url an http scheme, so paths start from the package root.
const APP = join(process.cwd(), 'app');
const SHELL = join(process.cwd(), 'src', 'shell');

interface RouteModule {
  readonly default: () => ReactNode;
  readonly generateMetadata: () => Promise<Metadata>;
}

type AsyncElement = ReactElement<object, (props: object) => Promise<ReactNode>>;
const isAsyncElement = (node: ReactNode): node is AsyncElement =>
  typeof node === 'object' &&
  node !== null &&
  'type' in node &&
  typeof node.type === 'function' &&
  node.type.constructor.name === 'AsyncFunction';

const PAGES = import.meta.glob<RouteModule>('../app/**/page.tsx');

/** Every page or route handler under app/, as path segments with route groups dropped. */
function appRoutes(dir = APP): string[][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return appRoutes(path);
    if (entry.name !== 'page.tsx' && entry.name !== 'route.ts') return [];
    return [
      relative(APP, dir)
        .split(sep)
        .filter((segment) => segment !== '' && !/^\(.*\)$/.test(segment)),
    ];
  });
}

function routeExists(href: string, routes: string[][]): boolean {
  const parts = href.split(/[?#]/)[0]!.split('/').filter(Boolean);
  return routes.some((route) => {
    const optionalRest = route.at(-1)?.startsWith('[[...');
    const rest = route.at(-1)?.startsWith('[...') || optionalRest;
    const fixed = rest ? route.slice(0, -1) : route;
    if (parts.length < fixed.length || (!rest && parts.length !== fixed.length)) return false;
    if (rest && !optionalRest && parts.length === fixed.length) return false;
    return fixed.every((segment, i) => segment.startsWith('[') || segment === parts[i]);
  });
}

describe('coming soon pages', () => {
  it.each(Object.entries(COMING_SOON))(
    '%s renders its name and is kept out of the index',
    async (route, page) => {
      const load = PAGES[`../app/(shop)${route}/page.tsx`];
      expect(load, `app${route}/page.tsx`).toBeDefined();
      const module = await load!();
      const metadata = await module.generateMetadata();
      const name = messages['coming-soon'].pages[page];
      expect(metadata.title).toEqual({ absolute: `${name} | Mondapac` });
      // Indexing is off in tests, so the root rule wins; with it on the page says noindex, follow
      // (test/seo-metadata.spec.ts).
      expect(metadata.robots).toEqual({ index: false, follow: false });

      // The page returns an async server component (a footer information page wraps the coming
      // soon one while nothing is published); jsdom renders only what they resolve to.
      let body: ReactNode = module.default();
      while (isAsyncElement(body)) body = await body.type(body.props);
      render(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <StoreShell
            content={SAMPLE_CONTENT}
            cartSource={SAMPLE_CART_SOURCE}
            locator={SAMPLE_DELIVERY_LOCATOR}
            deliverTo={null}
            consent={{ personalization: false, analytics: false }}
            signIn={SAMPLE_CHECKOUT.customer}
          >
            {body}
          </StoreShell>
        </NextIntlClientProvider>,
      );
      const main = screen.getByRole('main');
      expect(within(main).getByRole('heading', { level: 1 }).textContent).toBe(name);
      expect(
        within(main).getByRole('link', { name: 'Go to the home page' }).getAttribute('href'),
      ).toBe('/');
      // The Browse products page does not offer a button to itself.
      expect(within(main).queryAllByRole('button', { name: 'Browse products' })).toHaveLength(
        page === 'browse' ? 0 : 1,
      );
    },
  );

  it('has a copy entry for every route and no others', () => {
    expect(Object.keys(messages['coming-soon'].pages).sort()).toEqual(
      Object.values(COMING_SOON).sort(),
    );
  });
});

describe('shell links', () => {
  // The drawer's usual shortcuts and the usual left links are in left-menu.ts (Menus PR 3.3).
  it.each(['footer.tsx', '../storefront/left-menu.ts'])(
    'every internal link in %s has a page',
    (file) => {
      const source = readFileSync(join(SHELL, file), 'utf8');
      const hrefs = [
        ...source.matchAll(/\[\s*'[^']+',\s*'(\/[^']*)'\s*\]/g),
        ...source.matchAll(/href[:=]\s*[{]?\s*['"`](\/[^'"`$]*)['"`]/g),
      ].map((match) => match[1]!);
      // footer.tsx draws only the legal links itself; the rest of the footer comes from the published
      // document and the built-in one, whose links test/footer-page.spec.ts checks against the routes.
      expect(hrefs.length).toBeGreaterThan(file === 'footer.tsx' ? 2 : 3);
      const routes = appRoutes();
      expect(hrefs.filter((href) => !routeExists(href, routes))).toEqual([]);
    },
  );
});

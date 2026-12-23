// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { Footer } from '../src/shell/footer.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import {
  BUILT_IN_FOOTER,
  footerHrefKind,
  footerPageOf,
  type FooterPage,
} from '../src/storefront/footer-page.ts';
import { shellFrom } from '../src/storefront/shell-source.ts';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

const YEAR = new Date().getFullYear();

/** An API answer of `GET storefront/footer`, as the API builds it. */
const answer = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 3,
  language: null,
  trustBar: {
    shown: true,
    items: [
      { id: 'a', icon: 'seal', title: 'Checked', shortTitle: 'Checked', text: 'We check.' },
      { id: 'b', icon: 'truck', title: 'Long title here', shortTitle: 'Short', text: 'Priced.' },
    ],
  },
  about: { text: 'First sentence. Second sentence.' },
  contact: { supportEmail: true, deliveringTo: true, socialLinks: true },
  columns: [
    {
      id: 'shop',
      title: 'Shop',
      links: [
        { id: 'offers', label: 'Offers', href: '/offers', external: false },
        { id: 'blog', label: 'Our blog', href: 'https://blog.example.com/a', external: true },
      ],
    },
    {
      id: 'help',
      title: 'Help',
      links: [{ id: 'h', label: 'Help me', href: '/help', external: false }],
    },
  ],
  bottomBar: { paymentMarks: ['google-pay', 'visa'], backToTop: false },
  ...change,
});

function mount(page: FooterPage | undefined, extra: { supportEmail?: string | null } = {}) {
  const setOpen = vi.fn();
  render(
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
        <Footer area="Brisbane" {...(page === undefined ? {} : { page })} {...extra} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
  return { footer: screen.getByRole('contentinfo'), setOpen };
}

describe('the footer answer', () => {
  it('reads a well formed answer, payment marks in the fixed order', () => {
    const page = footerPageOf(answer());
    expect(page?.trustBar.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(page?.columns.map((column) => column.id)).toEqual(['shop', 'help']);
    expect(page?.bottomBar).toEqual({ paymentMarks: ['visa', 'google-pay'], backToTop: false });
  });

  it('is null for an answer that is not well formed, so the built-in footer shows', () => {
    expect(footerPageOf(null)).toBeNull();
    expect(footerPageOf('x')).toBeNull();
    expect(footerPageOf({})).toBeNull();
    expect(footerPageOf(answer({ about: { text: '<b>x</b>' } }))).toBeNull();
    expect(footerPageOf(answer({ contact: { supportEmail: 'yes' } }))).toBeNull();
    expect(footerPageOf(answer({ about: { text: 'x\u200fy' } }))).toBeNull();
    expect(footerPageOf(answer({ about: { text: '\u200cنان' } }))).toBeNull();
  });

  it('keeps a Persian or Arabic text that writes a half-space inside a word', () => {
    const text = 'خرید\u200cهای تازه از فروشنده\u200cهای محلی، ارسال ۲۴\u200cساعته';
    expect(footerPageOf(answer({ about: { text } }))?.about.text).toBe(text);
  });

  it('leaves out a link that is not a site path or plain https, and a column left with none', () => {
    const bad = [
      'javascript:alert(1)',
      '//evil.example',
      'http://example.com',
      'https://user:pw@example.com',
      'https://example.com:8443',
      '/a b',
      '/a\\b',
      '',
    ];
    for (const href of bad) expect(footerHrefKind(href), href).toBeNull();
    const page = footerPageOf(
      answer({
        columns: [
          { id: 'x', title: 'X', links: bad.map((href, i) => ({ id: `l${i}`, label: 'L', href })) },
          { id: 'y', title: 'Y', links: [{ id: 'ok', label: 'Fine', href: '/offers' }] },
        ],
      }),
    );
    expect(page?.columns.map((column) => column.id)).toEqual(['y']);
  });

  it('is null when every column is unusable, so the built-in footer shows', () => {
    const columns = [
      { id: 'x', title: 'X', links: [{ id: 'l', label: 'L', href: 'javascript:1' }] },
    ];
    expect(footerPageOf(answer({ columns }))).toBeNull();
  });

  it('decides from the address whether a link is outside, whatever the answer says', () => {
    const page = footerPageOf(
      answer({
        columns: [
          {
            id: 'x',
            title: 'X',
            links: [
              { id: 'in', label: 'In', href: '/offers', external: true },
              { id: 'out', label: 'Out', href: 'https://example.com/a', external: false },
            ],
          },
        ],
      }),
    );
    expect(page?.columns[0]?.links.map((link) => link.external)).toEqual([false, true]);
  });

  it('reaches the shell content, and the support email only when plain', () => {
    const ok = <T,>(body: T) => ({ kind: 'ok' as const, body });
    const base = { tree: ok({ categories: [] }), menus: ok({}) };
    const shell = shellFrom({
      ...base,
      footerPage: ok(answer()),
      supportContact: ok({ email: 'help@example.com' }),
    });
    expect(shell.footerPage?.columns).toHaveLength(2);
    expect(shell.supportEmail).toBe('help@example.com');
    const failed = shellFrom({
      ...base,
      footerPage: { kind: 'failed' },
      supportContact: ok({ email: 'not an email' }),
    });
    expect(failed.footerPage).toBeUndefined();
    expect(failed.supportEmail).toBeUndefined();
  });
});

describe('the built-in footer', () => {
  const root = process.cwd();
  const APP = join(root, 'app');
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

  it('links only to pages that exist', () => {
    const routes = appRoutes();
    const hrefs = BUILT_IN_FOOTER.columns.flatMap((column) => column.links.map((l) => l.href));
    expect(hrefs.length).toBeGreaterThan(10);
    expect(hrefs.filter((href) => !routeExists(href, routes))).toEqual([]);
  });

  it('passes its own checks', () => {
    expect(footerPageOf(BUILT_IN_FOOTER)).toEqual(BUILT_IN_FOOTER);
  });

  // The API keeps the list of site pages, with a `live` flag per page, in code. The pages marked live
  // must be real routes, so the two lists never drift: a live page that is a "coming soon" page
  // would show buyers an empty link.
  it('has a real route for every site page the API marks live', () => {
    const source = readFileSync(
      join(root, '..', 'api', 'src', 'modules', 'storefront', 'domain', 'footer.ts'),
      'utf8',
    );
    const entries = [
      ...source.matchAll(/\{ key: '([a-z-]+)', path: '(\/[^']*)', live: (true|false) \}/g),
    ];
    expect(entries.length).toBeGreaterThan(10);
    const routes = appRoutes();
    const live = entries.filter((entry) => entry[3] === 'true').map((entry) => entry[2]!);
    expect(live.length).toBeGreaterThan(5);
    expect(live.filter((path) => !routeExists(path, routes))).toEqual([]);
  });
});

describe('Footer from the document', () => {
  it('draws the trust bar with both titles, the about text in full and in brief', () => {
    const { footer } = mount(footerPageOf(answer())!);
    const bar = within(footer)
      .getAllByRole('listitem')
      .filter((li) => li.closest('.ftrust'));
    expect(bar).toHaveLength(2);
    expect(bar[1]!.querySelector('.tl')?.textContent).toBe('Long title here');
    expect(bar[1]!.querySelector('.ts')?.textContent).toBe('Short');
    // One title when the short one is the same.
    expect(bar[0]!.querySelector('.ts')).toBeNull();
    expect(footer.querySelector('.fd-full')?.textContent).toBe('First sentence. Second sentence.');
    expect(footer.querySelector('.fd-short')?.textContent).toBe('First sentence.');
  });

  it('draws no trust bar when it is off', () => {
    const page = footerPageOf(answer({ trustBar: { shown: false, items: [] } }))!;
    const { footer } = mount(page);
    expect(footer.querySelector('.ftrust')).toBeNull();
  });

  it('opens outside links in a new tab without opener, and site links in the same tab', () => {
    const { footer } = mount(footerPageOf(answer())!);
    const blog = within(footer).getByRole('link', { name: 'Our blog' });
    expect(blog.getAttribute('target')).toBe('_blank');
    expect(blog.getAttribute('rel')).toBe('noopener noreferrer');
    const offers = within(footer).getByRole('link', { name: 'Offers' });
    expect(offers.getAttribute('target')).toBeNull();
    expect(footer.querySelector('.fbody')?.getAttribute('style')).toContain('--fcols: 2');
  });

  it('takes the year from the clock and always draws the legal links', () => {
    const { footer } = mount(footerPageOf(answer())!);
    expect(
      within(footer).getByText(
        (_, el) => el?.tagName === 'SPAN' && el.textContent === `© ${YEAR} Mondapac`,
      ),
    ).toBeTruthy();
    for (const [name, href] of [
      ['Terms', '/terms'],
      ['Privacy', '/privacy'],
      ['Cookies', '/cookies'],
    ] as const) {
      expect(within(footer).getByRole('link', { name }).getAttribute('href')).toBe(href);
    }
  });

  it('takes the support email from the Support contact, else the built-in address', () => {
    const page = footerPageOf(answer())!;
    const first = mount(page, { supportEmail: 'help@example.com' });
    expect(within(first.footer).getByRole('link', { name: 'help@example.com' })).toBeTruthy();
    cleanup();
    const second = mount(page);
    expect(within(second.footer).getByRole('link', { name: messages.footer.email })).toBeTruthy();
  });

  it('hides the contact lines the admin switched off', () => {
    const page = footerPageOf(
      answer({ contact: { supportEmail: false, deliveringTo: false, socialLinks: false } }),
    )!;
    const { footer } = mount(page);
    expect(within(footer).queryByRole('link', { name: messages.footer.email })).toBeNull();
    expect(within(footer).queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('opens the Deliver to window from the delivery line', () => {
    const { footer } = mount(footerPageOf(answer())!);
    expect(footer.textContent).toContain('Delivering to Brisbane');
    fireEvent.click(within(footer).getByRole('button', { name: 'Change' }));
    // The window is the shell's own; here the store's flag is what the button turns on.
    expect(footer.querySelector('.fchange')).toBeTruthy();
  });

  it('draws the chosen payment marks and the back to top button only when on', () => {
    const { footer } = mount(footerPageOf(answer())!);
    const marks = within(footer).getByRole('list', { name: 'Accepted payment methods' });
    expect(
      within(marks)
        .getAllByRole('img')
        .map((img) => img.getAttribute('aria-label')),
    ).toEqual(['Visa', 'Google Pay']);
    expect(within(footer).queryByRole('button', { name: 'Back to top' })).toBeNull();
    cleanup();
    const built = mount(undefined);
    expect(within(built.footer).getByRole('button', { name: 'Back to top' })).toBeTruthy();
    expect(
      within(
        within(built.footer).getByRole('list', { name: 'Accepted payment methods' }),
      ).getAllByRole('img'),
    ).toHaveLength(4);
  });

  it('draws the built-in footer without a document, never an empty one', () => {
    const { footer } = mount(undefined);
    expect(within(footer).getAllByRole('link', { name: 'Help centre' })).not.toHaveLength(0);
    expect(footer.textContent).not.toMatch(/GST|Brisbane's|Stripe/);
  });
});

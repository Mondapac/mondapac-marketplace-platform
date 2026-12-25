// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetReviewsOpen, useAccountNav } from '../src/account/account-nav.ts';
import { clubOf, forgetClub } from '../src/account/club/club-api.ts';
import { ClubPage } from '../src/account/club/club-page.tsx';
import { MyMembership } from '../src/account/club/my-membership.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { forgetUnreadNotices } from '../src/account/notices.tsx';
import { AccountOverview } from '../src/account/overview.tsx';
import { forgetWallet } from '../src/account/wallet-api.ts';
import { previewMessages } from '../src/i18n/messages.ts';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { isSessionPathAllowed } from '../src/storefront/session-relay.ts';
import { loadAccount } from '../src/storefront/source.ts';

// The buyer club card (membership plan v5.2 section 9, build PR 1.3): each state of the card on the
// account home and on /account/club, no trace of it while the club is off, and a level that could
// not be read is never shown as a level.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = url.replace(/^\/api\//, '');
  const { status, body } = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const BRONZE = { key: 'bronze', names: { en: 'Bronze', fa: 'برنز' }, tone: 'bronze' };
const SILVER = { key: 'silver', names: { en: 'Silver', fa: 'نقره‌ای' }, tone: 'silver' };
const GOLD = { key: 'gold', names: { en: 'Gold', fa: 'طلایی' }, tone: 'gold' };

const spend = (have: string, need: string) => ({
  kind: 'spend',
  verdict: Number(have) >= Number(need) ? 'met' : 'not-met',
  have,
  need,
  days: 90,
  minOrder: null,
});
const orders = (have: string, need: string) => ({
  kind: 'orders',
  verdict: Number(have) >= Number(need) ? 'met' : 'not-met',
  have,
  need,
  days: 90,
  minOrder: '3000',
});
const either = (...items: unknown[]) => ({ mode: 'any', verdict: 'not-met', items });
const free = (dollars: number, perMonth?: number) => ({
  key: 'delivery.free',
  value: {
    minimum: { amountMinor: dollars * 100, currency: 'AUD' },
    ...(perMonth === undefined ? {} : { perMonth }),
  },
});

/** A buyer who has bought nothing yet. */
const NEW_BUYER = {
  currency: 'AUD',
  plan: BRONZE,
  source: 'default',
  lastDay: null,
  endsSoon: false,
  movedDownFrom: null,
  next: { plan: SILVER, conditions: either(spend('0', '25000'), orders('0', '5')) },
  keep: null,
  planSpend: null,
  benefits: [free(99)],
};
const ON_THE_WAY = {
  ...NEW_BUYER,
  plan: SILVER,
  source: 'orders',
  lastDay: '2027-03-14',
  next: { plan: GOLD, conditions: either(spend('31800', '50000'), orders('6', '10')) },
  keep: either(spend('31800', '25000'), orders('6', '5')),
  planSpend: '25000',
  benefits: [
    free(89),
    { key: 'delivery.discount', value: { rateBps: 2000, when: 'below-minimum' } },
    {
      key: 'wallet.member-day',
      value: {
        rateBps: 300,
        weekdays: ['WED'],
        perOrder: { amountMinor: 500, currency: 'AUD' },
      },
    },
  ],
};
const TOP = {
  ...ON_THE_WAY,
  plan: GOLD,
  next: null,
  keep: either(spend('12000', '50000'), orders('2', '10')),
  planSpend: '50000',
  benefits: [free(79, 8)],
};

const known = (club: Record<string, unknown>) => ({ status: 200, body: { state: 'known', club } });
const UNKNOWN = { status: 200, body: { state: 'unknown', club: null } };
const OFF = { status: 404, body: { statusCode: 404, code: 'memberships.club-closed' } };
const CLUB = 'GET memberships/me/club';

beforeEach(() => {
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
  };
  forgetCsrfToken();
  forgetReviewsOpen();
  forgetUnreadNotices();
  forgetWallet();
  forgetClub();
  vi.stubGlobal('fetch', fetchMock);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

const sample = await loadAccount();

function draw(page: ReactNode, { locale = 'en', texts = messages, ordered = false } = {}) {
  return render(
    <NextIntlClientProvider locale={locale} messages={texts} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <main>
          <AccountArea source={{ ...sample, live: true, orders: ordered ? sample.orders : [] }}>
            {page}
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
/** Stands for the boundary of Next.js that draws the not found page. */
class Caught extends Component<{ readonly children: ReactNode }, { readonly said?: string }> {
  override state: { readonly said?: string } = {};
  static getDerivedStateFromError = (error: Error) => ({ said: error.message });
  override render() {
    return this.state.said ?? this.props.children;
  }
}
/** The entries of the account menu (the rail, the drawer and the phone menu draw the same list). */
function Menu() {
  return (
    <output>
      {useAccountNav()
        .map(({ key }) => key)
        .join(' ')}
    </output>
  );
}
const drawHome = () =>
  draw(
    <>
      <Menu />
      <AccountOverview />
    </>,
  );
const reads = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === '/api/memberships/me/club').length;
/**
 * The card on the account home, once it is there. The wait looks for its class and the role is
 * checked once after it: a by-role query reads the whole page, too slow to repeat inside a wait.
 */
const card = async () => {
  await waitFor(() => expect(document.querySelector('.club-card') !== null).toBe(true));
  return screen.getByRole('region', { name: 'Mondapac Club' });
};
const say = (region: HTMLElement) =>
  [...region.querySelectorAll('.club-say > *')].map((part) => part.textContent);

describe('the relay', () => {
  it('lets the buyer read only their own card, by GET', () => {
    expect(isSessionPathAllowed('GET', ['memberships', 'me', 'club'])).toBe(true);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(isSessionPathAllowed(method, ['memberships', 'me', 'club'])).toBe(false);
    for (const path of [
      ['memberships', 'a2', 'club'],
      ['memberships', 'me'],
      ['memberships', 'me', 'club', 'a2'],
      ['memberships', 'admin', 'programs'],
    ])
      expect(isSessionPathAllowed('GET', path), path.join('/')).toBe(false);
  });
});

describe('reading the answer', () => {
  it('keeps what the site has words for and leaves out a benefit it does not know', () => {
    const answer = clubOf({
      state: 'known',
      club: {
        ...ON_THE_WAY,
        benefits: [...ON_THE_WAY.benefits, { key: 'something.new', value: { any: 1 } }],
      },
    });
    expect(answer).toMatchObject({ state: 'known', club: { planSpend: 25000 } });
    const benefits = answer?.state === 'known' ? answer.club.benefits : null;
    expect(benefits?.map(({ key }) => key)).toEqual([
      'delivery.free',
      'delivery.discount',
      'wallet.member-day',
    ]);
  });

  it.each([
    ['no plan', { plan: null }],
    ['a bad currency', { currency: 'aud' }],
    ['a last day that is an instant', { lastDay: '2027-03-14T00:00:00Z' }],
    ['an amount that is not a whole number', { planSpend: '250.5' }],
    ['a group of a mode it does not know', { keep: { mode: 'none', items: [] } }],
    ['a benefit without its amount', { benefits: [{ key: 'delivery.free', value: {} }] }],
  ])('refuses %s', (_name, over) => {
    expect(clubOf({ state: 'known', club: { ...ON_THE_WAY, ...over } })).toBeUndefined();
  });

  it('refuses a state it does not know', () => {
    expect(clubOf({ state: 'maybe' })).toBeUndefined();
  });
});

describe('the card, state by state', () => {
  it('a new buyer: what starts the progress, no amounts to chase', async () => {
    answers[CLUB] = known(NEW_BUYER);
    draw(<AccountOverview />);
    const region = await card();
    expect(region.querySelector('.club-badge')?.textContent).toBe('Your level: Bronze');
    expect(say(region)).toEqual(['Your first delivered order starts your progress']);
    expect(within(region).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
    expect(region.querySelector('.club-note')).toBeNull();
  });

  it('a buyer who ordered before is told of the next order, not the first', async () => {
    answers[CLUB] = known(NEW_BUYER);
    draw(<AccountOverview />, { ordered: true });
    expect(say(await card())).toEqual(['Your next delivered order starts your progress']);
  });

  it('on the way: what is missing, the other way, the bar and until when', async () => {
    answers[CLUB] = known(ON_THE_WAY);
    draw(<AccountOverview />);
    const region = await card();
    expect(say(region)).toEqual(['A$182 more to reach Gold', 'or 4 more orders of A$30 or more']);
    const bar = within(region).getByRole('progressbar', { name: 'Your progress' });
    expect(bar.getAttribute('aria-valuetext')).toBe('A$318 of A$500');
    expect(bar.getAttribute('aria-valuenow')).toBe('63');
    expect(region.querySelector('.club-scale')?.textContent).toBe('A$0Silver A$250Gold A$500');
    expect(region.querySelector('.club-note')?.textContent).toBe(
      'A$318 in the last 90 days. Your Silver level is kept until March 14.',
    );
    const lines = [...region.querySelectorAll('.club-benefits > div')].map((row) =>
      [...row.querySelectorAll('dt, b, small')].map((part) => part.textContent),
    );
    expect(lines).toEqual([
      ['Free delivery from each seller', 'over A$89'],
      ['Delivery below that', '20% off'],
      ['Member day, Wednesday', '3% credit', 'Up to A$5 an order'],
    ]);
    expect(within(region).getByRole('link', { name: 'See my benefits' }).getAttribute('href')).toBe(
      '/account/club',
    );
  });

  it('near the end: what keeps the level, and by which day', async () => {
    answers[CLUB] = known({
      ...ON_THE_WAY,
      endsSoon: true,
      keep: either(spend('17000', '25000'), orders('4', '5')),
    });
    draw(<AccountOverview />);
    expect(say(await card())).toEqual([
      'A$80 more by March 14 to keep Silver',
      'or 1 more order of A$30 or more',
    ]);
  });

  it('near the end but already kept: the way to the next level', async () => {
    answers[CLUB] = known({ ...ON_THE_WAY, endsSoon: true });
    draw(<AccountOverview />);
    const region = await card();
    expect(region.textContent).not.toContain('to keep');
    expect(region.textContent).toContain('Silver');
  });

  it('the top level: until when, and what keeps it', async () => {
    answers[CLUB] = known(TOP);
    draw(<AccountOverview />);
    const region = await card();
    expect(say(region)).toEqual([
      'You are Gold until March 14',
      'Keep it with A$380 more or 8 more orders of A$30 or more',
    ]);
    expect(region.textContent).toContain('Up to 8 free deliveries a month');
  });

  it('moved down: the level now and what brings the old one back, without blame', async () => {
    answers[CLUB] = known({ ...ON_THE_WAY, movedDownFrom: GOLD });
    draw(<AccountOverview />);
    expect(say(await card())).toEqual([
      'You are Silver now.',
      'Get Gold back with A$182 more or 4 more orders of A$30 or more',
    ]);
  });

  it('a condition the site has no words for is never guessed', async () => {
    const other = {
      kind: 'other',
      verdict: 'not-met',
      have: null,
      need: null,
      days: null,
      minOrder: null,
    };
    answers[CLUB] = known({
      ...ON_THE_WAY,
      next: {
        plan: GOLD,
        conditions: { ...either(spend('31800', '50000'), other), mode: 'all' },
      },
    });
    draw(<AccountOverview />);
    expect(say(await card())).toEqual(['You are Silver']);
  });
});

describe('a level that could not be worked out', () => {
  it('says so with Try again, never as a level, and then shows the card with the focus on it', async () => {
    answers[CLUB] = UNKNOWN;
    draw(<AccountOverview />);
    const region = await card();
    expect(within(region).getByRole('status').textContent).toBe(
      'We could not check your club benefits.',
    );
    expect(document.querySelector('.club-badge')).toBeNull();
    expect(document.body.textContent).not.toContain('Bronze');
    answers[CLUB] = known(ON_THE_WAY);
    fireEvent.click(within(region).getByRole('button', { name: 'Try again' }));
    await screen.findByText('A$182 more to reach Gold');
    expect(document.activeElement).toBe(await card());
  });

  it('a failed read shows nothing on the home, and Try again on the club page', async () => {
    answers[CLUB] = { status: 503, body: { code: 'memberships.unavailable' } };
    draw(<AccountOverview />);
    await vi.waitFor(() => expect(reads()).toBeGreaterThan(0));
    expect(screen.queryByRole('region', { name: 'Mondapac Club' })).toBeNull();
    cleanup();
    draw(<ClubPage />);
    expect(
      within(await screen.findByRole('region', { name: 'Your level' })).getByRole('button', {
        name: 'Try again',
      }),
    ).toBeTruthy();
  });
});

describe('while the club is off', () => {
  it('leaves no card and no link to it', async () => {
    answers[CLUB] = OFF;
    drawHome();
    await vi.waitFor(() => expect(reads()).toBe(1));
    await screen.findByRole('navigation', { name: 'Shortcuts' });
    expect(document.body.textContent).not.toMatch(/club/i);
    expect(document.querySelector('[href="/account/club"]')).toBeNull();
  });

  it('the club page is the not found page', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers[CLUB] = OFF;
    draw(
      <Caught>
        <ClubPage />
      </Caught>,
    );
    expect(await screen.findByText('NOT_FOUND')).toBeTruthy();
    errors.mockRestore();
  });
});

describe('the menu and the buttons', () => {
  it.each([
    ['on', () => known(ON_THE_WAY)],
    ['off', () => OFF],
  ])('lead to Rewards while the club is %s, from one read of the club', async (_name, answer) => {
    answers[CLUB] = answer();
    drawHome();
    const quick = await screen.findByRole('navigation', { name: 'Shortcuts' });
    const link = await within(quick).findByRole('link', { name: 'Rewards' });
    expect(link.getAttribute('href')).toBe('/account/rewards');
    expect(within(quick).queryByRole('link', { name: 'Mondapac Club' })).toBeNull();
    expect(document.querySelector('output')?.textContent).toContain('orders rewards addresses');
    await vi.waitFor(() => expect(reads()).toBe(1));
  });
});

describe('the My membership module of a plan page', () => {
  /** Stands for the log-in dialog: what is open, and a log-in that worked. */
  function Dialog() {
    const { loginOpen, finishCodeSignIn } = useStore();
    return loginOpen ? (
      <button type="button" onClick={() => void finishCodeSignIn()}>
        dialog
      </button>
    ) : null;
  }
  const place = (texts: { signedOutText?: string; signedInText?: string; title?: string } = {}) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <MyMembership section={{ kind: 'my-membership', ...texts }} />
        <Dialog />
      </StoreProvider>
    </NextIntlClientProvider>
  );
  const SESSION = 'GET identity/customer/session';
  const region = (name = 'Your level') => screen.findByRole('region', { name });

  it('a signed-in buyer: the card under the admin’s own title and line', async () => {
    answers[CLUB] = known(ON_THE_WAY);
    render(place({ title: 'Where you are', signedInText: 'Your level now.' }));
    await screen.findByText('A$182 more to reach Gold');
    const card = await region('Where you are');
    expect(card.textContent).toContain('Your level now.');
    expect(within(card).getByRole('link', { name: 'See my benefits' })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('a buyer with no level yet is not told that the next order is the first', async () => {
    answers[CLUB] = known(NEW_BUYER);
    render(place());
    expect(await screen.findByText('Your next delivered order starts your progress')).toBeTruthy();
  });

  it('signed out: the admin’s text, no read of a level, and the card once logged in', async () => {
    const session = answers[SESSION]!;
    answers[SESSION] = { status: 401, body: {} };
    answers[CLUB] = known(ON_THE_WAY);
    render(place({ signedOutText: 'Join to see your level.' }));
    expect(await screen.findByText('Join to see your level.')).toBeTruthy();
    expect(reads()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Log in or create an account' }));
    answers[SESSION] = session;
    fireEvent.click(await screen.findByRole('button', { name: 'dialog' }));
    // Never an empty place between the log-in and the answer.
    await screen.findByText('Checking your club benefits…');
    await screen.findByText('A$182 more to reach Gold');
    expect(screen.queryByText('Join to see your level.')).toBeNull();
    expect(document.activeElement).toBe(await region());
  });

  it('says that the level could not be read, for a failed read too, with Try again', async () => {
    for (const answer of [UNKNOWN, { status: 503, body: { code: 'memberships.unavailable' } }]) {
      forgetClub();
      answers[CLUB] = answer;
      render(place());
      const retry = await screen.findByRole('button', { name: 'Try again' });
      expect(document.querySelector('.club-badge')).toBeNull();
      answers[CLUB] = known(ON_THE_WAY);
      fireEvent.click(retry);
      await screen.findByText('A$182 more to reach Gold');
      cleanup();
    }
  });

  it('draws nothing for a buyer the club is closed for', async () => {
    answers[CLUB] = OFF;
    render(place());
    await vi.waitFor(() => expect(reads()).toBe(1));
    await vi.waitFor(() => expect(document.querySelector('.club-place')?.innerHTML).toBe(''));
  });

  it('reads as for a signed-out visitor with no JavaScript, and tells nothing before it knows', () => {
    const html = renderToStaticMarkup(place());
    const [said, silent] = html
      .split(/<noscript>|<\/noscript>/u)
      .reduce<[string, string]>(
        ([out, inside], part, index) =>
          index % 2 === 0 ? [out + part, inside] : [out, inside + part],
        ['', ''],
      );
    expect(silent).toContain('Log in or create an account to see your level.');
    expect(silent).toContain('href="/account"');
    expect(said).not.toContain('Log in');
  });
});

describe('the club page', () => {
  it('shows the card, the benefits and how the level is counted with its own numbers', async () => {
    answers[CLUB] = known(ON_THE_WAY);
    draw(<ClubPage />);
    await screen.findByRole('region', { name: 'Your level' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Mondapac Club');
    const benefits = screen.getByRole('region', { name: 'Your benefits' });
    expect(benefits.textContent).toContain('over A$89');
    const rules = within(screen.getByRole('region', { name: 'How your level is counted' }));
    const texts = rules.getAllByRole('listitem').map((item) => item.textContent);
    expect(texts).toHaveLength(4);
    expect(texts[1]).toContain('A$30');
    expect(texts[3]).toContain('last 90 days');
  });

  it('benefits that could not be read are said to be so, not left out', async () => {
    answers[CLUB] = known({ ...ON_THE_WAY, benefits: null });
    draw(<ClubPage />);
    const benefits = await screen.findByRole('region', { name: 'Your benefits' });
    expect(within(benefits).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('Persian and Arabic', () => {
  const draft = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, '../../../scripts/ops-data/translations/draft-fa-ar.json'),
      'utf8',
    ),
  ) as { languages: Record<string, [string, string, string][]> };

  it.each(['fa', 'ar'])('%s: every sentence of the card is translated', async (locale) => {
    const flat = Object.fromEntries(
      draft.languages[locale]!.map(([key, , text]) => [key, text] as const),
    );
    answers[CLUB] = known(ON_THE_WAY);
    draw(<ClubPage />, { locale, texts: previewMessages(flat) as typeof messages });
    const bar = await screen.findByRole('progressbar');
    // The only Latin letters left are the names (Mondapac; the plan's name when it has none here)
    // and the money, each an island of its own.
    const text = [...document.querySelectorAll('.club-card')]
      .map((part) => part.textContent)
      .join(' ')
      .replace(/Mondapac|Silver|Gold|AU?\$/gu, '');
    expect(text).not.toMatch(/[A-Za-z]/u);
    expect(bar.getAttribute('aria-valuetext')).toMatch(/AU?\$/);
    if (locale === 'fa') expect(document.body.textContent).toContain('نقره‌ای');
  });
});

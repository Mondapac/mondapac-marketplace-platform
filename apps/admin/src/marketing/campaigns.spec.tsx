// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import '../../test/confirm-question.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/campaigns',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
// They read by themselves and have their own specs (campaign-links, campaign-emails).
vi.mock('./campaign-links.tsx', () => ({ CampaignLinksSection: () => null }));
vi.mock('./campaign-emails.tsx', () => ({ CampaignEmailsSection: () => null }));

import { callApi } from '../api/client.ts';
import { CampaignCalendar, spanOf } from './campaign-calendar.tsx';
import { campaignProblemOf } from './campaign-commands.ts';
import { emptyCampaign, campaignFormOf } from './campaign-form.ts';
import { CampaignFormPage } from './campaign-form-page.tsx';
import { readableContent, type CampaignContentItem } from './campaign-content.ts';
import { CampaignPage } from './campaign-page.tsx';
import { CampaignsView } from './campaigns-view.tsx';
import { isCampaignId } from './types.ts';
import type {
  CampaignDetail,
  CampaignOptions,
  CampaignPart,
  CampaignRow,
  MarketingCalendar,
} from './types.ts';

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const path = (n: string) => `marketing/admin/campaigns/${id(n)}`;

const row = (n: string, patch: Partial<CampaignRow> = {}): CampaignRow => ({
  id: id(n),
  name: `Campaign ${n}`,
  goal: 'REPEAT_ORDERS',
  kind: 'PLATFORM',
  occasion: { key: 'ramadan', year: 2027 },
  occasionName: 'Ramadan',
  state: 'RUNNING',
  startsAt: '2027-02-07T14:00:00Z',
  endsAt: '2027-03-09T14:00:00Z',
  budgetMinor: '200000',
  spentMinor: '168000',
  budgetLevel: 'NEAR',
  spentCheckedAt: '2027-02-20T01:00:00Z',
  currency: 'AUD',
  zones: [],
  version: 3,
  createdAt: '2026-12-24T00:00:00Z',
  updatedAt: '2026-12-24T00:00:00Z',
  promotionCount: 2,
  ...patch,
});
const ROWS = [
  row('a1', { name: 'Ramadan 2027' }),
  row('a2', { name: 'Eid plan', state: 'DRAFT', budgetMinor: null, spentMinor: '0' }),
  row('a3', { name: 'Autumn', state: 'SCHEDULED', occasion: null, occasionName: null }),
  row('a4', { name: 'Summer', state: 'ENDED' }),
];
const offer = (patch: Partial<NonNullable<CampaignPart['offer']>> = {}) => ({
  name: 'Ramadan 15% off',
  type: 'CART_CODE' as const,
  code: 'RAMADAN15',
  funding: 'PLATFORM' as const,
  status: 'ACTIVE' as const,
  startsAt: '2027-02-07T14:00:00Z',
  endsAt: null,
  testMode: false,
  joinedSellers: 0,
  ...patch,
});
const PARTS: readonly CampaignPart[] = [
  { promotionId: id('b1'), offer: offer(), countedMinor: '168000', issues: [] },
  {
    promotionId: id('b2'),
    offer: offer({
      name: 'Shared week',
      type: 'CO_FUNDED_CAMPAIGN',
      code: null,
      funding: 'CO_FUNDED',
      status: 'PAUSED',
    }),
    countedMinor: '0',
    issues: ['paused', 'no-sellers'],
  },
];
const content = (
  patch: Partial<NonNullable<CampaignContentItem['content']>> = {},
): NonNullable<CampaignContentItem['content']> => ({
  name: 'Ramadan page',
  detail: null,
  status: 'live',
  startsAt: null,
  endsAt: null,
  areas: null,
  ...patch,
});
const SITE: readonly CampaignContentItem[] = [
  {
    kind: 'PAGE',
    id: id('c1'),
    slideId: null,
    state: 'read',
    content: content({ detail: '/l/ramadan' }),
    issues: [],
    hidden: false,
  },
  {
    kind: 'SLIDE',
    id: id('c2'),
    slideId: id('d2'),
    state: 'read',
    content: content({
      name: 'Home hero',
      detail: 'Iftar boxes',
      status: 'pending',
      endsAt: '2027-02-20T14:00:00Z',
    }),
    issues: ['waiting-approval', 'outside-dates'],
    hidden: false,
  },
];
const detail = (patch: Partial<CampaignDetail> = {}): CampaignDetail => ({
  ...row('a1', { name: 'Ramadan 2027' }),
  offers: { state: 'read', count: 2, notReady: 1, items: PARTS },
  content: { notReady: 1, byCampaignDates: false, items: SITE },
  ...patch,
});
const OPTIONS: CampaignOptions = {
  currency: 'AUD',
  timeZone: ZONE,
  budgetStepUpMinor: '200000',
  earlierOccasions: [],
  occasions: [
    {
      key: 'ramadan',
      name: 'Ramadan',
      when: 'Moves each year',
      categories: ['Dates', 'Lamb'],
      leadWeeks: 4,
      suggestedText: 'Ready for Ramadan',
    },
  ],
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;

/** Answers the reads; a command goes to `command`. */
function answers(
  read: (path: string) => unknown,
  command: (method: string, path: string) => Answer = () => ok({ id: id('a1') }),
) {
  call.mockImplementation((method, target) =>
    Promise.resolve(method === 'GET' ? ok(read(String(target))) : command(method, String(target))),
  );
}
const listReads = (target: string): unknown =>
  target.startsWith('lists/')
    ? { items: [] }
    : target.includes('/counts')
      ? { counts: { all: 4, draft: 1, scheduled: 1, running: 1, ended: 1 } }
      : { items: ROWS, total: 4, page: 1, pageSize: 25, paging: 'pages', hasNext: false };
const commands = () =>
  call.mock.calls.filter(([method]) => method !== 'GET').map((args) => args.slice(0, 3));

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <div id="mp-page-actions" />
      {node}
    </NextIntlClientProvider>,
  );
const list = (manager = true) =>
  wrap(
    <CampaignsView
      manager={manager}
      occasions={OPTIONS.occasions}
      csrfToken="csrf-1"
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      zone={ZONE}
    />,
  );
const ALL_CONTENT = { PAGE: true, POPUP: true, SLIDE: true, SHOWCASE: true };
const page = (
  initial = detail(),
  gates = { manage: true, promotions: true, zones: true, results: false, content: ALL_CONTENT },
) => wrap(<CampaignPage initial={initial} gates={gates} csrfToken="csrf-1" zone={ZONE} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => within(screen.getByRole('dialog'));
const menuOf = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
  return items;
};

beforeEach(() => {
  call.mockReset();
  router.push.mockReset();
  window.localStorage.clear();
});
afterEach(cleanup);

it('takes only an id as the id of a campaign', () => {
  expect(isCampaignId(id('a1'))).toBe(true);
  expect(isCampaignId('form-options')).toBe(false);
  expect(isCampaignId(`${id('a1')}/end`)).toBe(false);
});

describe('the Campaigns list', () => {
  it('shows each campaign with its state, occasion, time and budget', async () => {
    answers(listReads);
    list();
    const link = await screen.findByRole('link', { name: 'Ramadan 2027' });
    expect(link.getAttribute('href')).toBe(`/campaigns/${id('a1')}`);
    const first = link.closest('tr')!;
    expect(first.textContent).toContain('Running');
    expect(first.textContent).toContain('More repeat orders');
    expect(first.textContent).toContain('$1,680.00 of $2,000.00');
    expect(within(first).getByRole('progressbar').getAttribute('aria-valuetext')).toMatch(/84%/);
    const draft = screen.getByRole('link', { name: 'Eid plan' }).closest('tr')!;
    expect(draft.textContent).toContain('$0.00 spent, no total limit');
    for (const tab of ['All', 'Draft', 'Scheduled', 'Running', 'Ended']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${tab}`) })).not.toHaveLength(0);
    }
  });

  it.each([
    ['Ramadan 2027', ['View', 'Edit', 'Duplicate', 'End now…']],
    ['Eid plan', ['View', 'Edit', 'Duplicate', 'Schedule…', 'Delete…']],
    ['Autumn', ['View', 'Edit', 'Duplicate', 'Back to draft…']],
    ['Summer', ['View', 'Duplicate']],
  ])('offers %s only what its state allows', async (name, items) => {
    answers(listReads);
    list();
    expect(await menuOf(name)).toEqual(items);
  });

  it('lets a viewer only open a campaign', async () => {
    answers(listReads);
    list(false);
    expect(await menuOf('Eid plan')).toEqual(['View']);
  });

  it('deletes a draft after the question, with the version seen, and reads the list again', async () => {
    answers(listReads);
    list();
    await menuOf('Eid plan');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    expect(dialog().getByText(/Its promotions stay/)).toBeTruthy();
    expect(commands()).toEqual([]);
    const reads = call.mock.calls.length;
    fireEvent.click(dialog().getByRole('button', { name: 'Delete draft' }));
    await waitFor(() =>
      expect(commands()).toEqual([['DELETE', `${path('a2')}?expectedVersion=3`, undefined]]),
    );
    await waitFor(() => expect(call.mock.calls.length).toBeGreaterThan(reads + 1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the page of a campaign', () => {
  it('says which promotion is not ready and why, and that the budget is nearly used', () => {
    page();
    expect(screen.getByText(/80% or more of the campaign budget is used/)).toBeTruthy();
    expect(screen.getByText(/1 promotion is not ready\./)).toBeTruthy();
    const ready = screen.getByRole('link', { name: 'Ramadan 15% off' }).closest('tr')!;
    expect(ready.textContent).toContain('RAMADAN15');
    expect(within(ready).getByText('Ready')).toBeTruthy();
    const shared = screen.getByRole('link', { name: 'Shared week' }).closest('tr')!;
    expect(shared.textContent).toContain('no sellers joined');
    expect(shared.textContent).toContain('It is paused.');
    expect(shared.textContent).toContain('No seller has joined it yet.');
    expect(screen.getByText('Ramadan 2027', { selector: 'dd, dd *' })).toBeTruthy();
  });

  it('says that the promotions were paused once the budget is used up', () => {
    page(detail({ budgetLevel: 'USED_UP', spentMinor: '200500' }));
    expect(screen.getByText('The campaign budget is used up')).toBeTruthy();
    cleanup();
    // An ended campaign has nothing left to do about it.
    page(detail({ budgetLevel: 'USED_UP', state: 'ENDED' }));
    expect(screen.queryByText('The campaign budget is used up')).toBeNull();
  });

  it('shows a viewer no command, and says why the promotions are not shown', () => {
    page(detail({ offers: { state: 'denied', count: 2, notReady: null, items: [] } }), {
      manage: false,
      promotions: false,
      zones: false,
      results: false,
      content: ALL_CONTENT,
    });
    expect(
      screen.getByText(/2 promotions\. You need permission to manage promotions/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /End now|Choose/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Edit|Duplicate/ })).toBeNull();
  });

  it('schedules a draft after saying what a budget with no limit asks for', async () => {
    answers(() => detail({ state: 'SCHEDULED' }));
    page(detail({ state: 'DRAFT', budgetMinor: null, budgetLevel: 'OK' }));
    press('Schedule…');
    expect(dialog().getByText(/no total limit, so a fresh sign-in code/)).toBeTruthy();
    // A promotion and a slide.
    expect(dialog().getByText(/2 items in this campaign are not ready/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('button', { name: 'Schedule campaign' }));
    await waitFor(() =>
      expect(commands()).toEqual([['POST', `${path('a1')}/schedule`, { expectedVersion: 3 }]]),
    );
    expect(await screen.findByRole('button', { name: 'Back to draft…' })).toBeTruthy();
  });

  it('keeps a refusal in the dialog and reads the campaign again when it changed', async () => {
    answers(
      () => detail({ state: 'ENDED' }),
      () => no(409, 'marketing.changed'),
    );
    page();
    press('End now…');
    fireEvent.click(dialog().getByRole('button', { name: 'End campaign' }));
    expect(await dialog().findByText(/changed while you were looking/)).toBeTruthy();
    expect(
      dialog().getByRole('button', { name: 'End campaign' }).hasAttribute('disabled') ||
        dialog().getByRole('button', { name: 'End campaign' }).getAttribute('aria-disabled') ===
          'true',
    ).toBe(true);
    fireEvent.click(dialog().getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'End now…' })).toBeNull());
  });

  it('saves the promotions as a set', async () => {
    answers(
      (target) =>
        target.startsWith('promotions/admin/list')
          ? {
              items: [{ id: id('b3'), ...offer({ name: 'Free delivery', code: null }) }],
              total: 1,
            }
          : detail(),
      () => no(409, 'marketing.promotion-taken'),
    );
    page();
    press('Choose promotions…');
    expect(dialog().getByText('Ramadan 15% off')).toBeTruthy();
    await act(async () => {
      fireEvent.click(dialog().getByRole('button', { name: /Remove .*Shared week/ }));
      await Promise.resolve();
    });
    fireEvent.click(dialog().getByRole('button', { name: 'Save promotions' }));
    expect(await dialog().findByText(/already in another campaign/)).toBeTruthy();
    expect(commands()).toEqual([
      ['PUT', `${path('a1')}/promotions`, { expectedVersion: 3, promotionIds: [id('b1')] }],
    ]);
  });
});

describe('the site content of a campaign', () => {
  // jsdom has no matchMedia; an open dropdown asks it whether to be a sheet. A wide window here.
  beforeEach(() =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
  afterEach(() => vi.unstubAllGlobals());

  it('says what each piece is, where to edit it and what is not ready', () => {
    page();
    const landing = screen.getByRole('link', { name: 'Ramadan page' });
    expect(landing.getAttribute('href')).toBe(`/content/pages/${id('c1')}`);
    expect(landing.closest('tr')!.textContent).toContain('Landing page · /l/ramadan');
    expect(landing.closest('tr')!.textContent).toContain('No dates of its own');
    const slide = screen.getByRole('link', { name: 'Iftar boxes' });
    expect(slide.getAttribute('href')).toBe(`/content/sliders/${id('c2')}`);
    const row = slide.closest('tr')!.textContent;
    expect(row).toContain('Slide in Home hero');
    expect(row).toContain('It waits for approval.');
    expect(row).toContain('Its dates do not cover the whole campaign.');
    expect(row).toContain('Until 21 Feb');
    expect(screen.getByText(/1 item is not ready\./)).toBeTruthy();
    expect(screen.queryByText(/Only popups can be limited/)).toBeNull();
  });

  it('says when buyers do not see a live piece, and calls nothing ready after the end', () => {
    const items: readonly CampaignContentItem[] = [
      { ...SITE[0]!, kind: 'POPUP', content: content({ name: 'Iftar popup' }), hidden: true },
      { ...SITE[1]!, hidden: true },
      { ...SITE[0]! },
    ];
    page(detail({ state: 'ENDED', content: { notReady: 0, byCampaignDates: true, items } }));
    const text = (name: string) => screen.getByRole('link', { name }).closest('tr')!.textContent;
    expect(text('Iftar popup')).toContain('Buyers do not see it now');
    expect(text('Iftar popup')).not.toContain('Ready');
    // It waits for approval: that alone says why nobody sees it.
    expect(text('Iftar boxes')).not.toContain('Buyers do not see it now');
    expect(text('Ramadan page')).not.toContain('Buyers do not see it now');
  });

  it('names what is gone or may not be seen, and says what a local campaign can limit', () => {
    const items: readonly CampaignContentItem[] = [
      { ...SITE[0]!, content: null, issues: ['missing'] },
      { ...SITE[1]!, kind: 'POPUP', slideId: null, state: 'denied', content: null, issues: [] },
    ];
    answers(() => ({ defaultLanguage: 'en', areas: [] }));
    page(
      detail({
        kind: 'LOCAL',
        zones: ['north'],
        content: { notReady: 1, byCampaignDates: false, items },
      }),
    );
    expect(screen.getByText('It can’t be found any more.')).toBeTruthy();
    expect(screen.getByText('You need permission to see this')).toBeTruthy();
    expect(screen.getByText(/Only popups can be limited to delivery areas/)).toBeTruthy();
  });

  it('saves all kinds as one set, and keeps those the admin may not choose', async () => {
    const slide = {
      sliderId: id('c2'),
      sliderName: 'Home hero',
      slideId: id('d3'),
      position: 2,
      words: 'Dates week',
    };
    answers((target) => {
      if (target === 'storefront/admin/sliders/slide-choices') return { items: [slide] };
      if (target.startsWith('marketing/')) return detail();
      return { items: [], total: 0 };
    });
    const readable = readableContent(['storefront.popup.read', 'storefront.slide.read']);
    page(detail(), {
      manage: true,
      promotions: true,
      zones: true,
      results: false,
      content: readable,
    });
    press('Choose site content…');
    expect(dialog().getByText(/permission to choose: Landing pages, Showcases/)).toBeTruthy();
    fireEvent.click(dialog().getByRole('combobox', { name: /Slides/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Dates week/ }));
    fireEvent.click(dialog().getByRole('button', { name: 'Save site content' }));
    await waitFor(() =>
      expect(commands()).toEqual([
        [
          'PUT',
          `${path('a1')}/content`,
          {
            expectedVersion: 3,
            content: [
              { kind: 'PAGE', id: id('c1'), slideId: null },
              { kind: 'SLIDE', id: id('c2'), slideId: id('d2') },
              { kind: 'SLIDE', id: id('c2'), slideId: id('d3') },
            ],
          },
        ],
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers popups that are not archived, by the search of the server', async () => {
    answers((target) =>
      target.startsWith('storefront/admin/popups')
        ? {
            items: [
              { id: id('e1'), internalName: 'Iftar offer', status: 'draft' },
              { id: id('e2'), internalName: 'Old offer', status: 'archived' },
            ],
            total: 2,
          }
        : { items: [], total: 0 },
    );
    page();
    press('Choose site content…');
    fireEvent.click(dialog().getByRole('combobox', { name: /Popups/ }));
    const option = await screen.findByRole('option', { name: /Iftar offer/ });
    expect(option.textContent).toContain('Draft');
    expect(screen.queryByRole('option', { name: /Old offer/ })).toBeNull();
  });

  it('brings a refused save into view and names the item to take out', async () => {
    const scrolled = vi.fn();
    const before = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: Element) {
        scrolled(this.textContent);
      },
    });
    try {
      answers(
        (target) =>
          target.startsWith('storefront/admin/popups')
            ? { items: [{ id: id('e1'), internalName: 'Eid gifts', status: 'live' }], total: 1 }
            : { items: [], total: 0 },
        () => no(400, 'validation.failed', { fields: [{ path: 'content.1', code: 'archived' }] }),
      );
      page();
      press('Choose site content…');
      expect(dialog().getByText('2 of 50 items')).toBeTruthy();
      fireEvent.click(dialog().getByRole('combobox', { name: /Popups/ }));
      fireEvent.click(await screen.findByRole('option', { name: /Eid gifts/ }));
      expect(dialog().getByText('3 of 50 items')).toBeTruthy();
      fireEvent.click(dialog().getByRole('button', { name: 'Save site content' }));
      const text = /“Eid gifts” was archived or can’t be found\. Take it out and save again\./;
      expect(await dialog().findByText(text)).toBeTruthy();
      expect(scrolled).toHaveBeenCalledWith(expect.stringMatching(text));
    } finally {
      if (before === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      else Object.defineProperty(Element.prototype, 'scrollIntoView', before);
    }
  });

  it('says that the dates of the campaign decide, and gives the content of an ended one back', async () => {
    answers(() => detail());
    const dated = { notReady: 1, byCampaignDates: true, items: SITE };
    page(detail({ state: 'ENDED', content: dated }));
    expect(screen.getByText(/show only while a scheduled campaign they are in/)).toBeTruthy();
    press('Take all content out…');
    const text = dialog().getByText(/The 2 items leave the campaign/).textContent;
    expect(text).toContain('shows by its own dates again');
    fireEvent.click(dialog().getByRole('button', { name: 'Take all content out' }));
    await waitFor(() =>
      expect(commands()).toEqual([
        ['PUT', `${path('a1')}/content`, { expectedVersion: 3, content: [] }],
      ]),
    );
    cleanup();
    page(detail({ state: 'ENDED', content: dated }), {
      manage: false,
      promotions: true,
      zones: true,
      results: false,
      content: ALL_CONTENT,
    });
    expect(screen.queryByRole('button', { name: 'Take all content out…' })).toBeNull();
  });

  it('gives no choice to a viewer, without a key to read content, and after the end', () => {
    const gates = {
      manage: true,
      promotions: true,
      zones: true,
      results: false,
      content: ALL_CONTENT,
    };
    for (const [initial, change] of [
      [detail(), { manage: false }],
      [detail(), { content: readableContent([]) }],
      [detail({ state: 'ENDED' }), {}],
    ] as const) {
      page(initial, { ...gates, ...change });
      expect(screen.queryByRole('button', { name: 'Choose site content…' })).toBeNull();
      cleanup();
    }
  });
});

describe('the answers of a refused command', () => {
  it.each([
    [no(0, 'network'), 'network'],
    [no(409, 'marketing.invalid-state'), 'changed'],
    [no(403, 'forbidden'), 'denied'],
    [no(400, 'validation.failed', { fields: [{ path: 'endsAt', code: 'in-past' }] }), 'end-passed'],
    [
      no(400, 'validation.failed', { fields: [{ path: 'promotionIds.0', code: 'owner' }] }),
      'not-usable',
    ],
    [
      no(400, 'validation.failed', { fields: [{ path: 'content.0', code: 'not-found' }] }),
      'content-not-usable',
    ],
    [
      no(400, 'validation.failed', { fields: [{ path: 'zones.1', code: 'not-found' }] }),
      'zones-gone',
    ],
    [no(503, 'marketing.content-unavailable'), 'content-unavailable'],
    [no(500, 'internal'), 'generic'],
  ])('words them by code', ({ failure }, problem) => {
    expect(campaignProblemOf(failure as never)).toBe(problem);
  });
});

describe('the form of a campaign', () => {
  const form = (saved: CampaignDetail | null = null) =>
    wrap(
      <CampaignFormPage
        initial={
          saved === null
            ? emptyCampaign(OPTIONS, '2026-12-24T00:00:00Z')
            : campaignFormOf(saved, OPTIONS)
        }
        saved={saved}
        options={OPTIONS}
        canReadZones
        csrfToken="csrf-1"
      />,
    );
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('names what is missing and sends nothing, then creates a draft and opens it', async () => {
    answers(() => ({}));
    form();
    press('Create draft');
    expect(screen.getByText('Check the marked fields. Nothing was saved.')).toBeTruthy();
    expect(screen.getAllByText('Fill in this field.')).toHaveLength(4);
    expect(commands()).toEqual([]);
    type(/^Name/, 'Ramadan 2027');
    type(/^Occasion/, 'ramadan');
    expect(screen.getByText('Dates, Lamb')).toBeTruthy();
    type(/^Year/, '2027');
    type(/^Starts/, '2027-02-08T00:00');
    type(/^Ends/, '2027-03-10T00:00');
    type(/^Total budget \(AUD\)/, '1500');
    press('Create draft');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/campaigns/${id('a1')}`));
    expect(commands()).toEqual([
      [
        'POST',
        'marketing/admin/campaigns',
        expect.objectContaining({
          name: 'Ramadan 2027',
          occasion: { key: 'ramadan', year: 2027 },
          budgetMinor: '150000',
        }),
      ],
    ]);
  });

  it('locks the type and the start of a running campaign, and says when a code is asked', () => {
    form(detail());
    for (const radio of screen.getAllByRole('radio')) {
      expect((radio as HTMLInputElement).disabled).toBe(true);
    }
    expect(screen.getByLabelText<HTMLInputElement>(/^Starts/).disabled).toBe(true);
    expect(screen.queryByText(/Saving this larger budget/)).toBeNull();
    type(/^Total budget \(AUD\)/, '2500');
    expect(screen.getByText(/Saving this larger budget/)).toBeTruthy();
  });

  it('offers no local campaign to an admin who cannot choose its delivery areas', () => {
    wrap(
      <CampaignFormPage
        initial={emptyCampaign(OPTIONS, '2026-12-24T00:00:00Z')}
        saved={null}
        options={OPTIONS}
        canReadZones={false}
        csrfToken="csrf-1"
      />,
    );
    const local = screen.getByRole<HTMLInputElement>('radio', { name: /^Local campaign/ });
    expect(local.disabled).toBe(true);
    expect(screen.getByText(/You need permission to see sellers to choose them/)).toBeTruthy();
  });

  it('puts what the API found at its field, and offers a reload after a change', async () => {
    let answer = no(400, 'validation.failed', { fields: [{ path: 'endsAt', code: 'in-past' }] });
    answers(
      () => ({}),
      () => answer,
    );
    form(detail());
    press('Save changes');
    expect(await screen.findByText('Choose an end that is still to come.')).toBeTruthy();
    type(/^Ends/, '2027-04-10T00:00');
    expect(screen.queryByText('Choose an end that is still to come.')).toBeNull();
    answer = no(409, 'marketing.changed');
    press('Save changes');
    const reload = await screen.findByRole('link', { name: 'Reload' });
    expect(reload.getAttribute('href')).toBe(`/campaigns/${id('a1')}/edit`);
    expect(commands().at(-1)?.[2]).toMatchObject({ expectedVersion: 3 });
  });
});

describe('the marketing calendar', () => {
  const calendar: MarketingCalendar = {
    from: '2027-01-01',
    to: '2027-12-31',
    timeZone: ZONE,
    campaigns: [row('a1', { name: 'Ramadan offers' })],
    truncated: false,
    occasions: [
      {
        ...OPTIONS.occasions[0]!,
        year: 2027,
        startsOn: '2027-02-08',
        endsOn: '2027-03-09',
        prepareFrom: '2027-01-11',
      },
      {
        ...OPTIONS.occasions[0]!,
        key: 'nowruz',
        name: 'Nowruz',
        year: 2027,
        startsOn: null,
        endsOn: null,
        prepareFrom: null,
      },
    ],
  };
  const show = (manager = true) =>
    wrap(<CampaignCalendar year={2027} initial={calendar} manager={manager} csrfToken="csrf-1" />);

  it('says so when no occasion of the year is left', () => {
    wrap(
      <CampaignCalendar
        year={2026}
        initial={{ ...calendar, occasions: [] }}
        manager
        csrfToken="csrf-1"
      />,
    );
    expect(screen.getByText('No occasions left this year')).toBeTruthy();
  });

  it('places a span in the year of the Market and cuts off what is outside', () => {
    expect(spanOf(2027, 'UTC', '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z')).toEqual({
      left: 0,
      width: 100,
    });
    expect(spanOf(2027, ZONE, '2026-12-01T00:00:00Z', '2026-12-31T14:00:00Z')).toBeNull();
    expect(spanOf(2027, 'UTC', '2026-12-01T00:00:00Z', '2026-12-31T14:00:00Z')).toBeNull();
    expect(spanOf(2027, ZONE, '2026-12-01T00:00:00Z', '2027-01-02T14:00:00Z')?.left).toBe(0);
  });

  it('shows the last day of a campaign, not the midnight after it', () => {
    show();
    const item = screen.getByRole('link', { name: 'Ramadan offers' }).closest('li')!;
    expect(item.textContent).toMatch(/8 Feb 2027 – 9 Mar 2027/);
  });

  it('plans from confirmed days and asks for the others', async () => {
    answers(() => ({
      ...calendar,
      occasions: calendar.occasions.map((one) => ({
        ...one,
        startsOn: '2027-03-20',
        endsOn: '2027-03-21',
        prepareFrom: '2027-02-20',
      })),
    }));
    show();
    expect(
      screen.getByRole('link', { name: 'Plan a campaign Ramadan 2027' }).getAttribute('href'),
    ).toBe('/campaigns/new?occasion=ramadan&year=2027');
    expect(screen.queryByRole('link', { name: /Plan a campaign Nowruz/ })).toBeNull();
    press('Confirm dates… Nowruz 2027');
    fireEvent.click(dialog().getByRole('button', { name: 'Save dates' }));
    expect(dialog().getAllByText('Choose a day.')).toHaveLength(2);
    fireEvent.change(dialog().getByLabelText('First day'), { target: { value: '2027-03-20' } });
    fireEvent.change(dialog().getByLabelText('Last day'), { target: { value: '2027-03-21' } });
    fireEvent.click(dialog().getByRole('button', { name: 'Save dates' }));
    expect(await screen.findByRole('link', { name: 'Plan a campaign Nowruz 2027' })).toBeTruthy();
    expect(commands()).toEqual([
      [
        'PUT',
        'marketing/admin/occasions/nowruz/2027',
        { startsOn: '2027-03-20', endsOn: '2027-03-21' },
      ],
    ]);
  });

  it('keeps a refused day in the dialog', async () => {
    answers(
      () => calendar,
      () => no(400, 'validation.failed', { fields: [{ path: 'startsOn', code: 'other-year' }] }),
    );
    show();
    press('Change dates… Ramadan 2027');
    fireEvent.click(dialog().getByRole('button', { name: 'Save dates' }));
    expect(await dialog().findByText('The first day must be in 2027.')).toBeTruthy();
  });

  it('shows a viewer the year with no command', () => {
    show(false);
    expect(screen.getByText('Nowruz 2027')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: /Plan a campaign|New campaign/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Occasions' }).getAttribute('href')).toBe(
      '/campaigns/occasions?year=2027',
    );
  });
});

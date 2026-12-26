import { LinkButton, PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CampaignCalendar } from '../../src/marketing/campaign-calendar.tsx';
import { CampaignFormPage } from '../../src/marketing/campaign-form-page.tsx';
import { campaignFormOf, fromOccasion } from '../../src/marketing/campaign-form.ts';
import type { CampaignContentItem } from '../../src/marketing/campaign-content.ts';
import { CampaignPage } from '../../src/marketing/campaign-page.tsx';
import { OccasionsPage } from '../../src/marketing/occasions-page.tsx';
import { CampaignsView } from '../../src/marketing/campaigns-view.tsx';
import type { CampaignEmail, CampaignEmails } from '../../src/marketing/email-types.ts';
import type { CampaignLinks } from '../../src/marketing/link-types.ts';
import type { CampaignReport } from '../../src/marketing/report-types.ts';
import { REPORT, RESULTS, withoutFigures } from '../../src/marketing/report.fixture.ts';
import type {
  CampaignDetail,
  CampaignOptions,
  CampaignPart,
  CampaignRow,
  MarketingCalendar,
  MarketOccasions,
} from '../../src/marketing/types.ts';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'list';
const viewer = scenario === 'viewer';
const zone = 'Australia/Brisbane';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const row = (n: number, patch: Partial<CampaignRow>): CampaignRow => ({
  id: id(n),
  name: '',
  goal: 'REPEAT_ORDERS',
  kind: 'PLATFORM',
  occasion: null,
  occasionName: null,
  state: 'SCHEDULED',
  startsAt: '2027-02-07T14:00:00Z',
  endsAt: '2027-03-09T14:00:00Z',
  budgetMinor: '500000',
  spentMinor: '0',
  budgetLevel: 'OK',
  spentCheckedAt: null,
  currency: 'AUD',
  zones: [],
  version: 3,
  createdAt: '2026-12-24T02:00:00Z',
  updatedAt: '2026-12-24T02:00:00Z',
  promotionCount: 0,
  ...patch,
});
const running = row(1, {
  name: 'Ramadan 2027',
  occasion: { key: 'ramadan', year: 2027 },
  occasionName: 'Ramadan',
  state: 'RUNNING',
  spentMinor: '425000',
  budgetLevel: 'NEAR',
  spentCheckedAt: '2027-02-24T01:35:00Z',
  promotionCount: 3,
});
const ROWS: readonly CampaignRow[] = [
  running,
  row(2, {
    name: 'Eid al-Fitr with our sellers',
    kind: 'CO_FUNDED',
    occasion: { key: 'eid-al-fitr', year: 2027 },
    occasionName: 'Eid al-Fitr',
    startsAt: '2027-03-03T14:00:00Z',
    endsAt: '2027-03-12T14:00:00Z',
    promotionCount: 2,
  }),
  row(3, {
    name: 'Spring baskets',
    goal: 'BIGGER_BASKET',
    state: 'DRAFT',
    budgetMinor: null,
    startsAt: '2027-08-31T14:00:00Z',
    endsAt: '2027-09-14T14:00:00Z',
  }),
  row(4, {
    name: 'New in Logan',
    goal: 'NEW_BUYERS',
    kind: 'LOCAL',
    zones: ['logan', 'brisbane-south'],
    state: 'ENDED',
    startsAt: '2027-01-04T14:00:00Z',
    endsAt: '2027-01-18T14:00:00Z',
    budgetMinor: '100000',
    spentMinor: '100400',
    budgetLevel: 'USED_UP',
    spentCheckedAt: '2027-01-19T14:00:00Z',
    promotionCount: 1,
  }),
];
const offer = (patch: Partial<NonNullable<CampaignPart['offer']>>) => ({
  name: '',
  type: 'CART_DISCOUNT' as const,
  code: null,
  funding: 'PLATFORM' as const,
  status: 'ACTIVE' as const,
  startsAt: '2027-02-07T14:00:00Z',
  endsAt: '2027-03-09T14:00:00Z',
  testMode: false,
  joinedSellers: 0,
  ...patch,
});
const PARTS: readonly CampaignPart[] = [
  {
    promotionId: id(11),
    offer: offer({ name: 'Ramadan 15% off', type: 'CART_CODE', code: 'RAMADAN15' }),
    countedMinor: '398000',
    issues: [],
  },
  {
    promotionId: id(12),
    offer: offer({
      name: 'Dates week',
      type: 'CO_FUNDED_CAMPAIGN',
      funding: 'CO_FUNDED',
      status: 'SCHEDULED',
      endsAt: '2027-02-28T14:00:00Z',
    }),
    countedMinor: '0',
    issues: ['outside-dates', 'no-sellers'],
  },
  {
    promotionId: id(13),
    offer: offer({ name: 'Free delivery in the evening', type: 'FREE_SHIPPING', testMode: true }),
    countedMinor: '27000',
    issues: ['test-mode'],
  },
];
const piece = (
  kind: CampaignContentItem['kind'],
  n: number,
  patch: Partial<NonNullable<CampaignContentItem['content']>>,
  issues: CampaignContentItem['issues'] = [],
): CampaignContentItem => ({
  kind,
  id: id(n),
  slideId: kind === 'SLIDE' ? id(n + 100) : null,
  state: 'read',
  content: {
    name: '',
    detail: null,
    status: 'live',
    startsAt: '2027-02-07T14:00:00Z',
    endsAt: '2027-03-09T14:00:00Z',
    areas: null,
    ...patch,
  },
  issues,
  hidden: scenario === 'dates-ended' && kind !== 'PAGE',
});
const SITE: readonly CampaignContentItem[] = [
  piece('PAGE', 21, { name: 'Ramadan 2027', detail: '/l/ramadan', startsAt: null, endsAt: null }),
  piece('POPUP', 22, { name: 'Iftar boxes, 15% off', status: 'pending' }, ['waiting-approval']),
  piece('SLIDE', 23, { name: 'Home hero', detail: 'Everything for your iftar table' }),
  piece(
    'SHOWCASE',
    24,
    { name: 'Dates and dried fruit', endsAt: '2027-02-28T14:00:00Z', status: 'draft' },
    ['not-published', 'outside-dates', 'not-on-page'],
  ),
];
const LOCAL_SITE: readonly CampaignContentItem[] = [
  piece(
    'POPUP',
    25,
    {
      name: 'Now in Logan',
      status: 'scheduled',
      startsAt: '2027-01-04T14:00:00Z',
      endsAt: '2027-01-18T14:00:00Z',
      areas: [],
    },
    ['outside-zones'],
  ),
  { ...piece('SHOWCASE', 26, {}), state: 'denied', content: null },
];
const DRAFT_SITE: readonly CampaignContentItem[] = [
  piece(
    'POPUP',
    28,
    { name: 'Spring baskets', status: 'draft', startsAt: '2027-08-31T14:00:00Z', endsAt: null },
    ['not-published'],
  ),
];
const detail = (
  from: CampaignRow,
  items: readonly CampaignPart[],
  notReady: number,
  site: readonly CampaignContentItem[] = [],
): CampaignDetail => ({
  ...from,
  offers: { state: 'read', count: items.length, notReady, items },
  content: {
    notReady: site.filter((one) => one.issues.length > 0).length,
    byCampaignDates: scenario.startsWith('dates'),
    items: site,
  },
});
const PAGES: Readonly<Record<string, CampaignDetail>> = {
  page: detail(running, PARTS, 2, SITE),
  push: detail(running, PARTS, 2, SITE),
  refused: detail(running, PARTS, 2, SITE),
  dates: detail(running, PARTS, 2, SITE),
  'dates-ended': detail(ROWS[3]!, PARTS.slice(0, 1), 0, SITE.slice(1, 3)),
  'results-off': detail(running, PARTS, 2, SITE),
  'results-few': detail(running, PARTS, 2, SITE),
  'results-none': detail(running, PARTS, 2, SITE),
  'results-failed': detail(running, PARTS, 2, SITE),
  draft: detail(ROWS[2]!, [], 0, DRAFT_SITE),
  local: detail(
    { ...ROWS[3]!, state: 'DRAFT', budgetLevel: 'OK', spentMinor: '0' },
    [],
    0,
    LOCAL_SITE,
  ),
  ended: detail(ROWS[3]!, PARTS.slice(0, 1), 0),
};

const occasion = (key: string, name: string, when: string, leadWeeks: number) => ({
  key,
  name,
  when,
  categories: ['Dates and dried fruit', 'Lamb and beef', 'Bakery'],
  leadWeeks,
  suggestedText: 'Everything for your iftar table, from certified sellers near you.',
});
const RAMADAN = occasion('ramadan', 'Ramadan', 'Moves about 11 days earlier each year', 6);
const OPTIONS: CampaignOptions = {
  currency: 'AUD',
  timeZone: zone,
  budgetStepUpMinor: '200000',
  earlierOccasions: [],
  occasions: [RAMADAN],
};
const RAMADAN_2027 = {
  ...RAMADAN,
  year: 2027,
  startsOn: '2027-02-08',
  endsOn: '2027-03-09',
  prepareFrom: '2026-12-28',
};
const CALENDAR: MarketingCalendar = {
  from: '2027-01-01',
  to: '2027-12-31',
  timeZone: zone,
  truncated: false,
  campaigns: [ROWS[3]!, ROWS[0]!, ROWS[1]!, ROWS[2]!],
  occasions: [
    RAMADAN_2027,
    {
      ...occasion('nowruz', 'Nowruz', 'About 20 March', 4),
      year: 2027,
      startsOn: '2027-03-20',
      endsOn: '2027-04-01',
      prepareFrom: '2027-02-20',
    },
    ...[
      occasion('eid-al-fitr', 'Eid al-Fitr', 'The day after Ramadan ends', 4),
      occasion('eid-al-adha', 'Eid al-Adha', 'About 70 days after Eid al-Fitr', 6),
    ].map((one) => ({ ...one, year: 2027, startsOn: null, endsOn: null, prepareFrom: null })),
  ],
};

const listed = (
  key: string,
  name: string,
  when: string,
  patch: Partial<MarketOccasions['occasions'][number]> = {},
) => ({
  ...occasion(key, name, when, 4),
  shown: true,
  version: 0,
  campaigns: 0,
  startsOn: null,
  endsOn: null,
  ...patch,
});
const OCCASIONS: MarketOccasions = {
  year: 2027,
  occasions: [
    listed('lunar-new-year', 'Lunar New Year', 'Late January or February'),
    listed('ramadan', 'Ramadan and Eid al-Fitr', 'About 11 days earlier each year', {
      campaigns: 1,
      startsOn: '2027-02-08',
      endsOn: '2027-03-09',
    }),
    listed('nowruz', 'Nowruz', 'About 20 March', { campaigns: 1 }),
    listed('diwali', 'Diwali', 'October or November', { shown: false, version: 2 }),
    listed('mothers-day', 'Mother’s Day', 'Second Sunday of May', {
      version: 1,
      startsOn: '2027-05-09',
      endsOn: '2027-05-09',
    }),
  ],
};

const link = (n: number, slug: string, label: string, path: string, opens: number) => ({
  id: id(n),
  slug,
  label,
  path,
  active: n !== 23,
  version: 1,
  createdAt: '2027-01-20T02:00:00Z',
  opens,
});
const LINKS: CampaignLinks = {
  counting: true,
  links: [
    link(21, 'ramadan-bio', 'Instagram bio', '/offers', 1204),
    link(22, 'ramadan-flyer', 'Flyer in Sunnybank shops', '/c/dates-and-dried-fruit', 86),
    link(23, 'ramadan-2027-newsletter', 'Newsletter of January', '/', 0),
  ],
  offersState: 'read',
  partners: [
    {
      id: id(31),
      promotionId: id(14),
      name: 'Brisbane iftar guide',
      version: 1,
      createdAt: '2027-01-20T02:00:00Z',
      inCampaign: true,
      code: 'IFTAR10',
      promotionName: 'Iftar guide 10% off',
      promotionStatus: 'ACTIVE',
    },
    {
      id: id(32),
      promotionId: id(15),
      name: 'Home cook in Logan',
      version: 1,
      createdAt: '2027-01-21T02:00:00Z',
      inCampaign: false,
      code: 'COOK5',
      promotionName: 'Cook 5% off',
      promotionStatus: 'PAUSED',
    },
  ],
};

const NOBODY = {
  sent: 0,
  heldOut: 0,
  weeklyLimit: 0,
  noConsent: 0,
  noAddress: 0,
  failed: 0,
  uncertain: 0,
};
const email = (n: number, subject: string, patch: Partial<CampaignEmail>): CampaignEmail => ({
  id: id(n),
  channel: 'email',
  kind: 'offers',
  texts: {
    en: {
      subject,
      heading: 'Everything for your iftar table',
      paragraphs: [
        'Dates, bread and lamb from certified sellers near you.',
        'Order before noon and it arrives before sunset.',
      ],
      button: 'See the offers',
    },
    fa: {
      subject: 'سفره‌ی افطار شما',
      heading: 'همه چیز برای سفره‌ی افطار',
      paragraphs: ['خرما، نان و گوشت از فروشنده‌های نزدیک شما.'],
      button: 'دیدن پیشنهادها',
    },
  },
  linkId: id(21),
  groupId: null,
  status: 'DRAFT',
  version: 2,
  audience: 2310,
  sampleAt: null,
  sendAt: null,
  startedAt: null,
  finishedAt: null,
  halt: null,
  recipients: NOBODY,
  blockers: [],
  approvable: false,
  ...patch,
});
const EMAILS: CampaignEmails = {
  mode: 'live',
  languages: ['en', 'fa', 'ar'],
  approvalAbove: 1000,
  holdOutBps: 500,
  linkCounting: true,
  pushMode: 'off',
  emails: [
    email(41, 'Ramadan starts on Monday', {
      status: 'SENT',
      audience: 4120,
      sendAt: '2027-02-05T00:00:00Z',
      startedAt: '2027-02-05T00:00:10Z',
      finishedAt: '2027-02-05T01:12:00Z',
      recipients: { ...NOBODY, sent: 3871, heldOut: 206, weeklyLimit: 38, noConsent: 5 },
    }),
    email(42, 'Your iftar table this week', {
      status: 'AWAITING_APPROVAL',
      groupId: id(51),
      sampleAt: '2027-02-23T01:00:00Z',
      sendAt: '2027-02-26T00:00:00Z',
      approvable: true,
    }),
    email(43, 'New sellers for Ramadan', {
      kind: 'news',
      audience: null,
      halt: 'link-changed',
      blockers: ['not-counted', 'no-sample'],
    }),
    email(44, 'Last days for dates', { audience: 640, sampleAt: '2027-02-23T01:00:00Z' }),
  ],
};

/** The same campaign with phone notifications (PR 5.5): `?s=push`. */
const WITH_PUSH: CampaignEmails = {
  ...EMAILS,
  pushMode: 'test',
  emails: [
    ...EMAILS.emails,
    email(45, '', {
      channel: 'push',
      texts: {
        en: { title: 'Fresh dates are in', body: 'Order today and break your fast with them.' },
        fa: { title: 'خرمای تازه رسید', body: 'امروز سفارش دهید و با آن افطار کنید.' },
      },
      audience: 4,
      sampleAt: '2027-02-23T01:00:00Z',
    }),
    email(46, '', {
      channel: 'push',
      texts: { en: { title: 'Ramadan starts on Monday', body: 'See what sellers near you have.' } },
      status: 'AWAITING_APPROVAL',
      approvable: true,
      audience: 1480,
      sendAt: '2027-02-26T00:00:00Z',
      sampleAt: '2027-02-23T01:00:00Z',
    }),
  ],
};

const RESULTS_OF: CampaignReport =
  scenario === 'results-off'
    ? {
        ...REPORT,
        countsLinks: false,
        results: {
          ...RESULTS,
          bySource: { links: 0, partners: 12, discountOnly: 74 },
          figures: { ...RESULTS.figures!, buyers: null },
          sources: [{ kind: 'partner', id: id(31), orders: 12, sales: '96000' }],
        },
        margin: {
          ...REPORT.margin!,
          status: 'withheld',
          reason: 'too-few-orders',
          net: null,
          perOrder: null,
        },
      }
    : scenario === 'results-none'
      ? withoutFigures('not-enough-data', {
          orders: 0,
          leftOut: { cancelled: 0, refunded: 0, waiting: 0 },
          bySource: { links: 0, partners: 0, discountOnly: 0 },
        })
      : scenario === 'results-few'
        ? withoutFigures('not-enough-data', {
            leftOut: { cancelled: 0, refunded: 0, waiting: 1 },
            bySource: { links: null, partners: 0, discountOnly: 0 },
            sources: [{ kind: 'link', id: id(21), orders: null, sales: null }],
          })
        : {
            ...REPORT,
            results: {
              ...RESULTS,
              sources: [
                { kind: 'link', id: id(21), orders: null, sales: null },
                { kind: 'partner', id: id(31), orders: null, sales: null },
              ],
            },
          };

const shown = scenario === 'empty' ? [] : ROWS;
const count = (state: string) => shown.filter((one) => one.state === state).length;
const ANSWERS: Readonly<Record<string, unknown>> = {
  'marketing/admin/campaign-list': {
    items: shown,
    total: shown.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  },
  'marketing/admin/campaign-list/counts': {
    counts: {
      all: shown.length,
      draft: count('DRAFT'),
      scheduled: count('SCHEDULED'),
      running: count('RUNNING'),
      ended: count('ENDED'),
    },
  },
  'lists/admin/saved-filters': { items: [] },
  [`marketing/admin/campaigns/${id(1)}/links`]: { ...LINKS, counting: scenario !== 'results-off' },
  [`reporting/admin/campaigns/${id(1)}`]: RESULTS_OF,
  [`reporting/admin/campaigns/${id(4)}`]: {
    ...RESULTS_OF,
    state: 'ENDED',
    countsLinks: false,
  },
  [`marketing/admin/campaigns/${id(3)}/links`]: { ...LINKS, links: [], partners: [] },
  [`marketing/admin/campaigns/${id(4)}/links`]: { ...LINKS, counting: false },
  [`marketing/admin/campaigns/${id(1)}/emails`]: scenario === 'push' ? WITH_PUSH : EMAILS,
  [`marketing/admin/campaigns/${id(3)}/emails`]: { ...EMAILS, mode: 'off', emails: [] },
  [`marketing/admin/campaigns/${id(4)}/emails`]: { ...EMAILS, emails: EMAILS.emails.slice(0, 1) },
  'customers/admin/groups': {
    items: [{ groupId: id(51), name: 'Two orders or more', archived: false }],
  },
  'storefront/admin/link-pages': {
    items: [
      {
        ref: `landing-page:${id(21)}`,
        kind: 'landing-page',
        key: id(21),
        title: 'Ramadan 2027',
        path: '/l/ramadan',
        live: true,
      },
    ],
    total: 1,
  },
  'storefront/admin/popups': {
    items: [
      { id: id(22), internalName: 'Iftar boxes, 15% off', status: 'pending' },
      { id: id(27), internalName: 'Eid gifts', status: 'live' },
    ],
    total: 2,
  },
  'storefront/admin/sliders/slide-choices': {
    items: ['Everything for your iftar table', 'Free delivery in the evening', null].map(
      (words, index) => ({
        sliderId: id(23),
        sliderName: 'Home hero',
        slideId: id(123 + index),
        position: index + 1,
        words,
      }),
    ),
  },
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  if (init?.method === 'POST') {
    const fields = [{ path: 'slug', code: 'format' }];
    const refusal = { statusCode: 400, code: 'validation.failed', details: { fields } };
    return Promise.resolve(new Response(JSON.stringify(refusal), { status: 400 }));
  }
  if (scenario === 'results-failed' && path.startsWith('reporting/')) {
    const failure = JSON.stringify({ statusCode: 503, code: 'access.unavailable' });
    return Promise.resolve(new Response(failure, { status: 503 }));
  }
  // The popup just added was archived by someone else.
  if (scenario === 'refused' && init?.method === 'PUT') {
    const details = { fields: [{ path: 'content.2', code: 'archived' }] };
    const failure = { code: 'validation.failed', details };
    return Promise.resolve(
      new Response(JSON.stringify(failure), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }
  return Promise.resolve(
    new Response(JSON.stringify(ANSWERS[path] ?? { items: [], total: 0 }), {
      headers: { 'content-type': 'application/json' },
    }),
  );
};

function content() {
  const page = PAGES[scenario];
  if (page !== undefined) {
    return (
      <CampaignPage
        initial={page}
        gates={{
          manage: true,
          promotions: true,
          zones: false,
          results: true,
          content: { PAGE: scenario !== 'local', POPUP: true, SLIDE: true, SHOWCASE: true },
        }}
        csrfToken="tok"
        siteOrigin="https://www.example.test"
        zone={zone}
      />
    );
  }
  if (scenario === 'occasions') {
    return <OccasionsPage year={2027} initial={OCCASIONS} manager csrfToken="tok" />;
  }
  if (scenario === 'calendar') {
    return <CampaignCalendar year={2027} initial={CALENDAR} manager csrfToken="tok" />;
  }
  if (scenario === 'form' || scenario === 'edit') {
    const saved = scenario === 'edit' ? PAGES.page! : null;
    return (
      <CampaignFormPage
        initial={
          saved === null
            ? fromOccasion(OPTIONS, RAMADAN_2027, '2026-12-24T00:00:00Z')
            : campaignFormOf(saved, OPTIONS)
        }
        saved={saved}
        options={OPTIONS}
        canReadZones
        csrfToken="tok"
      />
    );
  }
  return (
    <>
      <PageHeader
        title="Campaigns"
        className="mb-4"
        actions={
          <>
            <LinkButton variant="secondary" href="#calendar">
              Calendar
            </LinkButton>
            {viewer ? null : <LinkButton href="#new">New campaign</LinkButton>}
          </>
        }
      />
      <CampaignsView
        manager={!viewer}
        occasions={OPTIONS.occasions}
        csrfToken="tok"
        paging="pages"
        accountId="a"
        marketId="AU"
        zone={zone}
      />
    </>
  );
}
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={zone}>
    <main className="mx-auto max-w-7xl p-4">{content()}</main>
  </NextIntlClientProvider>,
);

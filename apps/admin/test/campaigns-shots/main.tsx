import { LinkButton, PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CampaignCalendar } from '../../src/marketing/campaign-calendar.tsx';
import { CampaignFormPage } from '../../src/marketing/campaign-form-page.tsx';
import { campaignFormOf, fromOccasion } from '../../src/marketing/campaign-form.ts';
import { CampaignPage } from '../../src/marketing/campaign-page.tsx';
import { CampaignsView } from '../../src/marketing/campaigns-view.tsx';
import type { CampaignLinks } from '../../src/marketing/link-types.ts';
import type {
  CampaignDetail,
  CampaignOptions,
  CampaignPart,
  CampaignRow,
  MarketingCalendar,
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
const detail = (
  from: CampaignRow,
  items: readonly CampaignPart[],
  notReady: number,
): CampaignDetail => ({
  ...from,
  offers: { state: 'read', count: items.length, notReady, items },
});
const PAGES: Readonly<Record<string, CampaignDetail>> = {
  page: detail(running, PARTS, 2),
  draft: detail(ROWS[2]!, [], 0),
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
  [`marketing/admin/campaigns/${id(1)}/links`]: LINKS,
  [`marketing/admin/campaigns/${id(3)}/links`]: { ...LINKS, links: [], partners: [] },
  [`marketing/admin/campaigns/${id(4)}/links`]: { ...LINKS, counting: false },
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  if (init?.method === 'POST') {
    const fields = [{ path: 'slug', code: 'format' }];
    const refusal = { statusCode: 400, code: 'validation.failed', details: { fields } };
    return Promise.resolve(new Response(JSON.stringify(refusal), { status: 400 }));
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
        gates={{ manage: true, promotions: true, zones: false }}
        csrfToken="tok"
        siteOrigin="https://www.example.test"
        zone={zone}
      />
    );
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

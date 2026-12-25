import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CustomerGroups } from '../../src/customers/customer-groups.tsx';
import { GroupPage } from '../../src/customers/group-page.tsx';
import type { GroupRule } from '../../src/customers/group-rule.ts';
import type { CustomerGroup } from '../../src/customers/groups-types.ts';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'list';
const zone = 'Australia/Brisbane';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const rule = (patch: Partial<GroupRule>): GroupRule => ({
  v: 1,
  orders: null,
  recentOrders: null,
  lastOrder: null,
  areas: null,
  categories: null,
  ...patch,
});
const group = (n: number, patch: Partial<CustomerGroup>): CustomerGroup => ({
  groupId: id(n),
  name: '',
  description: null,
  kind: 'rule',
  rule: null,
  archived: false,
  archivedAt: null,
  memberCount: 0,
  createdByAccountId: 'a',
  createdAt: '2026-12-20T02:00:00Z',
  updatedAt: '2026-12-20T02:00:00Z',
  version: 1,
  ...patch,
});
const LOGAN = group(1, {
  name: 'Logan bakery regulars',
  description: 'For the January bakery offer',
  memberCount: 128,
  rule: rule({
    recentOrders: { min: 3, days: 90 },
    areas: { codes: ['logan', 'brisbane-south'], days: 180 },
    categories: { ids: [id(31)], days: 180 },
  }),
});
const GROUPS = [
  LOGAN,
  group(2, {
    name: 'Newcomers',
    memberCount: 1042,
    rule: rule({ orders: { min: null, max: 0 } }),
  }),
  group(3, {
    name: 'Leaving',
    description: 'No order for 60 days',
    memberCount: 317,
    rule: rule({ lastOrder: { olderThanDays: 60, withinDays: null } }),
  }),
  group(4, { name: 'Launch testers', kind: 'manual', memberCount: 24 }),
];
const area = (code: string, name: string) => ({
  code,
  names: { en: { name } },
  region: 'Greater Brisbane',
  deliveryEnabled: true,
});
const ANSWERS: Readonly<Record<string, unknown>> = {
  'customers/admin/groups': { items: GROUPS },
  'customers/admin/groups/preview': { count: 128, liveSegmentUse: 'some' },
  [`customers/admin/groups/${id(1)}`]: LOGAN,
  'customers/admin/list': {
    items: [],
    counts: {
      all: 0,
      new: 0,
      active: 0,
      inactive: 0,
      'never-ordered': 0,
      disabled: 0,
      'pending-deletion': 0,
    },
    paging: { total: 0, page: 1, pageSize: 25, maxRows: 10_000 },
    nextCursor: null,
  },
  'sellers/admin/service-areas': {
    defaultLanguage: 'en',
    areas: [area('logan', 'Logan'), area('brisbane-south', 'Brisbane South')],
  },
  'catalog/categories': {
    categories: [
      { id: id(31), parentId: null, name: 'Bakery', slug: 'bakery', inMenu: true },
      { id: id(32), parentId: null, name: 'Lamb and beef', slug: 'lamb-beef', inMenu: true },
    ],
  },
};
globalThis.fetch = (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  const answer = ANSWERS[path];
  return Promise.resolve(
    new Response(JSON.stringify(answer ?? { code: 'unknown' }), {
      status: answer === undefined ? 404 : 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
};

const keys = ['customers.customers.view', 'customers.groups.manage', 'sellers.seller.view'];
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={zone}>
    <StepUpProvider>
      <main className="mx-auto max-w-7xl p-4">
        {scenario === 'page' ? (
          <GroupPage
            groupId={id(1)}
            accountId="a"
            marketId="AU"
            zone={zone}
            paging="pages"
            permissionKeys={keys}
            csrfToken="tok"
          />
        ) : (
          <CustomerGroups permissionKeys={keys} csrfToken="tok" zone={zone} />
        )}
      </main>
    </StepUpProvider>
  </NextIntlClientProvider>,
);

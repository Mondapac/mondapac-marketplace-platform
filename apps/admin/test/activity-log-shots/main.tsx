import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ActivityView } from '../../src/activity-log/activity-view.tsx';
import type { ActivityEntry, ActivityRow } from '../../src/activity-log/types.ts';

const query = new URLSearchParams(location.search);
const id = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const [SARA, TOM, SHOP] = [id(1), id(2), id(3)];
const staff = (who: string, name: string) => ({ kind: 'staff', id: who, name }) as const;
const row = (n: number, over: Partial<ActivityRow>): ActivityRow => ({
  id: id(100 + n),
  occurredAt: ago(n * 37),
  actor: staff(SARA, 'Sara Ahmadi'),
  actingAs: false,
  action: 'commission-payouts.seller-rate.set',
  module: 'commission-payouts',
  area: 'money',
  kind: 'change',
  target: { type: 'sellers.seller', id: SHOP, name: 'Green Valley Foods' },
  request: `request-${n}`,
  fields: ['rateBps', 'reasonGiven'],
  ...over,
});
const rows = [
  row(1, {
    action: 'wallet.limit.approved',
    fields: ['setting', 'amount'],
    target: { type: 'wallet.limit-version', id: id(9), name: null },
  }),
  row(2, {
    actor: staff(TOM, 'Tom Reed'),
    action: 'identity.role.updated',
    module: 'identity',
    area: 'access',
    target: { type: 'identity.role', id: id(5), name: null },
    fields: ['permissions'],
  }),
  row(3, {
    actor: { kind: 'system', id: null, name: null },
    action: 'ordering.refund.settled',
    module: 'ordering',
    area: 'orders',
    target: { type: 'ordering.order', id: id(6), name: 'MP-4F7K-22QX' },
    fields: ['state'],
  }),
  row(4, {
    actor: { kind: 'account', id: id(7), name: null },
    action: 'sellers.minimum-order.changed',
    module: 'sellers',
    area: 'sellers',
    fields: ['minimumMinor', 'scope', 'status', 'reasonCode', 'note'],
  }),
  row(5, {
    actor: { kind: 'anonymous', id: null, name: null },
    action: 'identity.sign-in.refused',
    module: 'identity',
    area: 'access',
    kind: 'refusal',
    target: { type: 'identity.account', id: id(8), name: null },
    fields: [],
  }),
  row(6, {
    action: 'sellers.seller-activity.exported',
    module: 'sellers',
    area: 'sellers',
    kind: 'export',
    fields: ['rows', 'format'],
  }),
  row(7, {
    action: 'settings.list-paging.changed',
    module: 'settings',
    area: 'settings',
    target: { type: 'settings.market-setting', id: 'list-paging', name: null },
    fields: ['mode'],
  }),
];
const side = (value: unknown) =>
  value === undefined ? ({ state: 'absent' } as const) : ({ state: 'value', value } as const);
const field = (name: string, kind: string, before: unknown, after: unknown) => ({
  name,
  kind,
  changed: true,
  before: side(before),
  after: side(after),
});
const entry: ActivityEntry = {
  ...rows[0]!,
  target: { type: 'sellers.seller', id: SHOP, name: 'Green Valley Foods' },
  fields: [
    field('setting', 'enumOf(balance-cap)', undefined, 'balance-cap'),
    field('amount', 'integer', 50_000, 75_000),
    field('rateBps', 'integer', 1200, 1000),
    field('startsAt', 'optional(instant)', null, '2026-12-31T03:00:00Z'),
    { ...field('budget', 'money', undefined, undefined), after: { state: 'withheld' } },
    field('reasonGiven', 'boolean', undefined, true),
  ],
  twoStep: true,
  seal: { epoch: 1, number: 48_213, sealedAt: ago(1) },
  sameRequest: 2,
  currency: 'AUD',
};
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  const answer = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (path === 'security/admin/audit-log')
    return answer({
      items: rows,
      total: 10_000,
      totalCapped: true,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: true,
      next: null,
    });
  if (path === 'security/admin/audit-log/filters')
    return answer({
      modules: ['commission-payouts', 'identity', 'ordering', 'sellers', 'wallet'],
      areas: ['access', 'money', 'orders', 'sellers', 'settings'],
      actions: rows,
      targetTypes: ['sellers.seller', 'identity.role', 'ordering.order'],
    });
  if (path.endsWith(id(404))) return answer({ code: 'security.audit-entry-not-found' }, 404);
  if (path.startsWith('security/admin/audit-log/')) return answer(entry);
  if (path === 'sellers/admin/list/query' || path.startsWith('sellers/'))
    return answer({
      items: [
        {
          sellerId: SHOP,
          storeName: 'Green Valley Foods',
          slug: 'green-valley',
          status: 'approved',
        },
      ],
      total: 1,
      hasNext: false,
    });
  if (path.startsWith('lists/')) return answer({ items: [], canShare: true });
  return answer({}, 404);
}) as typeof window.fetch;

if (query.get('dir') === 'rtl') document.documentElement.dir = 'rtl';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-[1200px] p-4 sm:p-6">
      <PageHeader title="Activity" className="mb-4" />
      <ActivityView
        search={location.search.slice(1)}
        permissionKeys={[
          'security.audit-log.view',
          'security.audit-log.export',
          'sellers.seller.view',
        ]}
        people={[
          { id: SARA, name: 'Sara Ahmadi' },
          { id: TOM, name: 'Tom Reed' },
        ]}
        canPickSellers
        zone="Australia/Brisbane"
        paging="pages"
        accountId="a"
        marketId="AU"
        csrfToken="t"
      />
    </main>
  </NextIntlClientProvider>,
);

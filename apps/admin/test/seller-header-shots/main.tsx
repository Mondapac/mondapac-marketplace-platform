import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { Tabs } from '@mondapac/ui';
import { CommissionRateCard } from '../../src/commission/rate-card.tsx';
import { OverviewTab } from '../../src/sellers/overview/overview-tab.tsx';
import { SellerEditForm } from '../../src/sellers/seller-edit-form.tsx';
import { SellerHeader } from '../../src/sellers/seller-header.tsx';

const scenario = new URLSearchParams(window.location.search).get('s') ?? 'approved';
const SELLER = '0190a000-0000-7000-8000-000000000001';
const suspended = scenario === 'suspended';
const pending = scenario === 'pending';
const rejected = scenario === 'rejected';
// scenario `tab-<name>`: that tab open with a card of it; `tab-money` is also the one with the save bar.
const tab = scenario.startsWith('tab-overview')
  ? 'overview'
  : scenario.startsWith('tab-')
    ? scenario.slice(4)
    : pending
      ? 'business'
      : 'selling';
const days = [82, 80, 78, 75, 74, 70, 66, 62, 60, 58].map((score, i) => ({
  day: `2026-10-${String(12 + i).padStart(2, '0')}`,
  kind: 'scored' as const,
  score,
}));
const health = {
  sellerId: SELLER,
  trend: days,
  current: {
    day: '2026-11-10',
    kind: 'scored' as const,
    band: 'at-risk' as const,
    score: 58,
    lowestMetric: 'late-ready',
    formulaVersion: '1',
    computedAt: '2026-11-11T02:00:00Z',
    orders: 40,
    metrics: [
      { metric: 'late-ready', kind: 'scored' as const, band: 'at-risk' as const, score: 58 },
      { metric: 'customer-rating', kind: 'scored' as const, band: 'healthy' as const, score: 92 },
    ],
  },
};
const overviewData = {
  health,
  money: { currency: 'AUD', sales: '1842000', commission: '147400' },
  terms: {
    sellerId: SELLER,
    source: 'market' as const,
    effective: {
      weekdays: ['MON', 'THU'],
      localTime: '10:00',
      holdDaysCarrier: 7,
      holdDaysSellerClick: 14,
      minimumMinor: '1000',
      approvalMode: 'AUTO',
      firstPayoutManual: false,
    },
    override: null,
    version: null,
  },
  activeHolds: 1,
  rate: { sellerId: SELLER, rateBps: 800, source: 'seller' as const, marketRateBps: 1000 },
  rating: {
    sellerId: SELLER,
    count: 31,
    minimumCount: 10,
    meetsMinimum: true,
    averageTimes100: 460,
  },
  ordersTotal: 128,
  plan: 'Basic',
  trusted: true,
  aiOn: false,
  blogOn: true,
};
window.fetch = () => Promise.resolve(new Response('{}', { status: 200 }));
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="flex flex-col gap-6 bg-canvas p-4 text-fg sm:p-8">
      <SellerHeader
        sellerId={SELLER}
        storeName="Cedar Lane Halal Meats"
        accessLabel={
          rejected
            ? 'Not approved'
            : suspended
              ? 'Suspended'
              : pending
                ? 'Under review'
                : 'Approved'
        }
        accessTone={suspended || rejected ? 'critical' : pending ? 'attention' : 'success'}
        access={rejected ? 'rejected' : suspended ? 'suspended' : pending ? 'pending' : 'approved'}
        storeUrl="https://shop.example.test/s/cedar-lane"
        canSeeOrders
        canSuspend
        canAllowReapply={rejected}
        canResetOwner
        canRecalculate
        csrfToken="csrf"
      />
      <Tabs
        label="Seller sections"
        activeId={tab}
        items={[
          ['overview', 'Overview'],
          ['business', 'Business details'],
          ['selling', 'Selling & delivery'],
          ['money', 'Money'],
          ['plan', 'Plan & features'],
        ].map(([id, label]) => ({ id: id!, label: label!, href: `/sellers/${SELLER}?tab=${id}` }))}
      />
      {tab === 'overview' ? (
        <OverviewTab
          sellerId={SELLER}
          access="approved"
          progress={{
            sellerId: SELLER,
            status: 'approved',
            storeName: 'Cedar Lane Halal Meats',
            slug: 'cedar-lane',
            origin: 'self',
            owner: { displayName: 'Sara Khan', email: 's***@g***.com' },
            serviceAreaCode: 'bne',
            serviceAreaName: 'Greater Brisbane',
            outsideServiceArea: false,
            timezone: 'Australia/Brisbane',
            missing: [],
            steps: [],
            submitted: scenario !== 'tab-overview-limited',
            createdAt: '2026-11-28T00:00:00Z',
            lastChangedAt: '2026-12-01T00:00:00Z',
          }}
          data={
            scenario === 'tab-overview-limited'
              ? {
                  ...overviewData,
                  health: null,
                  money: null,
                  terms: null,
                  activeHolds: null,
                  rate: null,
                }
              : scenario === 'tab-overview-new'
                ? {
                    ...overviewData,
                    health: {
                      sellerId: SELLER,
                      trend: [],
                      current: {
                        ...health.current,
                        kind: 'new',
                        band: null,
                        score: null,
                        metrics: [],
                      },
                    },
                  }
                : overviewData
          }
          keys={[
            'sellers.seller.view',
            'ordering.order.view',
            'customers.customers.view',
            'commission-payouts.dispute.view',
          ]}
          storeUrl="https://shop.example.test/s/cedar-lane"
        />
      ) : null}
      {tab === 'money' ? (
        <SellerEditForm order={['commission-rate']} page="Seller">
          <CommissionRateCard
            initial={{ sellerId: SELLER, rateBps: 800, source: 'seller', marketRateBps: 1000 }}
            canEdit
            csrfToken="csrf"
          />
        </SellerEditForm>
      ) : null}
    </main>
  </NextIntlClientProvider>,
);

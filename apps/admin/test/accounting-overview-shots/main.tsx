import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AccountingOverview } from '../../src/accounting/overview.tsx';
import {
  MONEY_QUEUES,
  OVERVIEW_PERMISSIONS,
  type OverviewSources,
} from '../../src/accounting/types.ts';

const NOW = '2026-12-30T03:00:00.000Z';
const aud = (amountMinor: number) => ({ amountMinor: String(amountMinor), currency: 'AUD' });
const ok = <T,>(value: T) => ({ kind: 'ok', value }) as const;
const ERROR = { kind: 'error' } as const;
const owed = {
  countedAt: NOW,
  total: aud(1_284_050_75),
  ready: aud(412_300_10),
  waiting: aud(655_120_45),
  inPayouts: aud(120_430_20),
  held: aud(81_200_00),
  blocked: aud(15_000_00),
  sellersOwe: aud(1_240_50),
  notScheduled: aud(86_00),
  nextRun: { at: '2026-12-30T21:00:00Z', day: '2026-12-31', needed: aud(498_730_30) },
};
const queue = (key: string, n: number) => ({
  key,
  level: key === 'commission-payouts.disputes-due' ? 'critical' : 'today',
  status: n === 7 ? 'error' : 'ok',
  count: n === 1 ? 1 : n * 3 + 2,
  overdue: n === 2 ? 3 : 0,
  oldestAt: '2026-12-29T22:00:00Z',
  limitMinutes: 1440,
  countedAt: NOW,
});
const full: OverviewSources = {
  queues: ok({ panel: 'admin', generatedAt: NOW, queues: MONEY_QUEUES.map(queue) }),
  owed: ok(owed),
  nextRun: ok({
    owed,
    funding: {
      check: {
        checkedAt: '2026-12-30T02:50:00Z',
        current: true,
        outcome: 'enough',
        available: aud(431_000_00),
        pending: aud(92_400_00),
        needed: aud(0),
        waiting: aud(0),
        waitingCount: 0,
        missing: null,
        aboveLimit: null,
      },
    },
  }),
  credit: ok({
    ...{ currency: 'AUD', owed: '1893050', expiresSoon: '0', waiting: '0', waitingCount: 0 },
  }),
  disputes: ok({ count: 4, amounts: [aud(612_40)] }),
};
const quiet: OverviewSources = {
  ...full,
  queues: ok({ panel: 'admin', generatedAt: NOW, queues: [] }),
  owed: ok({ ...owed, sellersOwe: aud(0), notScheduled: aud(0) }),
  nextRun: ok({ owed, funding: { check: null } }),
};
const never = new Promise<never>(() => undefined);
const all = (value: typeof ERROR | typeof never): OverviewSources => ({
  ...{ queues: value, owed: value, nextRun: value, credit: value, disputes: value },
});
const views: Record<string, OverviewSources> = {
  full,
  quiet,
  failed: all(ERROR),
  loading: all(never),
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages.accounting.title}</h1>
      <AccountingOverview
        sources={views[location.hash.slice(1)] ?? full}
        permissionKeys={OVERVIEW_PERMISSIONS}
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);

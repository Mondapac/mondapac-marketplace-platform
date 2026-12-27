import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { TaxRegistrationCard } from '../../src/sellers/tax-registration-card.tsx';
import type { TaxPeriod, TaxRegistration } from '../../src/sellers/tax-registration-types.ts';
import { PanelZoneProvider } from '../../src/shared/panel-zone.tsx';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';

// A throwaway page. `?v=` picks the state and `?read` the role that may only look.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ZONE = 'Australia/Brisbane';
const period = (n: number, over: Partial<TaxPeriod> = {}): TaxPeriod => ({
  id: id(n),
  registered: false,
  from: '2026-01-12',
  zone: ZONE,
  validFrom: '2026-01-11T14:00:00Z',
  validTo: null,
  recordedBy: 'seller',
  recordedAt: '2026-01-12T02:00:00Z',
  replacedAt: null,
  ...over,
});
const base: TaxRegistration = {
  sellerId: id(1),
  stage: 'approved',
  zone: ZONE,
  answer: {
    periodId: id(10),
    registered: false,
    from: '2026-01-12',
    state: 'differs',
    settledBy: null,
    settledAt: null,
    differsSince: '2026-12-25T03:00:00Z',
    deadline: '2027-01-08T03:00:00Z',
    lastCheck: { result: 'differs', at: '2026-12-25T03:00:00Z' },
    holdsApproval: false,
  },
  periods: [period(10)],
  lookup: 'configured',
  checks: [
    {
      outcome: 'active',
      registered: true,
      registeredFrom: '2024-07-01',
      at: '2026-12-25T03:00:00Z',
    },
    { outcome: 'active', registered: null, registeredFrom: null, at: '2026-12-20T03:00:00Z' },
    { outcome: 'unavailable', registered: null, registeredFrom: null, at: '2026-12-19T03:00:00Z' },
  ],
  changes: [],
};
const views: Record<string, TaxRegistration | null> = {
  differs: base,
  history: {
    ...base,
    answer: {
      ...base.answer!,
      periodId: id(12),
      registered: true,
      from: '2026-12-01',
      state: 'settled',
      settledBy: 'admin',
      settledAt: '2026-12-25T04:00:00Z',
      differsSince: null,
      deadline: null,
      lastCheck: { result: 'matches', at: '2026-12-25T04:00:00Z' },
    },
    periods: [
      period(12, {
        registered: true,
        from: '2026-12-01',
        validFrom: '2026-11-30T14:00:00Z',
        recordedBy: 'admin',
        recordedAt: '2026-12-25T04:00:00Z',
      }),
      period(11, {
        registered: true,
        from: '2026-12-10',
        validFrom: '2026-12-09T14:00:00Z',
        recordedBy: 'admin',
        recordedAt: '2026-12-10T04:00:00Z',
        replacedAt: '2026-12-25T04:00:00Z',
      }),
      period(10, { validTo: '2026-11-30T14:00:00Z' }),
    ],
    changes: [
      {
        id: id(30),
        kind: 'correct',
        periodId: id(12),
        replacedPeriodId: id(11),
        registered: true,
        ordersAffected: 12,
        reason: 'The letter shows that the registration began on 1 December.',
        changedBy: 'Sample admin',
        at: '2026-12-25T04:00:00Z',
        evidence: [
          { id: id(40), mediaType: 'application/pdf', byteSize: 240_000, removed: false },
          { id: id(41), mediaType: 'image/jpeg', byteSize: 1_900_000, removed: false },
        ],
      },
      {
        id: id(31),
        kind: 'change',
        periodId: id(11),
        replacedPeriodId: null,
        registered: true,
        ordersAffected: 0,
        reason: null,
        changedBy: null,
        at: '2026-12-10T04:00:00Z',
        evidence: [{ id: id(42), mediaType: 'application/pdf', byteSize: 90_000, removed: true }],
      },
    ],
  },
  none: { ...base, answer: null, periods: [], checks: [] },
  application: {
    ...base,
    stage: 'application',
    answer: { ...base.answer!, from: null, deadline: null, holdsApproval: true },
    periods: [],
  },
  'no-lookup': {
    ...base,
    lookup: 'none',
    answer: {
      ...base.answer!,
      state: 'not-checked',
      differsSince: null,
      deadline: null,
      lastCheck: null,
    },
    checks: [],
  },
  closed: {
    ...base,
    answer: {
      ...base.answer!,
      state: 'settled',
      settledBy: 'register',
      differsSince: null,
      deadline: null,
      lastCheck: { result: 'matches', at: '2026-12-25T03:00:00Z' },
    },
    checks: [{ ...base.checks[0]!, registered: false, registeredFrom: null }],
    buying: { enforced: true, reason: 'not-registered' },
  },
  'closed-differs': {
    ...base,
    buying: { enforced: true, reason: 'not-settled' },
  },
  'closed-off': { ...base, buying: { enforced: false, reason: 'not-settled' } },
  warning: {
    ...base,
    buying: { enforced: true, reason: null },
  },
  report: {
    ...base,
    report: {
      id: id(70),
      version: 1,
      registered: true,
      effectiveFrom: '2026-12-20',
      createdAt: '2026-12-26T03:00:00Z',
      status: 'open',
    },
  },
  'report-matched': {
    ...base,
    answer: {
      ...base.answer!,
      registered: true,
      from: '2026-12-26',
      state: 'settled',
      settledBy: 'register',
      deadline: null,
    },
    periods: [
      period(10, { registered: true, from: '2026-12-26' }),
      period(9, { validTo: '2026-12-26T03:00:00Z' }),
    ],
    report: {
      id: id(70),
      version: 2,
      registered: true,
      effectiveFrom: '2026-12-20',
      createdAt: '2026-12-26T03:00:00Z',
      status: 'matched',
    },
  },
  failed: null,
};
const flags = new URLSearchParams(location.search);
const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
window.fetch = ((input: string) => {
  const url = String(input);
  if (url.endsWith('/evidence')) {
    return flags.has('scan')
      ? answer({ code: 'file.scan-unavailable' }, 503)
      : answer({ id: id(50), mediaType: 'application/pdf', byteSize: 1000 });
  }
  if (url.endsWith('/drafts')) {
    return flags.has('stale')
      ? answer({ code: 'conflict.stale' }, 409)
      : answer({
          draftId: id(60),
          subject: `${id(60)}:3`,
          expiresAt: '2026-12-25T05:00:00Z',
          ordersAffected: 12,
          registerDiffers: false,
        });
  }
  if (url.endsWith('/check')) return answer({ answer: 'unavailable', state: 'differs' });
  return answer(
    { code: 'second-factor.required', details: { actionKey: 'sellers.tax-registration.change' } },
    403,
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      <PanelZoneProvider zone={ZONE}>
        <div className="mx-auto max-w-6xl p-4">
          <TaxRegistrationCard
            sellerId={id(1)}
            view={views[flags.get('v') ?? 'differs'] ?? null}
            canManage={!flags.has('read')}
            csrfToken="tok"
          />
        </div>
      </PanelZoneProvider>
    </StepUpProvider>
  </NextIntlClientProvider>,
);

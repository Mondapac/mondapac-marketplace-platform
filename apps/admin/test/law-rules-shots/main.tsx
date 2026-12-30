import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { LawRulesPanel } from '../../src/tax/law-rules-panel.tsx';
import type {
  LawRuleHold,
  LawRulePreview,
  LawRuleProposal,
  LawRules,
  LawRuleVersion,
} from '../../src/tax/law-rules-types.ts';

// A throwaway page: Rules with a mocked relay. `?v=` picks the case: open (with a history), new
// (nothing changed yet), early (the preview says a change needs notice), read (no manage key),
// deletes (a shorter period), second (changes that wait for a second admin), broken (a rule that cannot be read), zz (another currency, a rule the Market does not have).
const variant = new URLSearchParams(location.search).get('v') ?? 'open';
const zz = variant === 'zz';
const version = (patch: Partial<LawRuleVersion>): LawRuleVersion => ({
  id: 'v1',
  rule: 'tax-status-evidence',
  values: { retentionDays: 2557 },
  startsAt: '2027-01-31T14:00:00Z',
  state: 'scheduled',
  reason: 'The tax adviser asks for 7 years (letter of 20 December 2026).',
  scheduledAt: '2026-12-27T01:00:00Z',
  scheduledBy: 'Sara Karimi',
  cancelled: null,
  cancellable: true,
  cancelNeedsSecond: false,
  ...patch,
});
const limits = { requiredMinor: 10000, buyerDetailsMinor: 100000 };
const ended = { state: 'ended', cancellable: false } as const;
const versions: LawRuleVersion[] = [
  version({}),
  version({
    ...{ id: 'v2', rule: 'invoice-limits', values: limits, state: 'in-force', cancellable: false },
    ...{ startsAt: '2026-12-26T14:00:00Z', scheduledBy: 'John Smith' },
  }),
  version({
    ...{ id: 'v3', rule: 'tax-year', values: { startMonth: 4 }, state: 'cancelled' },
    ...{ cancellable: false, startsAt: '2027-03-31T14:00:00Z' },
    cancelled: { at: '2026-12-26T09:00:00Z', by: 'John Smith', reason: 'Typed the wrong month.' },
  }),
  version({
    ...{ id: 'v4', rule: 'tax-year', values: { startMonth: 7 }, ...ended, scheduledBy: null },
    startsAt: '2026-06-30T14:00:00Z',
  }),
];
const history = ['open', 'read', 'broken', 'second'].includes(variant) ? versions : [];
const starting = { unreadable: false, versionId: null, since: null };
const broken = variant === 'broken';
const free = { held: false, until: null, seq: 0 };
const holds: LawRuleHold[] = [
  {
    ...{ id: 'h3', rule: 'behaviour', held: false, effectiveAt: '2027-01-26T01:00:00Z' },
    reason: 'The dispute is closed.',
    ...{ decidedAt: '2026-12-27T01:00:00Z', decidedBy: 'Sara Karimi' },
  },
  {
    ...{ id: 'h2', rule: 'sign-in-records', held: true, effectiveAt: '2026-12-26T03:00:00Z' },
    reason: 'The police asked us to keep the sign-in records of December (case 1182).',
    ...{ decidedAt: '2026-12-26T03:00:00Z', decidedBy: 'John Smith' },
  },
  {
    ...{ id: 'h1', rule: 'behaviour', held: true, effectiveAt: '2026-12-20T03:00:00Z' },
    reason: 'A dispute about recommendations is open.',
    ...{ decidedAt: '2026-12-20T03:00:00Z', decidedBy: 'John Smith' },
  },
];
const second = variant === 'second';
const proposals: LawRuleProposal[] = [
  {
    ...{ id: 'p1', rule: 'behaviour', kind: 'schedule', startsOn: '2027-03-01', followsId: null },
    ...{ values: { accountMonths: 6, guestDays: 30 }, versionId: null },
    reason: 'The lawyer asks for 6 months (letter of 20 December 2026).',
    ...{ proposedAt: '2026-12-27T01:00:00Z', proposedBy: 'Sara Karimi' },
    ...{ stale: false, blockedBy: null },
  },
  {
    ...{ id: 'p2', rule: 'sign-in-records', kind: 'release', startsOn: null, followsId: null },
    ...{ values: null, versionId: null, reason: 'The police closed case 1182.' },
    ...{ proposedAt: '2026-12-27T01:30:00Z', proposedBy: 'John Smith' },
    ...{ stale: false, blockedBy: 'tax.second-admin-required' },
  },
];
const warning = { warnFromPercent: 80, refunds: 'not-subtracted', projectionDays: 90 };
const page: LawRules = {
  now: '2026-12-27T02:00:00Z',
  currency: zz ? 'JPY' : 'AUD',
  timeZone: zz ? 'Asia/Tokyo' : 'Australia/Brisbane',
  rules: [
    {
      rule: 'invoice-limits',
      fields: [
        { name: 'requiredMinor', min: 0, max: 100_000_000 },
        { name: 'buyerDetailsMinor', min: 0, max: 100_000_000 },
      ],
      inForce:
        history.length > 0
          ? {
              ...{ versionId: 'v2', since: '2026-12-26T14:00:00Z', unreadable: broken },
              values: broken ? null : limits,
            }
          : { ...starting, values: zz ? limits : { ...limits, requiredMinor: 8250 } },
      lastId: history.length > 0 ? 'v2' : null,
      hold: null,
    },
    {
      rule: 'tax-year',
      fields: [{ name: 'startMonth', min: 1, max: 12 }],
      inForce: { ...starting, values: { startMonth: zz ? 1 : 7 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'tax-status-evidence',
      fields: [{ name: 'retentionDays', min: 1827, max: 7305 }],
      inForce: { ...starting, values: zz ? null : { retentionDays: 1827 } },
      lastId: history.length > 0 ? 'v1' : null,
      hold: free,
    },
    {
      rule: 'seller-applications',
      fields: [
        { name: 'unfinishedMonths', min: 1, max: 84 },
        { name: 'rejectedMonths', min: 1, max: 84 },
      ],
      inForce: { ...starting, values: zz ? null : { unfinishedMonths: 6, rejectedMonths: 12 } },
      ...{ lastId: null, hold: free },
    },
    {
      rule: 'area-waiting-list',
      fields: [{ name: 'months', min: 1, max: 36 }],
      inForce: { ...starting, values: { months: 12 } },
      ...{ lastId: null, hold: free },
    },
    {
      rule: 'email-mark',
      fields: [{ name: 'days', min: 62, max: 1830 }],
      inForce: { ...starting, values: { days: 730 } },
      ...{ lastId: null, hold: free },
    },
    {
      rule: 'sign-in-records',
      fields: [{ name: 'days', min: 30, max: 730 }],
      inForce: { ...starting, values: { days: 90 } },
      ...{ lastId: null, hold: history.length > 0 ? { held: true, until: null, seq: 1 } : free },
    },
    {
      rule: 'unverified-accounts',
      fields: [{ name: 'days', min: 1, max: 90 }],
      inForce: { ...starting, values: { days: 7 } },
      ...{ lastId: null, hold: free },
    },
    {
      rule: 'behaviour',
      fields: [
        { name: 'accountMonths', min: 1, max: 24 },
        { name: 'guestDays', min: 1, max: 90 },
      ],
      inForce: { ...starting, values: { accountMonths: 12, guestDays: 30 } },
      lastId: null,
      hold: history.length > 0 ? { held: true, until: holds[0]!.effectiveAt, seq: 2 } : free,
    },
    {
      rule: 'diet-reports',
      fields: [{ name: 'years', min: 1, max: 10 }],
      inForce: { ...starting, values: { years: 2 } },
      ...{ lastId: null, hold: free },
    },
    {
      rule: 'platform-discount-tax',
      fields: [{ name: 'taxableAmount', options: ['does-not-reduce', 'reduces'] }],
      inForce: { ...starting, values: { taxableAmount: 'does-not-reduce' } },
      ...{ lastId: null, hold: null },
    },
    {
      rule: 'buying-gate',
      fields: [
        { name: 'gate', options: ['off', 'on'] },
        { name: 'difference', options: ['warn', 'close'] },
      ],
      inForce: { ...starting, values: { gate: 'off', difference: 'warn' } },
      ...{ lastId: null, hold: null },
    },
    {
      rule: 'was-price',
      fields: [
        { name: 'windowDays', min: 30, max: 365 },
        { name: 'minDaysAtPrice', min: 1, max: 365 },
      ],
      inForce: { ...starting, values: { windowDays: 90, minDaysAtPrice: 28 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'marketing-mail',
      fields: [
        { name: 'maxMessages', min: 1, max: 2 },
        { name: 'perDays', min: 1, max: 30 },
        { name: 'quietFrom', min: 0, max: 1439 },
        { name: 'quietUntil', min: 0, max: 1439 },
      ],
      inForce: {
        ...starting,
        values: { maxMessages: 2, perDays: 7, quietFrom: 1200, quietUntil: 540 },
      },
      lastId: null,
      hold: null,
    },
    {
      rule: 'points-notice',
      fields: [{ name: 'days', min: 30, max: 365 }],
      inForce: { ...starting, values: zz ? null : { days: 60 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'plan-notice',
      fields: [{ name: 'days', min: 14, max: 365 }],
      inForce: { ...starting, values: { days: 30 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'commission-tax',
      fields: [{ name: 'commissionTax', options: ['on-top', 'included'] }],
      inForce: { ...starting, values: { commissionTax: 'on-top' } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'commission-returned',
      fields: [
        { name: 'returnedCommission', options: ['own-document', 'next-invoice'] },
        { name: 'maxWaitDays', min: 7, max: 90 },
      ],
      inForce: { ...starting, values: { returnedCommission: 'own-document', maxWaitDays: 28 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'own-tax-costs',
      fields: [
        { name: 'courierInvoices', options: ['claimed', 'not-claimed'] },
        { name: 'cardFees', options: ['claimed', 'not-claimed'] },
      ],
      inForce: { ...starting, values: { courierInvoices: 'claimed', cardFees: 'claimed' } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'seller-registration-warning',
      fields: [
        { name: 'thresholdMinor', min: 1, max: 1_000_000_000 },
        { name: 'warnFromPercent', min: 50, max: 100 },
        { name: 'refunds', options: ['not-subtracted', 'subtracted'] },
        { name: 'projectionDays', min: 30, max: 365 },
      ],
      inForce: { ...starting, values: { ...warning, thresholdMinor: zz ? 4000000 : 7500000 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'seller-terms-acceptance',
      fields: [
        { name: 'whenNew', options: ['not-asked', 'remind-only', 'stop-sales'] },
        { name: 'acceptDays', min: 30, max: 365 },
        { name: 'reminderDays', min: 1, max: 29 },
      ],
      inForce: {
        ...starting,
        values: { whenNew: 'not-asked', acceptDays: 30, reminderDays: 7 },
      },
      lastId: null,
      hold: null,
    },
    {
      rule: 'seller-payout-account',
      fields: [
        { name: 'whenMissing', options: ['nothing', 'remind-only', 'stop-sales'] },
        { name: 'stopDays', min: 30, max: 365 },
        { name: 'reminderDays', min: 1, max: 29 },
        { name: 'reviewDays', min: 60, max: 730 },
      ],
      inForce: {
        ...starting,
        values: { whenMissing: 'nothing', stopDays: 30, reminderDays: 7, reviewDays: 60 },
      },
      lastId: null,
      hold: null,
    },
    {
      rule: 'buyer-terms-notice',
      fields: [
        { name: 'whenTermsChange', options: ['not-told', 'email'] },
        { name: 'noticeDays', min: 14, max: 90 },
      ],
      inForce: { ...starting, values: { whenTermsChange: 'not-told', noticeDays: 14 } },
      lastId: null,
      hold: null,
    },
  ],
  versions: history,
  holds: history.length > 0 ? holds : [],
  secondAdminRequired: second,
  proposals: second ? proposals : [],
};
const early = variant === 'early';
const deleting = variant === 'deletes' || second;
const discount: LawRulePreview = {
  ...{ rule: 'platform-discount-tax', noticeHours: 72, cancelNoticeHours: 0 },
  ...{ tooEarly: false, earliestDay: '2026-12-31', deletes: null },
  ...{ before: { taxableAmount: 'does-not-reduce' }, after: { taxableAmount: 'reduces' } },
  ...{ startsAt: '2027-01-31T14:00:00Z', subject: 'platform-discount-tax:abc' },
};
const preview: LawRulePreview = {
  rule: deleting ? 'behaviour' : 'invoice-limits',
  before: deleting
    ? { accountMonths: 12, guestDays: 30 }
    : { requiredMinor: 8250, buyerDetailsMinor: 100000 },
  after: deleting
    ? { accountMonths: 6, guestDays: second ? 30 : 40 }
    : { requiredMinor: 10000, buyerDetailsMinor: 100000 },
  deletes: deleting ? { count: 4182, more: false } : null,
  startsAt: early ? null : second ? '2027-02-28T14:00:00Z' : '2027-01-31T14:00:00Z',
  noticeHours: 72,
  cancelNoticeHours: 0,
  tooEarly: early,
  earliestDay: '2026-12-31',
  subject: 'invoice-limits:abc',
};

const gate: LawRulePreview = {
  ...discount,
  ...{ rule: 'buying-gate', subject: 'buying-gate:abc' },
  ...{ before: { gate: 'off', difference: 'warn' }, after: { gate: 'on', difference: 'close' } },
};

window.fetch = (url, init) =>
  Promise.resolve(
    String(url instanceof Request ? url.url : url).includes('/readiness')
      ? new Response(JSON.stringify({ approved: 214, closedWhen: { warn: 5, close: 12 } }))
      : String(url instanceof Request ? url.url : url).includes('/preview')
        ? new Response(
            JSON.stringify(
              typeof init?.body !== 'string'
                ? preview
                : init.body.includes('taxableAmount')
                  ? discount
                  : init.body.includes('buying-gate')
                    ? gate
                    : preview,
            ),
            { status: 200 },
          )
        : new Response(JSON.stringify({ code: 'settings.conflict' }), { status: 409 }),
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <StepUpProvider>
      <div className="p-4">
        <LawRulesPanel initial={page} canManage={variant !== 'read'} csrfToken="tok" />
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);

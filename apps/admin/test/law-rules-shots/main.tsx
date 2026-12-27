import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { LawRulesPanel } from '../../src/tax/law-rules-panel.tsx';
import type { LawRulePreview, LawRules, LawRuleVersion } from '../../src/tax/law-rules-types.ts';

// A throwaway page: Rules with a mocked relay. `?v=` picks the case: open (with a history), new
// (nothing changed yet), early (the preview says a change needs notice), read (no manage key),
// broken (a rule that cannot be read), zz (another currency, a rule the Market does not have).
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
const history = ['open', 'read', 'broken'].includes(variant) ? versions : [];
const starting = { unreadable: false, versionId: null, since: null };
const broken = variant === 'broken';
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
    },
    {
      rule: 'tax-year',
      fields: [{ name: 'startMonth', min: 1, max: 12 }],
      inForce: { ...starting, values: { startMonth: zz ? 1 : 7 } },
      lastId: null,
    },
    {
      rule: 'tax-status-evidence',
      fields: [{ name: 'retentionDays', min: 1827, max: 7305 }],
      inForce: { ...starting, values: zz ? null : { retentionDays: 1827 } },
      lastId: history.length > 0 ? 'v1' : null,
    },
    {
      rule: 'platform-discount-tax',
      fields: [{ name: 'taxableAmount', options: ['does-not-reduce', 'reduces'] }],
      inForce: { ...starting, values: { taxableAmount: 'does-not-reduce' } },
      lastId: null,
    },
    {
      rule: 'was-price',
      fields: [
        { name: 'windowDays', min: 30, max: 365 },
        { name: 'minDaysAtPrice', min: 1, max: 365 },
      ],
      inForce: { ...starting, values: { windowDays: 90, minDaysAtPrice: 28 } },
      lastId: null,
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
    },
    {
      rule: 'points-notice',
      fields: [{ name: 'days', min: 30, max: 365 }],
      inForce: { ...starting, values: zz ? null : { days: 60 } },
      lastId: null,
    },
    {
      rule: 'plan-notice',
      fields: [{ name: 'days', min: 14, max: 365 }],
      inForce: { ...starting, values: { days: 30 } },
      lastId: null,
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
    },
    {
      rule: 'buyer-terms-notice',
      fields: [
        { name: 'whenTermsChange', options: ['not-told', 'email'] },
        { name: 'noticeDays', min: 14, max: 90 },
      ],
      inForce: { ...starting, values: { whenTermsChange: 'not-told', noticeDays: 14 } },
      lastId: null,
    },
  ],
  versions: history,
};
const early = variant === 'early';
const discount: LawRulePreview = {
  ...{ rule: 'platform-discount-tax', noticeHours: 72, cancelNoticeHours: 0 },
  ...{ tooEarly: false, earliestDay: '2026-12-31' },
  ...{ before: { taxableAmount: 'does-not-reduce' }, after: { taxableAmount: 'reduces' } },
  ...{ startsAt: '2027-01-31T14:00:00Z', subject: 'platform-discount-tax:abc' },
};
const preview: LawRulePreview = {
  rule: 'invoice-limits',
  before: { requiredMinor: 8250, buyerDetailsMinor: 100000 },
  after: { requiredMinor: 10000, buyerDetailsMinor: 100000 },
  startsAt: early ? null : '2027-01-31T14:00:00Z',
  noticeHours: 72,
  cancelNoticeHours: 0,
  tooEarly: early,
  earliestDay: '2026-12-31',
  subject: 'invoice-limits:abc',
};

window.fetch = (url, init) =>
  Promise.resolve(
    String(url instanceof Request ? url.url : url).includes('/preview')
      ? new Response(
          JSON.stringify(
            typeof init?.body === 'string' && init.body.includes('taxableAmount')
              ? discount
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

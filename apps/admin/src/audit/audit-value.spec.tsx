// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { hasAuditUnit, WALLET_LIMIT_SETTING_IDS } from './audit-units.ts';
import { useAuditValueText, type AuditSide } from './audit-value.ts';
import { useAuditFieldWords } from './audit-field-words.ts';
import { useAuditActionWords, useAuditTargetWords } from './audit-words.ts';

afterEach(cleanup);

const API = path.resolve(import.meta.dirname, '../../../api');
const rows = JSON.parse(
  readFileSync(path.join(API, 'test/contracts/audit-action-catalogue.snapshot.json'), 'utf8'),
) as readonly {
  readonly before: Readonly<Record<string, string>> | null;
  readonly after: Readonly<Record<string, string>> | null;
}[];

const hook = <T,>(use: () => T, locale = 'en-AU'): T =>
  renderHook(use, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Australia/Brisbane">
        {children}
      </NextIntlClientProvider>
    ),
  }).result.current;

/** Narrow and no-break spaces of the formatters, as a reader sees them. */
const text = (side: Omit<AuditSide, 'currency'> & Partial<AuditSide>, locale?: string) =>
  hook(useAuditValueText, locale)({ currency: undefined, ...side }).replace(/[\u00a0\u202f]/g, ' ');
const whole = (field: string, value: number, more: Partial<AuditSide> = {}) =>
  text({ field, kind: 'optional(integer)', value, currency: 'AUD', ...more });

describe('a value of the audit log', () => {
  it('keeps a missing side, an empty one and a zero apart', () => {
    expect(text({ field: 'budget', kind: 'optional(money)' })).toBe('Not recorded');
    expect(text({ field: 'budget', kind: 'optional(money)', value: null })).toBe('None');
    expect(text({ field: 'fields', kind: 'listOf(id, max 3)', value: [] })).toBe('None');
    expect(whole('rateBps', 0)).toBe('0.00%');
  });

  it('writes rates, money, colours and sizes with their unit', () => {
    expect(whole('rateBps', 1200)).toBe('12.00%');
    expect(whole('differenceBps', -150)).toBe('-1.50%');
    expect(
      text({ field: 'amount', kind: 'money', value: { amount: '4500', currency: 'AUD' } }),
    ).toBe('$45.00');
    expect(
      text({ field: 'amount', kind: 'money', value: { amount: '4500', currency: 'JPY' } }),
    ).toContain('4,500');
    expect(whole('minimumMinor', 5000)).toBe('$50.00');
    expect(whole('minimumMinor', 5000, { currency: undefined })).toBe('5,000');
    expect(whole('dailySpendCapUsdCents', 2500)).toBe('USD 25.00');
    expect(whole('spentMicroUsd', 1_250)).toBe('USD 0.00125');
    expect(whole('fillPercent', 85)).toBe('85%');
    expect(whole('backgroundRgb', 0xffffff)).toMatch(/^#F{6}$/);
    expect(whole('backgroundRgb', 0xff)).toMatch(/^#0{4}FF$/);
    expect(whole('byteSize', 2_400_000)).toBe('2.4 MB');
    expect(whole('offerCount', 1250)).toBe('1,250');
    expect(whole('occasionYear', 2027)).toBe('2027');
  });

  it('writes durations, times and days', () => {
    expect(whole('holdDaysCarrier', 7)).toBe('7 days');
    expect(whole('expiryMonths', 1)).toBe('1 month');
    expect(whole('lifetimeSeconds', 604_800)).toBe('7 days');
    expect(whole('lifetimeSeconds', 90)).toBe('90 seconds');
    expect(whole('sameDayCutoffMinutes', 720)).toBe('12:00 pm');
    expect(whole('weekdaysMask', 0b0010001)).toBe('Monday, Friday');
    expect(whole('firstDate', 20_261_231)).toBe('31 Dec 2026');
    expect(
      text({ field: 'startsAt', kind: 'optional(instant)', value: '2026-12-31T14:30:00.000Z' }),
    ).toBe('1 Jan 2027, 12:30 am');
    // The delivery report counts its days; the business days are weekdays.
    expect(whole('days', 5)).toBe('5');
    expect(text({ field: 'days', kind: 'listOf(integer, max 7)', value: [1, 7] })).toBe(
      'Monday, Sunday',
    );
    expect(text({ field: 'week', kind: 'listOf(integer, max 84)', value: [105_400_480] })).toBe(
      'Monday, 9:00 am – 5:00 pm',
    );
    expect(
      text({
        field: 'specialPeriods',
        kind: 'listOf(integer, max 256)',
        value: [2_026_123_106_000_120],
      }),
    ).toBe('31 Dec 2026, 10:00 am – 12:00 pm');
  });

  it('takes the unit of a store credit limit and of a delivery margin from the field beside it', () => {
    const limit = (setting: string, value: number) =>
      whole('amount', value, { kind: 'integer', beside: { setting } });
    expect(limit('balance-cap', 50_000)).toBe('$500.00');
    expect(limit('request-expiry-days', 7)).toBe('7 days');
    expect(limit('promo-expiry-months', 6)).toBe('6 months');
    expect(limit('something-new', 5000)).toBe('5,000');
    expect(whole('marginValue', 1000, { beside: { marginKind: 'percent' } })).toBe('10.00%');
    expect(whole('marginValue', 1000, { beside: { marginKind: 'fixed' } })).toBe('$10.00');
    expect(whole('marginValue', 0, { beside: { marginKind: 'none' } })).toBe('0');
  });

  it('writes yes and no, codes, languages and permissions in words, and an id as it is', () => {
    const id = '0190f0c2-7b8e-7c3a-9d1e-000000000001';
    expect(text({ field: 'enabled', kind: 'boolean', value: true })).toBe('Yes');
    expect(text({ field: 'status', kind: 'enumOf(active|paused)', value: 'paused' })).toBe(
      'Paused',
    );
    expect(text({ field: 'kind', kind: 'enumOf(some-new-code)', value: 'some-new-code' })).toBe(
      'Some new code',
    );
    expect(
      text({ field: 'languages', kind: 'listOf(enumOf(fa|ar), max 13)', value: ['fa', 'ar'] }),
    ).toBe('Persian, Arabic');
    expect(
      text({
        field: 'addedKeys',
        kind: 'listOf(permissionKey, max 40)',
        value: ['identity.role.edit'],
      }),
    ).toMatch(/^[A-Z][^.]*: Edit$/);
    expect(text({ field: 'planId', kind: 'id', value: id })).toBe(id);
  });

  it('keeps an id and a colour in one piece on a right-to-left page', () => {
    const id = '0190f0c2-7b8e-7c3a-9d1e-000000000001';
    expect(text({ field: 'planId', kind: 'id', value: id }, 'fa')).toBe(`\u2068${id}\u2069`);
    expect(text({ field: 'backgroundRgb', kind: 'integer', value: 255 }, 'fa')).toMatch(
      /^\u2068#0{4}FF\u2069$/,
    );
  });

  it('never writes the id of a session or of a two-step code', () => {
    for (const field of ['sessionId', 'keptSessionId', 'stepUpSessionId']) {
      expect(text({ field, kind: 'id', value: 'secret-session' })).toBe('Hidden');
    }
  });
});

describe('the units follow the API', () => {
  const numbers = new Set(
    rows.flatMap((row) =>
      [row.before, row.after].flatMap((side) =>
        Object.entries(side ?? {})
          .filter(([, kind]) => /\binteger\b/.test(kind))
          .map(([field]) => field),
      ),
    ),
  );

  it('know every number whose name carries a unit', () => {
    const named =
      /(?<!Per10)(?:Bps|Minor|Cents|MicroUsd|Seconds|Minutes?|Hours|Days|Weeks|Months|Percent|Rgb|Date|Dates|Year)$|^(?:minutes|days|months|microUsd|year|week)$/;
    expect(numbers.size).toBeGreaterThan(200);
    expect([...numbers].filter((field) => named.test(field) && !hasAuditUnit(field))).toEqual([]);
  });

  it('know every store credit limit', () => {
    const source = readFileSync(
      path.join(API, 'src/modules/wallet/domain/wallet-limits.ts'),
      'utf8',
    );
    const list = /WALLET_LIMIT_SETTINGS = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
    const settings = [...list.matchAll(/'([a-z-]+)'/g)].map((match) => match[1]!);
    expect(settings.length).toBeGreaterThan(5);
    expect(settings.sort()).toEqual([...WALLET_LIMIT_SETTING_IDS].sort());
  });
});

describe('the words of a row', () => {
  it('name the action, the target and the field; a new code is spelled out', () => {
    expect(hook(useAuditActionWords)('commission-payouts.commission-rate.set')).toBe(
      "Changed a seller's commission",
    );
    expect(hook(useAuditActionWords)('sellers.something-new.changed')).toBe(
      'Something new changed',
    );
    expect(hook(useAuditTargetWords)('commission-payouts.payout-hold')).toBe('Payout hold');
    expect(hook(useAuditTargetWords)('sellers.something-new')).toBe('Something new');
    // Its own word first (a tax rate is no commission), then the shared one, then the code.
    expect(hook(useAuditFieldWords)('rateBps')).toBe('Rate');
    expect(hook(useAuditFieldWords)('status')).toBe('Status');
    expect(hook(useAuditFieldWords)('someNewField')).toBe('Some new field');
  });
});

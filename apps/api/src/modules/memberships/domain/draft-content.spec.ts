import { ENTITLEMENT_KEYS } from './entitlements';
import { SUPPORTED_LANGUAGE_CODES } from '../../languages';
import { MAX_LANGUAGES, parseDraftContent } from './draft-content';
import { BENEFITS, COMMISSION_MAX_BPS } from './library/benefits';
import { CONDITIONS } from './library/conditions';
import type { PieceField } from './library/piece';
import { PHOTO_STUDIO_PLAN_DEFAULTS } from './plans';
import { plainContent } from './version-content';

// The library of the plan builder and the check of a draft (ADR-0063 decisions 2 and 4), with money
// in the currency of either Market fixture.

/** A value inside the bounds of a field. */
function sample(field: PieceField, currency: string): unknown {
  switch (field.type) {
    case 'integer':
      return field.min;
    case 'money':
      return { amountMinor: field.maxMinor, currency };
    case 'boolean':
      return true;
    case 'choice':
      return field.options[0];
    case 'choices':
      return field.options.slice(0, 1);
    case 'refs':
      return ['one', 'two'];
  }
}
const valueOf = (fields: readonly PieceField[], currency: string) =>
  Object.fromEntries(fields.map((field) => [field.name, sample(field, currency)]));

it('has room for a name in every language of the registry', () => {
  expect(MAX_LANGUAGES).toBeGreaterThanOrEqual(SUPPORTED_LANGUAGE_CODES.length);
});

describe('the plan library', () => {
  it('has unique keys, a label and an owner for every piece', () => {
    const pieces = [...CONDITIONS, ...BENEFITS];
    for (const list of [CONDITIONS, BENEFITS]) {
      expect(new Set(list.map((piece) => piece.key)).size).toBe(list.length);
    }
    for (const piece of pieces) {
      expect(piece.key).toMatch(/^[a-z]+\.[a-z-]+$/);
      expect(piece.label).not.toBe('');
      expect(piece.audiences.length).toBeGreaterThan(0);
    }
  });

  it('marks only what works today as available', () => {
    expect(BENEFITS.filter((b) => b.state === 'available').map((b) => b.key)).toEqual([
      ...ENTITLEMENT_KEYS,
    ]);
    expect(CONDITIONS.filter((c) => c.state === 'available').map((c) => c.key)).toEqual([
      'orders.spend',
      'orders.count',
    ]);
  });

  it('lets a commission be anything from 0 to the highest rate, with no floor', () => {
    const rate = (rateBps: number) =>
      parseDraftContent(
        {
          ...plainContent('Pro', [{ key: 'commission.rate', value: { rateBps } }]),
          offers: [],
        },
        'seller',
        { currency: 'AUD' },
      ).ok;
    expect([0, 1, 1500, COMMISSION_MAX_BPS].map(rate)).toEqual([true, true, true, true]);
    expect([-1, 0.5, COMMISSION_MAX_BPS + 1].map(rate)).toEqual([false, false, false]);
  });
});

describe.each([['AUD'], ['JPY']])('the check of a draft (%s)', (currency) => {
  const parse = (change: Record<string, unknown> = {}, audience: 'buyer' | 'seller' = 'buyer') =>
    parseDraftContent({ ...plainContent('Silver', []), offers: [], ...change }, audience, {
      currency,
    });
  const issues = (change: Record<string, unknown>, audience: 'buyer' | 'seller' = 'buyer') => {
    const parsed = parse(change, audience);
    return parsed.ok ? [] : parsed.issues;
  };
  const all = (...items: unknown[]) => ({ mode: 'all', items });
  const spend = {
    key: 'orders.spend',
    value: { amount: { amountMinor: 25_000, currency }, days: 90 },
  };

  it('takes an empty plan, and what it answers can be saved again', () => {
    const parsed = parse();
    expect(parsed).toMatchObject({ ok: true });
    if (!parsed.ok) return;
    expect(parse(parsed.value as unknown as Record<string, unknown>)).toEqual(parsed);
  });

  it.each(CONDITIONS.map((piece) => [piece.key, piece] as const))(
    'takes the condition %s for its audiences only',
    (key, piece) => {
      const tree = all({ key, value: valueOf(piece.fields, currency) });
      for (const audience of ['buyer', 'seller'] as const) {
        const takes = (piece.audiences as readonly string[]).includes(audience);
        expect(issues({ entryConditions: tree }, audience)).toEqual(
          takes ? [] : [{ path: 'entryConditions.items.0.key', code: 'value' }],
        );
      }
    },
  );

  it.each(BENEFITS.map((piece) => [piece.key, piece] as const))(
    'takes the benefit %s and refuses it with a field missing',
    (key, piece) => {
      const audience = piece.audiences[0];
      const value = {
        ...valueOf(piece.fields, currency),
        ...(key === 'catalog.photo-studio' ? PHOTO_STUDIO_PLAN_DEFAULTS.pro : {}),
      };
      expect(issues({ benefits: [{ key, value }] }, audience)).toEqual([]);
      const field = piece.fields[0].name;
      const without = Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));
      expect(issues({ benefits: [{ key, value: without }] }, audience)[0]?.path).toBe(
        `benefits.0.value.${field}`,
      );
    },
  );

  it('takes two levels of conditions and at most ten', () => {
    const any = { mode: 'any', items: [spend, spend] };
    expect(issues({ entryConditions: all(spend, any) })).toEqual([]);
    expect(issues({ entryConditions: all({ mode: 'any', items: [any] }) })).toEqual([
      { path: 'entryConditions.items.0.items.0', code: 'depth' },
    ]);
    expect(issues({ entryConditions: all({ mode: 'any', items: [] }) })).toEqual([
      { path: 'entryConditions.items.0.items', code: 'required' },
    ]);
    const six = { mode: 'any', items: Array.from({ length: 6 }, () => spend) };
    expect(issues({ entryConditions: all(six, six) })).toEqual([
      { path: 'entryConditions', code: 'too-many' },
    ]);
  });

  it('refuses money in another currency, a repeated benefit and unknown keys', () => {
    const foreign = { ...spend, value: { days: 90, amount: { amountMinor: 1, currency: 'XTS' } } };
    expect(issues({ audience: all(foreign) })).toEqual([
      { path: 'audience.items.0.value.amount', code: 'currency' },
    ]);
    const free = {
      key: 'delivery.free',
      value: { minimum: { amountMinor: 8_900, currency }, perMonth: null },
    };
    expect(issues({ benefits: [free, free] })).toEqual([
      { path: 'benefits.1.key', code: 'duplicate' },
    ]);
    expect(issues({ benefits: [{ key: 'free.everything', value: {} }] })).toEqual([
      { path: 'benefits.0.key', code: 'value' },
    ]);
    expect(issues({ html: '<b>' })).toEqual([{ path: 'html', code: 'unknown-field' }]);
    expect(parseDraftContent([], 'buyer', { currency })).toEqual({
      ok: false,
      issues: [{ path: '', code: 'type' }],
    });
  });

  it('checks the texts, the life cycle and the offers', () => {
    const presentation = plainContent('Silver', []).presentation;
    expect(issues({ presentation: { ...presentation, names: {} } })).toEqual([
      { path: 'presentation.names', code: 'required' },
    ]);
    expect(
      issues({ presentation: { ...presentation, names: { en: 'x'.repeat(61), EN: 'a' } } }),
    ).toEqual([
      { path: 'presentation.names.en', code: 'value' },
      { path: 'presentation.names', code: 'language' },
    ]);
    expect(issues({ lifeCycle: { lengthDays: 90, graceDays: 14, reminderDays: [7, 7] } })).toEqual([
      { path: 'lifeCycle.reminderDays', code: 'value' },
    ]);
    const offer = { kind: 'pass', months: 12, trialDays: 0, capacity: null };
    const price = { amountMinor: 9_900, currency };
    expect(issues({ offers: [{ ...offer, price }] })).toEqual([]);
    expect(issues({ offers: [{ ...offer, price: null }] })).toEqual([
      { path: 'offers.0.price', code: 'type' },
    ]);
    expect(issues({ offers: [{ ...offer, kind: 'invite', price }] })).toEqual([
      { path: 'offers.0.price', code: 'value' },
    ]);
  });

  it('refuses a part that would not fit its column, by name', () => {
    const codes = (n: number) => Array.from({ length: 50 }, (_, i) => `${n}-${i}-`.padEnd(64, 'x'));
    const areas = Array.from({ length: 10 }, (_, n) => ({
      key: 'area.service-area',
      value: { codes: codes(n) },
    }));
    expect(issues({ audience: all(...areas) })).toEqual([{ path: 'audience', code: 'too-large' }]);
  });
});

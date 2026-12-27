import { describe, expect, it } from 'vitest';
import { effectOf, limitReasonProblem, parseLimit, typedLimit } from './amounts.ts';

const money = { unit: 'money', min: '0', max: '50000', amount: '5000' } as const;

describe('what an admin types for a limit', () => {
  it.each([
    ['5000', 'money', 'AUD', '50'],
    ['5050', 'money', 'AUD', '50.50'],
    ['5000', 'money', 'JPY', '5000'],
    ['0', 'money', 'KWD', '0'],
    ['12', 'months', 'AUD', '12'],
    ['1250', 'bps', 'JPY', '12.50'],
  ] as const)('shows %s %s in %s as %s', (amount, unit, currency, typed) => {
    expect(typedLimit(amount, unit, currency)).toBe(typed);
  });

  it.each([
    ['75', 'AUD', '7500'],
    ['75.5', 'AUD', '7550'],
    ['500', 'AUD', '50000'],
    ['0', 'AUD', '0'],
    ['0.00', 'AUD', '0'],
    ['7500', 'JPY', '7500'],
    ['7.505', 'KWD', '7505'],
  ])('takes %s in %s as %s', (typed, currency, amount) => {
    expect(parseLimit(typed, money, currency)).toEqual({ ok: true, amount });
  });

  it.each([
    ['', 'AUD', 'required'],
    ['ten', 'AUD', 'format'],
    ['7.555', 'AUD', 'format'],
    ['7.5', 'JPY', 'format'],
    ['500.01', 'AUD', 'range'],
    ['-1', 'AUD', 'range'],
    ['50', 'AUD', 'unchanged'],
    ['50', 'nope', 'currency'],
  ])('refuses "%s" in %s: %s', (typed, currency, problem) => {
    expect(parseLimit(typed, money, currency)).toEqual({ ok: false, problem });
  });

  it('takes a rate in percent and a count as a whole number', () => {
    const rate = { unit: 'bps', min: '0', max: '8000', amount: '1000' } as const;
    expect(parseLimit('12.5', rate, 'JPY')).toEqual({ ok: true, amount: '1250' });
    const days = { unit: 'days', min: '1', max: '30', amount: '7' } as const;
    expect(parseLimit('14', days, 'KWD')).toEqual({ ok: true, amount: '14' });
    expect(parseLimit('1.5', days, 'KWD')).toEqual({ ok: false, problem: 'format' });
    expect(parseLimit('0', days, 'KWD')).toEqual({ ok: false, problem: 'range' });
  });
});

it.each([
  ['raise', false, '6000', 'waits'],
  ['raise', true, '6000', 'second-admin'],
  ['raise', true, '4000', 'at-once'],
  ['lower', false, '4000', 'waits'],
  ['lower', false, '6000', 'at-once'],
  ['any', false, '4000', 'waits'],
  ['none', true, '6000', 'at-once'],
] as const)(
  'a limit that waits on %s (second admin: %s) to %s: %s',
  (waits, second, to, effect) => {
    expect(effectOf({ waits, secondAdmin: second, amount: '5000' }, to)).toBe(effect);
  },
);

it('counts a reason in characters, without the spaces around it', () => {
  expect(limitReasonProblem(`  ${'😀'.repeat(9)}  `, 10, 500)).toBe('short');
  expect(limitReasonProblem('😀'.repeat(10), 10, 500)).toBeNull();
  expect(limitReasonProblem('a'.repeat(501), 10, 500)).toBe('long');
});

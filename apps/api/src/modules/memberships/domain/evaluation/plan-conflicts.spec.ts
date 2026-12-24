import { NO_CONDITIONS, plainContent, type DraftContent } from '../version-content';
import { planConflicts, type CandidatePlan } from './plan-conflicts';

// What the publish step will refuse or warn about (membership plan v5.2 section 14).

const PHOTOS = {
  key: 'catalog.photo-studio',
  value: { cutoutMode: 'manual', cutoutsPerMonth: 5, whenLimitReached: 'no-cutout' },
};
const content = (more: Partial<DraftContent> = {}): DraftContent => ({
  ...plainContent('Plan', []),
  offers: [],
  ...more,
});
const plan = (rank: number, more: Partial<CandidatePlan> = {}): CandidatePlan => ({
  id: `p${rank}`,
  rank,
  isDefault: rank === 1,
  retired: false,
  content: content(),
  ...more,
});
const free = (amountMinor: number, currency = 'AUD') =>
  content({
    benefits: [
      { key: 'delivery.free', value: { minimum: { amountMinor, currency }, perMonth: null } },
    ],
    offers: [{ kind: 'invite', price: null, months: 1, trialDays: 0, capacity: null }],
  });
const check = (plans: CandidatePlan[], audience: 'buyer' | 'seller' = 'buyer') =>
  planConflicts(plans, audience, { currency: 'AUD' });
const codes = (plans: CandidatePlan[], audience?: 'buyer' | 'seller') =>
  check(plans, audience).map(({ code, planId }) => [code, planId]);

describe('planConflicts', () => {
  it('finds nothing in plans that fit together', () => {
    const pro = content({
      benefits: [PHOTOS],
      offers: [{ kind: 'invite', price: null, months: 1, trialDays: 0, capacity: null }],
    });
    expect(check([plan(1), plan(2, { content: pro })], 'seller')).toEqual([]);
  });

  it('refuses a higher plan that asks more for free delivery, or gives none', () => {
    const above = (higher: DraftContent) =>
      check([plan(3, { content: higher }), plan(1, { content: free(8_900) })]).filter(
        ({ code }) => code === 'free-delivery-above-lower-plan',
      );
    expect(above(free(9_900))).toMatchObject([{ blocking: true, planId: 'p3', otherPlanId: 'p1' }]);
    expect(above(content())).toHaveLength(1);
    expect(above(free(8_900))).toEqual([]);
    expect(above(free(7_900))).toEqual([]);
  });

  it('compares with the lowest plan below, not only the next one', () => {
    const plans = [
      plan(1, { content: free(5_000) }),
      plan(2, { content: free(9_000) }),
      plan(3, { content: free(8_000) }),
    ];
    const against = check(plans).filter(({ code }) => code === 'free-delivery-above-lower-plan');
    expect(against.map(({ planId, otherPlanId }) => [planId, otherPlanId])).toEqual([
      ['p2', 'p1'],
      ['p3', 'p1'],
    ]);
  });

  it('refuses a value out of bounds or in another currency, with its path', () => {
    const commission = content({
      benefits: [{ key: 'commission.rate', value: { rateBps: 3_001 } }],
    });
    expect(check([plan(1, { content: commission })], 'seller')).toMatchObject([
      { code: 'value-invalid', blocking: true, path: 'benefits.0.value.rateBps' },
    ]);
    expect(codes([plan(1, { content: free(100, 'JPY') })])).toEqual([['value-invalid', 'p1']]);
  });

  it('refuses a benefit and a condition that do not work yet', () => {
    const planned = content({
      ...free(100),
      audience: {
        mode: 'all',
        items: [{ mode: 'any', items: [{ key: 'customers.account-age', value: { minDays: 3 } }] }],
      },
    });
    expect(check([plan(1, { content: planned })])).toMatchObject([
      { code: 'benefit-planned', blocking: true, path: 'benefits.0' },
      { code: 'condition-planned', blocking: true, path: 'audience' },
    ]);
  });

  it('refuses a program without a default plan that has content', () => {
    expect(codes([])).toEqual([['no-default-plan', null]]);
    expect(codes([plan(1, { content: null })])).toEqual([['no-default-plan', null]]);
    expect(codes([plan(1, { retired: true })])).toEqual([['no-default-plan', null]]);
  });

  it('only warns about a plan nobody can reach but through an admin', () => {
    expect(check([plan(1), plan(2)])).toEqual([
      { code: 'unreachable', blocking: false, planId: 'p2' },
    ]);
    const offered = content({
      entryConditions: NO_CONDITIONS,
      offers: [{ kind: 'invite', price: null, months: 1, trialDays: 0, capacity: 5 }],
    });
    expect(check([plan(1), plan(2, { content: offered })])).toEqual([]);
  });
});

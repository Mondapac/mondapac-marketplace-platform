import { plainContent, type DraftContent } from '../version-content';
import type { CandidatePlan } from './plan-conflicts';
import { publishConflicts } from './publish-conflicts';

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
const free = (amountMinor: number) =>
  content({
    benefits: [
      {
        key: 'delivery.free',
        value: { minimum: { amountMinor, currency: 'AUD' }, perMonth: null },
      },
    ],
  });
const check = (
  plans: CandidatePlan[],
  { on = false, ruling = false, planId = null as string | null, audience = 'buyer' as const } = {},
) =>
  publishConflicts(
    plans,
    audience,
    { currency: 'AUD' },
    { on, gstRulingConfirmed: ruling },
    planId,
  );
const blocking = (conflicts: ReturnType<typeof check>) =>
  conflicts.filter((conflict) => conflict.blocking).map(({ code, planId }) => [code, planId]);

describe('publishConflicts', () => {
  it('only warns about what is not built yet while the program is off, and blocks once it is on', () => {
    const plans = [
      plan(1, { content: free(8_900) }),
      plan(2, {
        content: {
          ...free(7_900),
          offers: [{ kind: 'invite', price: null, months: 1, trialDays: 0, capacity: null }],
        },
      }),
    ];
    const off = check(plans);
    expect(off.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['benefit-planned', 'offer-planned', 'gst-ruling-missing']),
    );
    expect(blocking(off)).toEqual([]);
    expect(blocking(check(plans, { on: true }))).toEqual([
      ['benefit-planned', 'p1'],
      ['benefit-planned', 'p2'],
      ['gst-ruling-missing', 'p1'],
      ['offer-planned', 'p2'],
      ['gst-ruling-missing', 'p2'],
    ]);
  });

  it('asks for the tax ruling only where the platform pays a benefit of buyers', () => {
    const photos = content({
      benefits: [
        {
          key: 'catalog.photo-studio',
          value: { cutoutMode: 'manual', cutoutsPerMonth: 5, whenLimitReached: 'no-cutout' },
        },
      ],
    });
    const sellers = publishConflicts(
      [plan(1, { content: photos })],
      'seller',
      { currency: 'AUD' },
      { on: true, gstRulingConfirmed: false },
      null,
    );
    expect(sellers).toEqual([]);
    const codes = check([plan(1, { content: free(1) })], { on: true, ruling: true });
    expect(codes.map(({ code }) => code)).not.toContain('gst-ruling-missing');
  });

  it('lets the default plan of a program that is off be published later', () => {
    const plans = [plan(1, { content: null }), plan(2)];
    expect(blocking(check(plans, { planId: 'p2' }))).toEqual([]);
    expect(blocking(check(plans, { planId: 'p2', on: true }))).toEqual([['no-default-plan', null]]);
  });

  it('blocks a contradiction with another plan also while the program is off', () => {
    const plans = [plan(1, { content: free(7_900) }), plan(2, { content: free(8_900) })];
    expect(blocking(check(plans, { planId: 'p1' }))).toEqual([
      ['free-delivery-above-lower-plan', 'p2'],
    ]);
  });

  it('does not hold a publish back for a fault of other plans', () => {
    const bad = content({
      benefits: [{ key: 'delivery.free', value: { minimum: null, perMonth: null } }],
    });
    const plans = [plan(1), plan(2, { content: bad }), plan(3)];
    expect(blocking(check(plans, { planId: 'p3' }))).toEqual([]);
    expect(blocking(check(plans, { planId: 'p2' }))).toEqual([['value-invalid', 'p2']]);
    expect(blocking(check(plans))).toEqual([['value-invalid', 'p2']]);
  });
});

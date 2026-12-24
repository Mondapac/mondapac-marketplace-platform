import { buyerClubPlans } from './buyer-club';
import { parseDraftContent } from './draft-content';
import { planConflicts } from './evaluation/plan-conflicts';

// The drafts of a new buyer club are ones the admin page can save and, once their pieces work,
// publish, in any currency.

describe.each([
  ['AUD', 100],
  ['JPY', 1],
  ['KWD', 1_000],
])('the buyer club in %s', (currency, unit) => {
  const plans = buyerClubPlans(currency);

  it('is three drafts that the draft check reads back unchanged', () => {
    expect(plans.map(({ key }) => key)).toEqual(['bronze', 'silver', 'gold']);
    for (const { draft } of plans) {
      expect(parseDraftContent(draft, 'buyer', { currency })).toEqual({ ok: true, value: draft });
    }
  });

  it('has the numbers of the plan in units of the currency', () => {
    const [bronze, silver, gold] = plans.map(({ draft }) => draft);
    expect(bronze!.entryConditions.items).toEqual([]);
    expect(silver!.entryConditions).toMatchObject({
      mode: 'any',
      items: [
        { key: 'orders.spend', value: { amount: { amountMinor: 250 * unit }, days: 90 } },
        { key: 'orders.count', value: { count: 5, minOrder: { amountMinor: 30 * unit } } },
      ],
    });
    expect(gold!.offers).toMatchObject([
      { kind: 'pass', price: { amountMinor: 99 * unit, currency } },
    ]);
  });

  it('conflicts only by pieces that do not work yet', () => {
    const candidates = plans.map(({ key, draft }, index) => ({
      id: key,
      rank: index + 1,
      isDefault: index === 0,
      retired: false,
      content: draft,
    }));
    const codes = planConflicts(candidates, 'buyer', { currency }).map(({ code }) => code);
    expect(new Set(codes)).toEqual(new Set(['benefit-planned', 'condition-planned']));
  });
});

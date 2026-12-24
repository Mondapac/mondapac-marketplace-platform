import {
  plainContent,
  type ConditionGroup,
  type ConditionTree,
  type DraftContent,
} from '../version-content';
import { needsSecondPerson, versionChanges, worseForMembers } from './version-changes';

// Which way a change goes for members decides the notice and the second person (plan v5.2 section 13).

const aud = (amountMinor: number) => ({ amountMinor, currency: 'AUD' });
const content = (more: Partial<DraftContent> = {}): DraftContent => ({
  ...plainContent('Gold', []),
  offers: [],
  ...more,
});
const spend = (amount: number, days = 90) => ({
  key: 'orders.spend',
  value: { amount: aud(amount), days },
});
const count = (n: number) => ({
  key: 'orders.count',
  value: { count: n, days: 90, minOrder: aud(3_000) },
});
const tree = (mode: ConditionTree['mode'], ...items: ConditionTree['items']): ConditionTree => ({
  mode,
  items,
});
const group = (
  mode: ConditionGroup['mode'],
  ...items: ConditionGroup['items']
): ConditionGroup => ({
  mode,
  items,
});
const benefit = (key: string, value: unknown) => content({ benefits: [{ key, value }] });

/** better, worse of the whole change. */
const effect = (before: Partial<DraftContent>, after: Partial<DraftContent>) => {
  const changes = versionChanges(content(before), content(after));
  return [changes.some((c) => c.better), worseForMembers(changes)];
};
const BETTER = [true, false];
const WORSE = [false, true];
const BOTH = [true, true];

describe('versionChanges', () => {
  it('says nothing about the same content, whatever the order of its keys', () => {
    const a = benefit('delivery.free', { minimum: aud(7_900), perMonth: null });
    const b = benefit('delivery.free', { perMonth: null, minimum: aud(7_900) });
    expect(versionChanges(a, b)).toEqual([]);
  });

  it('names what changed with both values; a text is neither better nor worse', () => {
    const after = content({
      presentation: { ...content().presentation, names: { en: 'Gold plus' } },
    });
    expect(versionChanges(content(), after)).toEqual([
      {
        part: 'presentation',
        key: 'names',
        before: { en: 'Gold' },
        after: { en: 'Gold plus' },
        better: false,
        worse: false,
        price: false,
      },
    ]);
  });

  it.each([
    [
      'a lower minimum',
      { minimum: aud(8_900), perMonth: 8 },
      { minimum: aud(7_900), perMonth: 8 },
      BETTER,
    ],
    [
      'a higher minimum',
      { minimum: aud(7_900), perMonth: 8 },
      { minimum: aud(8_900), perMonth: 8 },
      WORSE,
    ],
    [
      'no monthly limit any more',
      { minimum: aud(1), perMonth: 8 },
      { minimum: aud(1), perMonth: null },
      BETTER,
    ],
    [
      'one better and one worse',
      { minimum: aud(8_900), perMonth: 8 },
      { minimum: aud(7_900), perMonth: 4 },
      BOTH,
    ],
    ['a value that cannot be read', 'x', { minimum: aud(7_900), perMonth: 4 }, BOTH],
  ])('judges a benefit field by field: %s', (_name, before, after, expected) => {
    const changes = versionChanges(
      benefit('delivery.free', before),
      benefit('delivery.free', after),
    );
    expect(changes).toHaveLength(1);
    expect([changes[0]!.better, changes[0]!.worse]).toEqual(expected);
  });

  it('judges a list by what is in it, not by its length', () => {
    const day = (...weekdays: string[]) =>
      benefit('wallet.member-day', { rateBps: 500, weekdays, perOrder: aud(500) });
    const swap = versionChanges(day('WED'), day('THU'));
    expect(swap[0]).toMatchObject({ better: true, worse: true });
    expect(versionChanges(day('WED'), day('WED', 'THU'))[0]).toMatchObject({
      better: true,
      worse: false,
    });
  });

  it('calls a benefit that is new better, one that is gone worse, and an unknown one both', () => {
    const some = { benefits: [{ key: 'commission.rate', value: { rateBps: 1_500 } }] };
    expect(effect({}, some)).toEqual(BETTER);
    expect(effect(some, {})).toEqual(WORSE);
    const later = (n: number) => ({ benefits: [{ key: 'later.piece', value: { n } }] });
    expect(effect(later(1), later(2))).toEqual(BOTH);
  });

  it.each<[string, ConditionTree, ConditionTree, unknown]>([
    ['a lower amount', tree('any', spend(50_000)), tree('any', spend(40_000)), BETTER],
    ['a higher amount', tree('any', spend(50_000)), tree('any', spend(60_000)), WORSE],
    ['fewer days', tree('any', spend(50_000, 90)), tree('any', spend(50_000, 60)), WORSE],
    ['another way in', tree('any', spend(1)), tree('any', spend(1), count(5)), BETTER],
    ['a second condition to meet', tree('all', spend(1)), tree('all', spend(1), count(5)), WORSE],
    ['one of two dropped (any)', tree('any', spend(1), count(5)), tree('any', spend(1)), WORSE],
    ['one of two dropped (all)', tree('all', spend(1), count(5)), tree('all', spend(1)), BETTER],
    ['all to any', tree('all', spend(1), count(5)), tree('any', spend(1), count(5)), BETTER],
    ['any to all', tree('any', spend(1), count(5)), tree('all', spend(1), count(5)), WORSE],
    ['one replaced by another', tree('any', spend(1)), tree('any', count(5)), BOTH],
    ['a group', tree('any', spend(1)), tree('any', group('all', spend(1), count(5))), BOTH],
    ['the first way in', tree('any'), tree('any', spend(1)), BETTER],
    ['the last way in', tree('any', spend(1)), tree('any'), WORSE],
  ])('judges entry conditions: %s', (_name, before, after, expected) => {
    expect(effect({ entryConditions: before }, { entryConditions: after })).toEqual(expected);
  });

  it('reads an empty tree by its part: everyone for an audience, the entry conditions for staying', () => {
    const some = tree('all', { key: 'customers.account-age', value: { minDays: 30 } });
    expect(effect({}, { audience: some })).toEqual(WORSE);
    expect(effect({ audience: some }, {})).toEqual(BETTER);
    expect(effect({}, { stayConditions: some })).toEqual(BOTH);
    // Two empty trees say the same.
    expect(effect({}, { stayConditions: tree('any') })).toEqual([false, false]);
  });

  it('judges the length, the grace days and the offers', () => {
    const life = (lengthDays: number | null, graceDays = 0) => ({
      lifeCycle: { lengthDays, graceDays, reminderDays: [] },
    });
    expect(effect(life(90), life(null))).toEqual(BETTER);
    expect(effect(life(90), life(60))).toEqual(WORSE);
    expect(effect(life(90, 0), life(90, 7))).toEqual(BETTER);
    const pass = (amount: number, months = 12) => ({
      offers: [{ kind: 'pass' as const, price: aud(amount), months, trialDays: 0, capacity: null }],
    });
    expect(effect(pass(9_900), pass(7_900))).toEqual(BETTER);
    expect(effect(pass(9_900), pass(10_900))).toEqual(WORSE);
  });

  it('wants a second person for a raise, a lower condition and any price or rate, up or down', () => {
    const second = (before: Partial<DraftContent>, after: Partial<DraftContent>) =>
      needsSecondPerson(versionChanges(content(before), content(after)));
    const rate = (rateBps: number) => ({
      benefits: [{ key: 'commission.rate', value: { rateBps } }],
    });
    expect(second(rate(1_500), rate(1_800))).toBe(true);
    expect(second(rate(1_800), rate(1_500))).toBe(true);
    expect(second({}, {})).toBe(false);
    const free = (perMonth: number) => ({
      benefits: [{ key: 'delivery.free', value: { minimum: aud(1), perMonth } }],
    });
    expect(second(free(8), free(4))).toBe(false);
    expect(second(free(4), free(8))).toBe(true);
  });

  it('counts everything a first version gives as better, and nothing as worse', () => {
    const first = versionChanges(
      null,
      content({
        entryConditions: tree('any', spend(1)),
        benefits: [{ key: 'commission.rate', value: { rateBps: 1_500 } }],
      }),
    );
    expect(first.map(({ part }) => part)).toEqual(
      expect.arrayContaining(['presentation', 'entryConditions', 'benefits']),
    );
    expect(worseForMembers(first)).toBe(false);
    expect(needsSecondPerson(first)).toBe(true);
  });
});

import { err, ok } from '@mondapac/shared-kernel';
import { parseGroupRule, RULE_CONDITIONS, sameRule } from './customer-group-rule';

const CAT = '01990000-0000-7000-8000-0000000000c1';
const CAT2 = '01990000-0000-7000-8000-0000000000c2';
const NONE = {
  v: 1,
  orders: null,
  recentOrders: null,
  lastOrder: null,
  areas: null,
  categories: null,
};
const refused = (path: string, code: string) => err({ path, code });

describe('the conditions of a rule-based customer group', () => {
  it.each([
    ['newcomer', { orders: { max: 0 } }, { orders: { min: null, max: 0 } }],
    [
      'bought once',
      { orders: { min: 1, max: 1 }, lastOrder: { olderThanDays: 14 } },
      { orders: { min: 1, max: 1 }, lastOrder: { olderThanDays: 14, withinDays: null } },
    ],
    ['loyal', { recentOrders: { min: 3, days: 90 } }, { recentOrders: { min: 3, days: 90 } }],
    [
      'leaving',
      { lastOrder: { olderThanDays: 60 } },
      { lastOrder: { olderThanDays: 60, withinDays: null } },
    ],
    [
      'region',
      { areas: { codes: ['b-area', 'a-area', 'b-area'], days: 180 } },
      { areas: { codes: ['a-area', 'b-area'], days: 180 } },
    ],
    [
      'category',
      { categories: { ids: [CAT2, CAT], days: 365 } },
      { categories: { ids: [CAT, CAT2], days: 365 } },
    ],
  ])('reads the %s group of the plan', (_name, input, expected) => {
    expect(parseGroupRule(input)).toEqual(ok({ ...NONE, ...expected }));
  });

  it('reads back what it wrote', () => {
    const rule = parseGroupRule({ v: 1, orders: { min: 2 }, lastOrder: { withinDays: 30 } });
    if (!rule.ok) throw new Error('refused');
    const again = parseGroupRule(JSON.parse(JSON.stringify(rule.value)));
    expect(again).toEqual(rule);
    expect(sameRule(rule.value, again.ok ? again.value : null)).toBe(true);
    expect(sameRule(rule.value, null)).toBe(false);
  });

  it('knows only purchases, places and categories: nothing about who the customer is', () => {
    // The red line of the plan. A new condition changes this list, and needs the owner's word.
    expect([...RULE_CONDITIONS]).toEqual([
      'orders',
      'recentOrders',
      'lastOrder',
      'areas',
      'categories',
    ]);
    for (const key of ['cultures', 'diets', 'allergens', 'certifications', 'language', 'religion'])
      expect(parseGroupRule({ orders: { min: 1 }, [key]: ['x'] })).toEqual(
        refused(`rule.${key}`, 'unknown'),
      );
  });

  it.each([
    [undefined, 'rule', 'type'],
    [[], 'rule', 'type'],
    [{}, 'rule', 'required'],
    [{ orders: null }, 'rule', 'required'],
    [{ v: 2, orders: { min: 1 } }, 'rule.v', 'unknown'],
    [{ orders: {} }, 'rule.orders', 'required'],
    // No bound at all: "0 orders or more" would be everybody.
    [{ orders: { min: 0 } }, 'rule.orders.min', 'range'],
    [{ orders: { max: -1 } }, 'rule.orders.max', 'range'],
    [{ orders: { min: 1.5 } }, 'rule.orders.min', 'type'],
    [{ orders: { min: '1' } }, 'rule.orders.min', 'type'],
    [{ orders: { min: 3, max: 2 } }, 'rule.orders.max', 'range'],
    [{ orders: { min: 1, over: 2 } }, 'rule.orders.over', 'unknown'],
    [{ recentOrders: { min: 0, days: 90 } }, 'rule.recentOrders.min', 'range'],
    [{ recentOrders: { min: 21, days: 90 } }, 'rule.recentOrders.min', 'range'],
    [{ recentOrders: { min: 3 } }, 'rule.recentOrders.days', 'required'],
    [{ recentOrders: { min: 3, days: 366 } }, 'rule.recentOrders.days', 'range'],
    [{ lastOrder: {} }, 'rule.lastOrder', 'required'],
    [{ lastOrder: { olderThanDays: 0 } }, 'rule.lastOrder.olderThanDays', 'range'],
    [{ lastOrder: { olderThanDays: 60, withinDays: 60 } }, 'rule.lastOrder.withinDays', 'range'],
    [{ areas: { codes: [], days: 30 } }, 'rule.areas.codes', 'required'],
    [{ areas: { codes: ['Not a code'], days: 30 } }, 'rule.areas.codes', 'format'],
    [
      { areas: { codes: Array.from({ length: 21 }, (_, n) => `a${n}`), days: 30 } },
      'rule.areas.codes',
      'too-many',
    ],
    [{ areas: { codes: ['brisbane'] } }, 'rule.areas.days', 'required'],
    [{ categories: { ids: ['x'], days: 30 } }, 'rule.categories.ids', 'format'],
    [{ categories: { ids: CAT, days: 30 } }, 'rule.categories.ids', 'type'],
  ])('refuses %j at %s (%s)', (input, path, code) => {
    expect(parseGroupRule(input)).toEqual(refused(path, code));
  });
});

import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';

// The conditions of a rule-based customer group (marketing plan section 12, PR 5.2): a closed
// document, every condition joined by AND, at least one required. Pure: reading and writing it.
//
// RED LINE (marketing plan section 12): a customer's religion, ethnicity or health is never
// guessed. There is no condition on food preferences, cultures, diets, allergens, certifications
// or language here, and none may be added. The keys below are the whole list.

/** Conditions look back at most this many days: facts older than this are not kept. */
export const RULE_DAYS_MAX = 365;
/** The most recent orders kept per customer, so the most "orders in N days" can ask for. */
export const RULE_RECENT_ORDERS_MAX = 20;
export const RULE_ORDERS_MAX = 10_000;
export const RULE_AREAS_MAX = 20;
export const RULE_CATEGORIES_MAX = 20;
/** Rule groups one Market may have, archived ones included: each is counted live on every list. */
export const RULE_GROUPS_PER_MARKET_MAX = 50;

const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export interface CustomerGroupRule {
  readonly v: 1;
  /** Paid orders ever: from `min`, up to `max` (null: no bound). */
  readonly orders: { readonly min: number | null; readonly max: number | null } | null;
  /** At least `min` paid orders in the last `days` days. */
  readonly recentOrders: { readonly min: number; readonly days: number } | null;
  /** The last paid order: more than `olderThanDays` ago, and not before `withinDays` ago. */
  readonly lastOrder: {
    readonly olderThanDays: number | null;
    readonly withinDays: number | null;
  } | null;
  /** A paid delivery to any of these ServiceAreas in the last `days` days. */
  readonly areas: { readonly codes: readonly string[]; readonly days: number } | null;
  /** A paid order from any of these categories, subcategories included, in the last `days` days. */
  readonly categories: { readonly ids: readonly Id<'Category'>[]; readonly days: number } | null;
}

export const RULE_CONDITIONS = [
  'orders',
  'recentOrders',
  'lastOrder',
  'areas',
  'categories',
] as const satisfies readonly (keyof CustomerGroupRule)[];

/** The first thing wrong with a rule: the field and a code. */
export interface RuleFailure {
  readonly path: string;
  readonly code: string;
}

type Read<T> = Result<T, RuleFailure>;
const refuse = (path: string, code: string) => err({ path, code });

function fieldsOf(
  value: unknown,
  path: string,
  keys: readonly string[],
): Read<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return refuse(path, 'type');
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) return refuse(`${path}.${key}`, 'unknown');
  }
  return ok(value as Record<string, unknown>);
}

function wholeNumber(value: unknown, path: string, min: number, max: number): Read<number> {
  if (value === undefined || value === null) return refuse(path, 'required');
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return refuse(path, 'type');
  return value < min || value > max ? refuse(path, 'range') : ok(value);
}

function optionalNumber(
  value: unknown,
  path: string,
  min: number,
  max: number,
): Read<number | null> {
  return value === undefined || value === null ? ok(null) : wholeNumber(value, path, min, max);
}

function distinctList<T extends string>(
  value: unknown,
  path: string,
  max: number,
  read: (item: string) => T | null,
): Read<readonly T[]> {
  if (!Array.isArray(value)) return refuse(path, 'type');
  if (value.length === 0) return refuse(path, 'required');
  if (value.length > max) return refuse(path, 'too-many');
  const out = new Set<T>();
  for (const item of value as readonly unknown[]) {
    const known = typeof item === 'string' ? read(item) : null;
    if (known === null) return refuse(path, 'format');
    out.add(known);
  }
  return ok([...out].sort());
}

const categoryId = (item: string): Id<'Category'> | null => {
  const parsed = parseId<'Category'>(item);
  return parsed.ok ? parsed.value : null;
};

function parseOrders(value: unknown): Read<NonNullable<CustomerGroupRule['orders']>> {
  const path = 'rule.orders';
  const fields = fieldsOf(value, path, ['min', 'max']);
  if (!fields.ok) return fields;
  const min = optionalNumber(fields.value['min'], `${path}.min`, 1, RULE_ORDERS_MAX);
  if (!min.ok) return min;
  const max = optionalNumber(fields.value['max'], `${path}.max`, 0, RULE_ORDERS_MAX);
  if (!max.ok) return max;
  if (min.value === null && max.value === null) return refuse(path, 'required');
  if (min.value !== null && max.value !== null && min.value > max.value) {
    return refuse(`${path}.max`, 'range');
  }
  return ok({ min: min.value, max: max.value });
}

function parseRecentOrders(value: unknown): Read<NonNullable<CustomerGroupRule['recentOrders']>> {
  const path = 'rule.recentOrders';
  const fields = fieldsOf(value, path, ['min', 'days']);
  if (!fields.ok) return fields;
  const min = wholeNumber(fields.value['min'], `${path}.min`, 1, RULE_RECENT_ORDERS_MAX);
  if (!min.ok) return min;
  const days = wholeNumber(fields.value['days'], `${path}.days`, 1, RULE_DAYS_MAX);
  return days.ok ? ok({ min: min.value, days: days.value }) : days;
}

function parseLastOrder(value: unknown): Read<NonNullable<CustomerGroupRule['lastOrder']>> {
  const path = 'rule.lastOrder';
  const fields = fieldsOf(value, path, ['olderThanDays', 'withinDays']);
  if (!fields.ok) return fields;
  const older = optionalNumber(
    fields.value['olderThanDays'],
    `${path}.olderThanDays`,
    1,
    RULE_DAYS_MAX,
  );
  if (!older.ok) return older;
  const within = optionalNumber(fields.value['withinDays'], `${path}.withinDays`, 1, RULE_DAYS_MAX);
  if (!within.ok) return within;
  if (older.value === null && within.value === null) return refuse(path, 'required');
  if (older.value !== null && within.value !== null && older.value >= within.value) {
    return refuse(`${path}.withinDays`, 'range');
  }
  return ok({ olderThanDays: older.value, withinDays: within.value });
}

function parseAreas(value: unknown): Read<NonNullable<CustomerGroupRule['areas']>> {
  const path = 'rule.areas';
  const fields = fieldsOf(value, path, ['codes', 'days']);
  if (!fields.ok) return fields;
  const codes = distinctList(fields.value['codes'], `${path}.codes`, RULE_AREAS_MAX, (item) =>
    AREA_CODE.test(item) ? item : null,
  );
  if (!codes.ok) return codes;
  const days = wholeNumber(fields.value['days'], `${path}.days`, 1, RULE_DAYS_MAX);
  return days.ok ? ok({ codes: codes.value, days: days.value }) : days;
}

function parseCategories(value: unknown): Read<NonNullable<CustomerGroupRule['categories']>> {
  const path = 'rule.categories';
  const fields = fieldsOf(value, path, ['ids', 'days']);
  if (!fields.ok) return fields;
  const ids = distinctList(fields.value['ids'], `${path}.ids`, RULE_CATEGORIES_MAX, categoryId);
  if (!ids.ok) return ids;
  const days = wholeNumber(fields.value['days'], `${path}.days`, 1, RULE_DAYS_MAX);
  return days.ok ? ok({ ids: ids.value, days: days.value }) : days;
}

function part<T>(value: unknown, read: (value: unknown) => Read<T>): Read<T | null> {
  return value === undefined || value === null ? ok(null) : read(value);
}

/**
 * A rule from a request, or from the store: a closed document with at least one condition. Lists
 * come back sorted and without repeats, so equal rules are equal documents.
 */
export function parseGroupRule(value: unknown): Read<CustomerGroupRule> {
  const fields = fieldsOf(value, 'rule', ['v', ...RULE_CONDITIONS]);
  if (!fields.ok) return fields;
  const { v } = fields.value;
  if (v !== undefined && v !== 1) return refuse('rule.v', 'unknown');
  const orders = part(fields.value['orders'], parseOrders);
  if (!orders.ok) return orders;
  const recentOrders = part(fields.value['recentOrders'], parseRecentOrders);
  if (!recentOrders.ok) return recentOrders;
  const lastOrder = part(fields.value['lastOrder'], parseLastOrder);
  if (!lastOrder.ok) return lastOrder;
  const areas = part(fields.value['areas'], parseAreas);
  if (!areas.ok) return areas;
  const categories = part(fields.value['categories'], parseCategories);
  if (!categories.ok) return categories;
  const rule: CustomerGroupRule = {
    v: 1,
    orders: orders.value,
    recentOrders: recentOrders.value,
    lastOrder: lastOrder.value,
    areas: areas.value,
    categories: categories.value,
  };
  return RULE_CONDITIONS.every((key) => rule[key] === null) ? refuse('rule', 'required') : ok(rule);
}

/** Whether two rules say the same ({@link parseGroupRule} gives one form per rule). */
export function sameRule(a: CustomerGroupRule | null, b: CustomerGroupRule | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

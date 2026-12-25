// The conditions of a group whose members follow from their orders (marketing plan section 12,
// PR 5.2), as the API reads them, and the form an admin fills them in with.
//
// RED LINE (marketing plan section 12): a customer's religion, ethnicity or health is never
// guessed. The API refuses any other condition than these five; do not add one here.

export const RULE_DAYS_MAX = 365;
export const RULE_RECENT_ORDERS_MAX = 20;
export const RULE_ORDERS_MAX = 10_000;
export const RULE_AREAS_MAX = 20;
export const RULE_CATEGORIES_MAX = 20;

/** The `rule` of a group: all of its conditions must hold. */
export interface GroupRule {
  readonly v: 1;
  readonly orders: { readonly min: number | null; readonly max: number | null } | null;
  readonly recentOrders: { readonly min: number; readonly days: number } | null;
  readonly lastOrder: {
    readonly olderThanDays: number | null;
    readonly withinDays: number | null;
  } | null;
  readonly areas: { readonly codes: readonly string[]; readonly days: number } | null;
  readonly categories: { readonly ids: readonly string[]; readonly days: number } | null;
}

export const CONDITIONS = ['orders', 'recentOrders', 'lastOrder', 'areas', 'categories'] as const;
export type Condition = (typeof CONDITIONS)[number];

/** The conditions as typed: numbers stay text, and a condition switched off keeps its values. */
export interface RuleForm {
  readonly on: Readonly<Record<Condition, boolean>>;
  readonly ordersMin: string;
  readonly ordersMax: string;
  readonly recentMin: string;
  readonly recentDays: string;
  readonly olderThanDays: string;
  readonly withinDays: string;
  readonly areaCodes: readonly string[];
  readonly areaDays: string;
  readonly categoryIds: readonly string[];
  readonly categoryDays: string;
}

export type RuleField = Exclude<keyof RuleForm, 'on'> | 'on';
/** What is wrong with a field; a key under `customers.groups.rule.error`. */
export type RuleProblem =
  'required' | 'range' | 'below' | 'not-more' | 'one-of' | 'pick' | 'none-on';
export type RuleErrors = Partial<Record<RuleField, RuleProblem>>;

const OFF: Readonly<Record<Condition, boolean>> = {
  orders: false,
  recentOrders: false,
  lastOrder: false,
  areas: false,
  categories: false,
};

export const EMPTY_RULE_FORM: RuleForm = {
  on: OFF,
  ordersMin: '',
  ordersMax: '',
  recentMin: '',
  recentDays: '',
  olderThanDays: '',
  withinDays: '',
  areaCodes: [],
  areaDays: '180',
  categoryIds: [],
  categoryDays: '180',
};

/** The ready groups of the marketing plan: each fills the form, and every value can be changed. */
export const STARTING_POINTS = [
  'newcomer',
  'bought-once',
  'loyal',
  'leaving',
  'region',
  'category',
] as const;
export type StartingPoint = (typeof STARTING_POINTS)[number];

const START: Readonly<Record<StartingPoint, Partial<RuleForm>>> = {
  newcomer: { on: { ...OFF, orders: true }, ordersMax: '0' },
  'bought-once': {
    on: { ...OFF, orders: true, lastOrder: true },
    ordersMin: '1',
    ordersMax: '1',
    olderThanDays: '14',
  },
  loyal: { on: { ...OFF, recentOrders: true }, recentMin: '3', recentDays: '90' },
  leaving: { on: { ...OFF, lastOrder: true }, olderThanDays: '60' },
  region: { on: { ...OFF, areas: true } },
  category: { on: { ...OFF, categories: true } },
};

export const formOfStart = (start: StartingPoint): RuleForm => ({
  ...EMPTY_RULE_FORM,
  ...START[start],
});

const text = (value: number | null | undefined): string =>
  value === null || value === undefined ? '' : String(value);

/** The form of a saved rule. */
export function ruleFormOf(rule: GroupRule): RuleForm {
  return {
    on: {
      orders: rule.orders !== null,
      recentOrders: rule.recentOrders !== null,
      lastOrder: rule.lastOrder !== null,
      areas: rule.areas !== null,
      categories: rule.categories !== null,
    },
    ordersMin: text(rule.orders?.min),
    ordersMax: text(rule.orders?.max),
    recentMin: text(rule.recentOrders?.min),
    recentDays: text(rule.recentOrders?.days),
    olderThanDays: text(rule.lastOrder?.olderThanDays),
    withinDays: text(rule.lastOrder?.withinDays),
    areaCodes: rule.areas?.codes ?? [],
    areaDays: rule.areas === null ? EMPTY_RULE_FORM.areaDays : text(rule.areas.days),
    categoryIds: rule.categories?.ids ?? [],
    categoryDays:
      rule.categories === null ? EMPTY_RULE_FORM.categoryDays : text(rule.categories.days),
  };
}

/** The rule the form says, or what is wrong with it. */
export function readRuleForm(
  form: RuleForm,
):
  | { readonly ok: true; readonly rule: GroupRule }
  | { readonly ok: false; readonly errors: RuleErrors } {
  const errors: { -readonly [Field in RuleField]?: RuleProblem } = {};
  type NumberField = Exclude<RuleField, 'on' | 'areaCodes' | 'categoryIds'>;
  const optional = (field: NumberField, min: number, max: number): number | null => {
    const typed = form[field].trim();
    if (typed === '') return null;
    const value = /^\d{1,6}$/u.test(typed) ? Number(typed) : Number.NaN;
    if (value >= min && value <= max) return value;
    errors[field] = 'range';
    return null;
  };
  const required = (field: NumberField, max: number): number => {
    if (form[field].trim() === '') errors[field] = 'required';
    return optional(field, 1, max) ?? 0;
  };
  const { on } = form;
  const orders = on.orders
    ? {
        min: optional('ordersMin', 1, RULE_ORDERS_MAX),
        max: optional('ordersMax', 0, RULE_ORDERS_MAX),
      }
    : null;
  if (on.orders && form.ordersMin.trim() === '' && form.ordersMax.trim() === '') {
    errors.ordersMin = 'one-of';
  }
  if (orders !== null && orders.min !== null && orders.max !== null && orders.min > orders.max) {
    errors.ordersMax = 'below';
  }
  const recentOrders = on.recentOrders
    ? {
        min: required('recentMin', RULE_RECENT_ORDERS_MAX),
        days: required('recentDays', RULE_DAYS_MAX),
      }
    : null;
  const lastOrder = on.lastOrder
    ? {
        olderThanDays: optional('olderThanDays', 1, RULE_DAYS_MAX),
        withinDays: optional('withinDays', 1, RULE_DAYS_MAX),
      }
    : null;
  if (on.lastOrder && form.olderThanDays.trim() === '' && form.withinDays.trim() === '') {
    errors.olderThanDays = 'one-of';
  }
  if (
    lastOrder !== null &&
    lastOrder.olderThanDays !== null &&
    lastOrder.withinDays !== null &&
    lastOrder.olderThanDays >= lastOrder.withinDays
  ) {
    errors.withinDays = 'not-more';
  }
  const areas = on.areas
    ? { codes: form.areaCodes, days: required('areaDays', RULE_DAYS_MAX) }
    : null;
  if (on.areas && form.areaCodes.length === 0) errors.areaCodes = 'pick';
  const categories = on.categories
    ? { ids: form.categoryIds, days: required('categoryDays', RULE_DAYS_MAX) }
    : null;
  if (on.categories && form.categoryIds.length === 0) errors.categoryIds = 'pick';
  if (CONDITIONS.every((condition) => !on[condition])) errors.on = 'none-on';
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, rule: { v: 1, orders, recentOrders, lastOrder, areas, categories } };
}

/** One rule in one text, whatever the order its lists were picked in. */
export const ruleKey = (rule: GroupRule): string =>
  JSON.stringify([
    rule.orders,
    rule.recentOrders,
    rule.lastOrder,
    rule.areas && [[...rule.areas.codes].sort(), rule.areas.days],
    rule.categories && [[...rule.categories.ids].sort(), rule.categories.days],
  ]);

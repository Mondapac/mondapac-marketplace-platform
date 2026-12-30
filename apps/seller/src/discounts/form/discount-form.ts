import {
  NO_WEEKLY_HOURS,
  weeklyHoursBody,
  weeklyHoursForm,
  weeklyHoursProblem,
  weeklyHoursProblemOf,
  type WeeklyHours,
  type WeeklyHoursForm,
} from '@mondapac/ui';
import { inputOf, minorOf } from '../../price/money.ts';
import { instantOfZoned, isKnownZone, localOfInstant } from '../../price/zone-time.ts';
import {
  typeOfTerms,
  type BundleItem,
  type DiscountDetail,
  type DiscountStatus,
  type DiscountTerms,
  type DiscountType,
  type FormOptions,
  type PackDateKind,
  type Reward,
  type ShownType,
} from '../types.ts';

// The seller's discount form (marketing plan PR 0.6): what the fields hold as typed, what fails
// before anything is sent, and the body the create, edit and preview routes take. The API checks
// everything again; its answers name their field with the same keys.

/** What a seller makes here, grouped by what the discount is for. */
export const FORM_GROUPS = [
  { goal: 'products', types: ['SELLER_SALE', 'FLASH_SALE', 'NEAR_EXPIRY_SALE'] },
  { goal: 'more', types: ['BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE'] },
  { goal: 'cart', types: ['CART_DISCOUNT', 'CART_CODE', 'GIFT_WITH_PURCHASE'] },
  { goal: 'customers', types: ['NEW_CUSTOMERS', 'RETURNING_CUSTOMERS', 'STORE_FOLLOWER'] },
] as const;
export type FormType = (typeof FORM_GROUPS)[number]['types'][number];
export const FORM_TYPES: readonly FormType[] = FORM_GROUPS.flatMap((group) => [...group.types]);
export const isFormType = (value: unknown): value is FormType =>
  FORM_TYPES.some((type) => type === value);

/** The API's type of a discount made here. */
const API_TYPE: Readonly<Partial<Record<FormType, DiscountType>>> = {
  NEAR_EXPIRY_SALE: 'FLASH_SALE',
  NEW_CUSTOMERS: 'CUSTOMER_GROUP',
  RETURNING_CUSTOMERS: 'CUSTOMER_GROUP',
};
const apiTypeOf = (type: FormType): DiscountType => API_TYPE[type] ?? (type as DiscountType);

/** Whether the Market has this type switched on; the others need no switch of their own. */
export const isOffered = (
  type: ShownType,
  options: Pick<FormOptions, 'gifts' | 'shopCustomerGroups' | 'nearExpirySale'>,
): boolean => {
  if (type === 'GIFT_WITH_PURCHASE') return options.gifts;
  if (type === 'NEAR_EXPIRY_SALE') return options.nearExpirySale;
  if (type === 'NEW_CUSTOMERS' || type === 'RETURNING_CUSTOMERS') return options.shopCustomerGroups;
  return true;
};

export const MAX_PRODUCTS = 500;
export const MAX_BUNDLE_ITEMS = 20;
export const MAX_NAME = 120;
/** The most units one count of a rule may hold (buy, get, a set, a bundle's product, repeats). */
const MAX_UNITS = 1000;
/** The most free units of a gift in one order. */
const MAX_GIFT_UNITS = 10;
/** The longest time without an order that the API takes. */
const MAX_DAYS = 3650;
const MAX_COUNT = 2_000_000_000;
const CODE = /^[A-Z0-9][A-Z0-9-]{3,31}$/;

/** Everything the page holds, as typed. A field its type does not have is not sent. */
export interface DiscountForm {
  readonly type: FormType;
  readonly name: string;
  readonly code: string;
  readonly kind: Reward['kind'];
  readonly percent: string;
  /** Off the price; for a gift with purchase the highest price of one gift. */
  readonly amount: string;
  readonly buyQty: string;
  readonly getQty: string;
  readonly groupQty: string;
  readonly groupPrice: string;
  /** A gift with purchase: the free product (`getQty` units of it). */
  readonly giftProductId: string;
  readonly productIds: readonly string[];
  readonly bundle: readonly { readonly productId: string; readonly quantity: string }[];
  readonly minSpend: string;
  readonly maxPerOrder: string;
  /** A cap on the discount itself, shown only for a saved discount that has one. */
  readonly cap: string;
  readonly repeats: string;
  readonly unitLimit: string;
  /** A near-expiry sale: what the pack says, and the day (`2026-10-27`). */
  readonly packKind: PackDateKind | '';
  readonly packDate: string;
  /** Returning customers: the days since their last order from the store. */
  readonly minDays: string;
  readonly budget: string;
  readonly totalUses: string;
  readonly usesPerCustomer: string;
  readonly combinable: boolean;
  /** Wall-clock times (`2026-10-27T09:30`) in the form's zone. */
  readonly startsAt: string;
  readonly endsAt: string;
  /** The hours and weekdays it runs in; a flash sale has none. */
  readonly hours: WeeklyHoursForm;
}

export type FormField =
  Exclude<keyof DiscountForm, 'type' | 'kind' | 'combinable'> | 'bundleQuantity';
/** The fields that hold one text. */
export type TextFieldName = Exclude<
  FormField,
  'giftProductId' | 'productIds' | 'bundle' | 'bundleQuantity' | 'hours'
>;
/** What is wrong, by field: a message id of `discounts.form.error`. */
export type FormProblems = Readonly<Partial<Record<FormField, string>>>;

const oneOf =
  (...types: readonly FormType[]) =>
  (type: FormType): boolean =>
    types.includes(type);
/** "Spend this much in the store, get this product free". */
export const isGift = oneOf('GIFT_WITH_PURCHASE');
/** The discount is on chosen products, so it needs at least one. */
export const needsProducts = oneOf(
  'SELLER_SALE',
  'FLASH_SALE',
  'NEAR_EXPIRY_SALE',
  'BUY_X_GET_Y',
  'MULTI_BUY',
);
/** A number of units, and a real end. */
export const isFlash = oneOf('FLASH_SALE', 'NEAR_EXPIRY_SALE');
export const hasHours = (type: FormType): boolean => !isFlash(type);
export const hasMinSpend = oneOf(
  'CART_DISCOUNT',
  'CART_CODE',
  'NEW_CUSTOMERS',
  'RETURNING_CUSTOMERS',
  'STORE_FOLLOWER',
  'GIFT_WITH_PURCHASE',
);
export const hasRepeats = oneOf('BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE');
/** The seller chooses between a percentage and an amount. */
export const choosesKind = oneOf(
  'SELLER_SALE',
  'FLASH_SALE',
  'NEAR_EXPIRY_SALE',
  'CART_DISCOUNT',
  'CART_CODE',
  'NEW_CUSTOMERS',
  'RETURNING_CUSTOMERS',
  'STORE_FOLLOWER',
);

/** The zone the form reads its times in: the seller's own (ADR-0005), else the Market's. */
export const zoneOf = (
  options: FormOptions,
  sellerZone: string | null,
  saved: DiscountDetail | null,
): string =>
  // A saved flash sale keeps the zone it was written in.
  saved?.flash?.timeZone ??
  (sellerZone !== null && isKnownZone(sellerZone) ? sellerZone : options.timeZone);

export function emptyForm(
  type: FormType,
  zone: string,
  now: string,
  returningDays: number | null = null,
): DiscountForm {
  return {
    type,
    name: '',
    code: '',
    kind: type === 'BUNDLE' || isGift(type) ? 'FIXED' : 'PERCENT',
    // "Get" is free unless the seller says otherwise.
    percent: type === 'BUY_X_GET_Y' ? '100' : '',
    amount: '',
    buyQty: '',
    getQty: type === 'BUY_X_GET_Y' || isGift(type) ? '1' : '',
    groupQty: '',
    groupPrice: '',
    giftProductId: '',
    productIds: [],
    bundle: [],
    minSpend: '',
    maxPerOrder: '',
    cap: '',
    repeats: '',
    unitLimit: '',
    packKind: '',
    packDate: '',
    minDays: type === 'RETURNING_CUSTOMERS' && returningDays !== null ? String(returningDays) : '',
    budget: '',
    totalUses: '',
    usesPerCustomer: type === 'CART_CODE' || type === 'RETURNING_CUSTOMERS' ? '1' : '',
    combinable: true,
    startsAt: localOfInstant(now, zone),
    endsAt: '',
    hours: NO_WEEKLY_HOURS,
  };
}

/**
 * Whether this form can open a saved discount: of a type made here, and not rejected. The pages also
 * keep out one for whole categories or brands (`isForGroups`): saved from this form, which does not
 * know them, it would cover every product of the shop.
 */
export const canEdit = (discount: {
  readonly type: ShownType;
  readonly status: DiscountStatus;
}): boolean => isFormType(discount.type) && discount.status !== 'REJECTED';
export const canDuplicate = (discount: { readonly type: ShownType }): boolean =>
  isFormType(discount.type);

/** Basis points as the text of a percent field ("12.5"). */
const percentText = (bps: number | null): string => (bps === null ? '' : String(bps / 100));

/** The basis points of a typed percent above 0 and up to 100, at most two decimals; else null. */
export function bpsOf(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (match === null) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps > 0 && bps <= 10_000 ? bps : null;
}

/** The fields of a saved discount. */
export function formOf(saved: DiscountDetail, zone: string): DiscountForm {
  const money = (minor: string | null) =>
    minor === null || minor === '0' ? '' : inputOf(minor, saved.currency);
  const count = (value: number | null | undefined) => (value == null ? '' : String(value));
  const multi = saved.type === 'MULTI_BUY';
  const type = typeOfTerms(saved);
  return {
    type: isFormType(type) ? type : 'SELLER_SALE',
    name: saved.name,
    code: saved.code ?? '',
    kind: multi ? 'PERCENT' : saved.reward.kind,
    percent: percentText(saved.reward.bps),
    amount: multi ? '' : money(saved.reward.amountMinor),
    buyQty: count(saved.buyQty),
    getQty: count(saved.getQty),
    groupQty: count(saved.groupQty),
    groupPrice: multi ? money(saved.reward.amountMinor) : '',
    giftProductId: saved.giftProductId ?? '',
    productIds: saved.productIds,
    bundle: saved.bundleItems.map(({ productId, quantity }) => ({
      productId,
      quantity: String(quantity),
    })),
    minSpend: money(saved.minSpendMinor),
    maxPerOrder: money(saved.maxPerOrderMinor),
    cap: money(saved.capMinor),
    repeats: count(saved.maxRepeatsPerOrder),
    unitLimit: count(saved.flash?.unitLimit),
    packKind: saved.flash?.packDate?.kind ?? '',
    packDate: saved.flash?.packDate?.date ?? '',
    minDays: count(saved.segment?.minDaysSinceLastOrder),
    budget: money(saved.budgetMinor),
    totalUses: count(saved.maxTotalUses),
    usesPerCustomer: count(saved.maxUsesPerCustomer),
    combinable: saved.combinable,
    startsAt: localOfInstant(saved.startsAt, zone),
    endsAt: saved.endsAt === null ? '' : localOfInstant(saved.endsAt, zone),
    hours: weeklyHoursForm(saved.hours),
  };
}

/**
 * A copy starts from the old values with no code, running from now with no end. Other packs have
 * another date, so that is typed again too.
 */
export const duplicateOf = (
  saved: DiscountDetail,
  zone: string,
  now: string,
  name: string,
): DiscountForm => ({
  ...formOf(saved, zone),
  name: name.slice(0, MAX_NAME),
  code: '',
  packKind: '',
  packDate: '',
  startsAt: localOfInstant(now, zone),
  endsAt: '',
});

/** The last moment of the day on the pack, on the clock of the form: when a sale of it ends. */
export const endOfPackDay = (date: string): string => (date === '' ? '' : `${date}T23:59`);
/** `YYYY-MM-DD` of a real day the date field can hold. */
const isDay = (text: string): boolean => {
  const day = /^20\d{2}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  // A day that no month has (30 February) reads as another one, or as none.
  return day !== null && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
};

const wholeNumber = (text: string, max: number): number | null => {
  const typed = text.trim();
  if (!/^[0-9]{1,10}$/.test(typed)) return null;
  const value = Number(typed);
  return value >= 1 && value <= max ? value : null;
};

export const isBundleQuantity = (text: string): boolean => wholeNumber(text, MAX_UNITS) !== null;

/**
 * The share of the price the discount takes, as the approval rule reads it: "buy 2, get 1 free" is
 * a third, and a gift is its highest price in the smallest cart that earns it (rounded up). Null for
 * an amount, which has no share until there is a price.
 */
export function headlineBps(form: DiscountForm, currency: string): number | null {
  if (isGift(form.type)) {
    const price = minorOf(form.amount, currency);
    const spend = minorOf(form.minSpend, currency);
    const units = wholeNumber(form.getQty, MAX_GIFT_UNITS);
    if (price === null || spend === null || units === null) return null;
    const value = BigInt(price) * BigInt(units);
    const cart = BigInt(spend) + value;
    return cart === 0n ? null : Number((value * 10_000n + cart - 1n) / cart);
  }
  if (form.type === 'MULTI_BUY' || form.type === 'BUNDLE' || form.kind === 'FIXED') return null;
  const bps = bpsOf(form.percent);
  if (bps === null || form.type !== 'BUY_X_GET_Y') return bps;
  const buy = wholeNumber(form.buyQty, MAX_UNITS);
  const get = wholeNumber(form.getQty, MAX_UNITS);
  return buy === null || get === null ? null : Math.floor((get * bps) / (buy + get));
}

/** Why the discount waits for approval once saved, or null when it goes live on its own (R4). */
export function approvalOf(
  form: DiscountForm,
  options: FormOptions,
): 'NEW_SELLER' | 'HIGH_DISCOUNT' | null {
  if (options.newSeller) return 'NEW_SELLER';
  return (headlineBps(form, options.currency) ?? 0) > options.approvalAboveBps
    ? 'HIGH_DISCOUNT'
    : null;
}

/** What fails now, by field, before anything is sent. */
export function problemsOf(
  form: DiscountForm,
  options: FormOptions,
  zone: string,
  spentMinor = '0',
): FormProblems {
  const problems: Partial<Record<FormField, string>> = {};
  const { type } = form;
  const amount = (field: TextFieldName, required: boolean) => {
    const text = form[field];
    if (text.trim() === '') {
      if (required) problems[field] = 'required';
      return null;
    }
    const minor = minorOf(text, options.currency);
    if (minor === null) problems[field] = 'amount';
    return minor;
  };
  /** A count of units has a small maximum; a number of uses or of units on sale does not. */
  const units = (field: TextFieldName, required: boolean, min = 1) => {
    count(field, required, min);
    if (problems[field] === undefined && form[field].trim() !== '') {
      if (wholeNumber(form[field], MAX_UNITS) === null) problems[field] = 'units';
    }
  };
  const count = (field: TextFieldName, required: boolean, min = 1) => {
    const text = form[field];
    if (text.trim() === '') {
      if (required) problems[field] = 'required';
      return;
    }
    const value = wholeNumber(text, MAX_COUNT);
    if (value === null) problems[field] = 'count';
    else if (value < min) problems[field] = 'two';
  };

  if (form.name.trim() === '') problems.name = 'required';
  else if (form.name.trim().length > MAX_NAME) problems.name = 'too-long';
  if (type === 'CART_CODE') {
    if (form.code.trim() === '') problems.code = 'required';
    else if (!CODE.test(form.code.trim().toUpperCase())) problems.code = 'code';
  }

  if (type === 'BUY_X_GET_Y') {
    units('buyQty', true);
    units('getQty', true);
  }
  if (type === 'MULTI_BUY') {
    units('groupQty', true, 2);
    amount('groupPrice', true);
  } else if (form.kind === 'FIXED') amount('amount', true);
  else if (form.percent.trim() === '') problems.percent = 'required';
  else if (bpsOf(form.percent) === null) problems.percent = 'percent';
  else if ((headlineBps(form, options.currency) ?? 0) > options.sellerMaxDiscountBps) {
    problems[type === 'BUY_X_GET_Y' ? 'getQty' : 'percent'] = 'exceeds-seller-maximum';
  }

  if (isGift(type)) {
    if (form.giftProductId === '') problems.giftProductId = 'gift';
    if (form.getQty.trim() === '') problems.getQty = 'required';
    else if (wholeNumber(form.getQty, MAX_GIFT_UNITS) === null) problems.getQty = 'gift-units';
    if ((headlineBps(form, options.currency) ?? 0) > options.sellerMaxDiscountBps) {
      problems.amount = 'gift-share';
    }
  }
  if (type === 'BUNDLE') {
    if (form.bundle.length < 2) problems.bundle = 'bundle';
    if (form.bundle.some((item) => !isBundleQuantity(item.quantity))) {
      problems.bundleQuantity = 'units';
    }
  } else if (needsProducts(type) && form.productIds.length === 0) problems.productIds = 'products';
  if (isFlash(type)) count('unitLimit', true);
  if (type === 'RETURNING_CUSTOMERS') {
    if (form.minDays.trim() === '') problems.minDays = 'required';
    else if (wholeNumber(form.minDays, MAX_DAYS) === null) problems.minDays = 'days';
  }

  amount('minSpend', isGift(type));
  amount('maxPerOrder', false);
  if (form.kind === 'PERCENT') amount('cap', false);
  const budget = amount('budget', false);
  if (budget !== null && BigInt(budget) < BigInt(spentMinor)) problems.budget = 'below-spent';
  else if (budget !== null && isGift(type)) {
    const price = minorOf(form.amount, options.currency);
    const units = wholeNumber(form.getQty, MAX_GIFT_UNITS);
    if (price !== null && units !== null && BigInt(budget) < BigInt(price) * BigInt(units)) {
      problems.budget = 'below-one-gift';
    }
  }
  if (hasRepeats(type)) units('repeats', false);
  count('totalUses', false);
  count('usesPerCustomer', false);

  const starts = instantOfZoned(form.startsAt, zone);
  const ends = form.endsAt === '' ? null : instantOfZoned(form.endsAt, zone);
  if (form.startsAt === '') problems.startsAt = 'required';
  else if (starts === null) problems.startsAt = 'date';
  if (form.endsAt === '') {
    // The end of a near-expiry sale follows the date on the pack: without one, only that is said.
    if (isFlash(type) && !(type === 'NEAR_EXPIRY_SALE' && form.packDate === '')) {
      problems.endsAt = 'required';
    }
  } else if (ends === null) problems.endsAt = 'date';
  else if (starts !== null && Date.parse(ends) <= Date.parse(starts)) {
    problems.endsAt = 'before-start';
  }
  if (type === 'NEAR_EXPIRY_SALE') {
    if (form.packKind === '') problems.packKind = 'pack-kind';
    if (form.packDate === '') problems.packDate = 'required';
    else if (!isDay(form.packDate)) problems.packDate = 'day';
    else if (endOfPackDay(form.packDate) < form.startsAt) problems.packDate = 'pack-date-past';
    else if (form.endsAt > endOfPackDay(form.packDate)) problems.endsAt ??= 'after-pack-date';
  }
  const hours = hasHours(type) ? weeklyHoursProblem(form.hours) : null;
  if (hours !== null) problems.hours = hours;
  return problems;
}

/** The body of the create, edit and preview routes, from a form with no problems. */
export function requestOf(
  form: DiscountForm,
  options: FormOptions,
  zone: string,
  saved: DiscountDetail | null,
): Record<string, unknown> {
  const { type } = form;
  const minor = (text: string) => minorOf(text, options.currency) ?? undefined;
  const count = (text: string) => wholeNumber(text, MAX_COUNT) ?? undefined;
  // A date that was not touched goes back as it is stored: the field shows no seconds.
  const instant = (local: string, stored: string | null | undefined) =>
    typeof stored === 'string' && localOfInstant(stored, zone) === local
      ? stored
      : (instantOfZoned(local, zone) ?? local);
  const ofType = {
    BUY_X_GET_Y: { buyQty: count(form.buyQty), getQty: count(form.getQty) },
    MULTI_BUY: { groupQty: count(form.groupQty), groupPriceMinor: minor(form.groupPrice) },
    BUNDLE: {
      bundleItems: form.bundle.map((item) => ({
        productId: item.productId,
        quantity: count(item.quantity),
      })),
    },
    CART_CODE: { code: form.code.trim().toUpperCase() },
    FLASH_SALE: { flash: { unitLimit: count(form.unitLimit), timeZone: zone } },
    NEAR_EXPIRY_SALE: {
      flash: {
        unitLimit: count(form.unitLimit),
        timeZone: zone,
        packDate: { kind: form.packKind, date: form.packDate },
      },
    },
    NEW_CUSTOMERS: { segment: { kind: 'SELLER_NEW' } },
    RETURNING_CUSTOMERS: {
      segment: { kind: 'SELLER_RETURNING', minDaysSinceLastOrder: count(form.minDays) },
    },
    GIFT_WITH_PURCHASE: {
      giftProductId: form.giftProductId === '' ? undefined : form.giftProductId,
      getQty: count(form.getQty),
    },
    SELLER_SALE: {},
    CART_DISCOUNT: {},
    STORE_FOLLOWER: {},
  }[type];
  return {
    type: apiTypeOf(type),
    name: form.name.trim(),
    funding: 'SELLER',
    ...ofType,
    ...(type === 'MULTI_BUY'
      ? {}
      : {
          reward:
            form.kind === 'PERCENT'
              ? { kind: 'PERCENT', bps: bpsOf(form.percent) ?? 0 }
              : { kind: 'FIXED', amountMinor: minor(form.amount) },
        }),
    ...(type === 'BUNDLE' ? {} : { productIds: form.productIds }),
    minSpendMinor: minor(form.minSpend),
    ...(form.kind === 'PERCENT' && type !== 'MULTI_BUY' ? { capMinor: minor(form.cap) } : {}),
    ...(isGift(type) ? {} : { maxPerOrderMinor: minor(form.maxPerOrder) }),
    ...(hasRepeats(type) ? { maxRepeatsPerOrder: count(form.repeats) } : {}),
    budgetMinor: minor(form.budget),
    maxTotalUses: count(form.totalUses),
    // Nobody has two first orders.
    maxUsesPerCustomer: type === 'NEW_CUSTOMERS' ? 1 : count(form.usesPerCustomer),
    combinable: form.combinable,
    startsAt: instant(form.startsAt, saved?.startsAt),
    ...(form.endsAt === '' ? {} : { endsAt: instant(form.endsAt, saved?.endsAt) }),
    ...(hasHours(type) ? { hours: weeklyHoursBody(form.hours) } : {}),
  };
}

const FIELD_OF: Readonly<Record<string, FormField>> = {
  name: 'name',
  code: 'code',
  buyQty: 'buyQty',
  getQty: 'getQty',
  giftProductId: 'giftProductId',
  groupQty: 'groupQty',
  groupPriceMinor: 'groupPrice',
  bundleItems: 'bundle',
  productIds: 'productIds',
  minSpendMinor: 'minSpend',
  capMinor: 'cap',
  maxPerOrderMinor: 'maxPerOrder',
  maxRepeatsPerOrder: 'repeats',
  flash: 'unitLimit',
  segment: 'minDays',
  budgetMinor: 'budget',
  maxTotalUses: 'totalUses',
  maxUsesPerCustomer: 'usesPerCustomer',
  startsAt: 'startsAt',
  endsAt: 'endsAt',
  hours: 'hours',
};

/** The messages the form has for a refusal; anything else is "Check this value". */
const KNOWN = new Set([
  'required',
  'too-long',
  'claim-term',
  'before-start',
  'exceeds-seller-maximum',
  'below-one-gift',
  'not-sold',
  'after-pack-date',
]);

/** The fields an answer of the API names; `unplaced` when it names one the form does not show. */
export function problemsFromApi(
  fields: readonly { readonly path: string; readonly code: string }[],
  kind: Reward['kind'],
): {
  readonly problems: FormProblems;
  readonly unplaced: boolean;
  /** The Market has switched this type off since the form was opened. */
  readonly switchedOff: boolean;
} {
  const problems: Partial<Record<FormField, string>> = {};
  let unplaced = false;
  let switchedOff = false;
  for (const { path, code } of fields) {
    const root = path.replace(/^promotion\./u, '').split('.')[0] ?? '';
    const field = path.includes('flash.packDate')
      ? 'packDate'
      : root === 'reward'
        ? kind === 'PERCENT'
          ? 'percent'
          : 'amount'
        : FIELD_OF[root];
    if (code === 'unavailable') switchedOff = true;
    else if (field === undefined) unplaced = true;
    else if (field === 'hours') problems.hours ??= weeklyHoursProblemOf(path, code);
    // Only a gift has a share of the cart to answer an amount with.
    else if (field === 'amount' && code === 'exceeds-seller-maximum')
      problems.amount ??= 'gift-share';
    else problems[field] ??= KNOWN.has(code) ? code : 'value';
  }
  return { problems, unplaced, switchedOff };
}

/** The fields the rule in plain words is made of: while one is wrong there is no summary. */
const RULE_FIELDS: readonly FormField[] = [
  'percent',
  'amount',
  'buyQty',
  'getQty',
  'groupQty',
  'groupPrice',
  'bundle',
  'bundleQuantity',
  'unitLimit',
  'packKind',
  'packDate',
  'minDays',
  'hours',
];

/** The terms as the discount's page would show them, for the summary; null while they cannot be. */
export function previewTerms(
  form: DiscountForm,
  options: FormOptions,
  zone: string,
): DiscountTerms | null {
  const problems = problemsOf(form, options, zone);
  const needed = isGift(form.type) ? [...RULE_FIELDS, 'minSpend' as const] : RULE_FIELDS;
  if (needed.some((field) => problems[field] !== undefined)) return null;
  const body = requestOf(form, options, zone, null) as Partial<
    Omit<DiscountTerms, 'reward' | 'bundleItems' | 'hours' | 'flash'>
  > & {
    readonly reward?: Partial<Reward>;
    readonly groupPriceMinor?: string;
    readonly bundleItems?: readonly BundleItem[];
    readonly hours?: Omit<WeeklyHours, 'timeZone'> | null;
    readonly flash?: Partial<NonNullable<DiscountTerms['flash']>>;
  };
  return {
    type: apiTypeOf(form.type),
    code: body.code ?? null,
    currency: options.currency,
    reward: {
      kind: body.reward?.kind ?? 'FIXED',
      bps: body.reward?.bps ?? null,
      amountMinor: body.reward?.amountMinor ?? body.groupPriceMinor ?? null,
    },
    minSpendMinor: body.minSpendMinor ?? null,
    capMinor: body.capMinor ?? null,
    maxPerOrderMinor: body.maxPerOrderMinor ?? null,
    budgetMinor: body.budgetMinor ?? null,
    maxTotalUses: body.maxTotalUses ?? null,
    maxUsesPerCustomer: body.maxUsesPerCustomer ?? null,
    combinable: form.combinable,
    productIds: form.productIds,
    categoryIds: [],
    brandIds: [],
    buyQty: body.buyQty ?? null,
    getQty: body.getQty ?? null,
    giftProductId: body.giftProductId ?? null,
    groupQty: body.groupQty ?? null,
    bundleItems: body.bundleItems ?? [],
    maxRepeatsPerOrder: body.maxRepeatsPerOrder ?? null,
    flash:
      body.flash === undefined
        ? null
        : { unitLimit: 0, timeZone: zone, packDate: null, ...body.flash },
    segment: body.segment ?? null,
    hours:
      body.hours == null || options.hoursTimeZone === null
        ? null
        : { ...body.hours, timeZone: options.hoursTimeZone },
  };
}

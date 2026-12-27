import {
  NO_WEEKLY_HOURS,
  weeklyHoursBody,
  weeklyHoursForm,
  weeklyHoursProblem,
  weeklyHoursProblemOf,
  type WeeklyHours,
  type WeeklyHoursForm,
} from '@mondapac/ui';
import { instantToLocal, localToInstant } from '../../content/slides/zone-time.ts';
import { bpsOf, decimalOf, percentOf } from '../../promotions-settings/form.ts';
import { isMore, parseAmount } from '../../wallet/money.ts';
import {
  GOODS_FIELDS,
  GOODS_KINDS,
  goodsKindOf,
  type GoodsKind,
  type PromotionDetail,
  type PromotionOwner,
  type PromotionStatus,
  type Reward,
} from '../types.ts';

// The admin form of a platform promotion (marketing plan PR 0.4): what the fields hold as typed,
// what fails before anything is sent, and the body the create, edit and test-cart routes take. The
// API checks everything again; its answers name their field with the same keys.

/** What an admin makes here, grouped by what the promotion is for. */
export const FORM_GROUPS = [
  {
    goal: 'cart',
    types: ['CART_CODE', 'CART_DISCOUNT', 'TIERED_CART', 'GIFT_WITH_PURCHASE', 'BATCH_CODE'],
  },
  { goal: 'products', types: ['CO_FUNDED_CAMPAIGN', 'FLASH_SALE'] },
  { goal: 'delivery', types: ['FREE_SHIPPING'] },
  { goal: 'customers', types: ['CUSTOMER_GROUP'] },
] as const;
export type FormType = (typeof FORM_GROUPS)[number]['types'][number];
export const FORM_TYPES: readonly FormType[] = FORM_GROUPS.flatMap((group) => [...group.types]);
export const isFormType = (value: unknown): value is FormType =>
  FORM_TYPES.some((type) => type === value);

/** The segments an admin aims at; a seller's exclusive customers are the seller's own. */
export const SEGMENTS = ['RETURNING_CUSTOMER', 'DELIVERY_ZONE', 'MANUAL_GROUP'] as const;
export type Segment = (typeof SEGMENTS)[number];

export const MAX_TIERS = 10;
/** The most picks of each kind of goods. */
export const MAX_GOODS = { PRODUCT: 500, CATEGORY: 50, BRAND: 50, COLLECTION: 10 } as const;
export const MAX_SELLERS = 100;
export const MAX_ZONES = 50;
export const MAX_GIFT_UNITS = 10;
const MAX_NAME = 120;
const MAX_DAYS = 3650;
const MAX_COUNT = 2_000_000_000;
const CODE = /^[A-Z0-9][A-Z0-9-]{3,31}$/;

/** `GET promotions/admin/form-options`. */
export interface FormOptions {
  readonly currency: string;
  readonly timeZone: string;
  readonly testModeOnly: boolean;
  /** The types that wait for the tax adviser; missing from an API of the release before. */
  readonly testModeTypes?: readonly string[];
  /** Whether the Market has gifts with purchase. */
  readonly gifts: boolean;
  readonly stepUpAboveMinor: string;
  readonly sellerMaxDiscountBps: number;
  readonly codeWarningBps: number;
  readonly returningDays: number | null;
  readonly batchCodes: { readonly maxPerBatch: number; readonly maxPerPromotion: number } | null;
}
/** Whether a promotion of `type` can only be a test: its topic of the tax adviser is closed. */
export const isTestOnly = (options: FormOptions, type: string): boolean =>
  options.testModeTypes?.includes(type) ?? options.testModeOnly;
export const FORM_OPTIONS_PATH = 'promotions/admin/form-options';
export const PREVIEW_PATH = 'promotions/admin/preview-quote';
export const PROMOTIONS_WRITE_PATH = 'promotions/admin/promotions';

/** "Any product", or what names the goods. */
export type GoodsChoice = 'ALL' | GoodsKind;

export interface TierRow {
  readonly threshold: string;
  readonly value: string;
}

/** Everything the page holds, as typed. A field its type does not have stays empty and is not sent. */
export interface PromotionForm {
  readonly type: FormType;
  readonly name: string;
  readonly code: string;
  readonly kind: 'PERCENT' | 'FIXED';
  readonly percent: string;
  readonly amount: string;
  readonly tiers: readonly TierRow[];
  readonly maxPerOrder: string;
  /** A cap on the discount itself, shown only for a saved promotion that has one. */
  readonly cap: string;
  readonly minSpend: string;
  /** What names the goods. The picks of the other kinds stay in the form, and are not sent. */
  readonly goods: GoodsChoice;
  readonly productIds: readonly string[];
  readonly categoryIds: readonly string[];
  readonly brandIds: readonly string[];
  readonly collectionIds: readonly string[];
  readonly sellerIds: readonly string[];
  readonly zones: readonly string[];
  readonly segment: Segment;
  readonly days: string;
  readonly groupId: string;
  /** A gift with purchase: the free product and its units; `amount` is their highest price. */
  readonly giftProductId: string;
  readonly giftUnits: string;
  readonly unitLimit: string;
  readonly budget: string;
  readonly totalUses: string;
  readonly usesPerCustomer: string;
  readonly combinable: boolean;
  readonly split: string;
  readonly testMode: boolean;
  /** Wall-clock times (`2026-10-27T09:30`) in the form's zone. */
  readonly startsAt: string;
  readonly endsAt: string;
  /** The hours and weekdays it runs in; a flash sale has none. */
  readonly hours: WeeklyHoursForm;
}

export type FormField =
  | Exclude<keyof PromotionForm, 'type' | 'tiers'>
  | 'tiers'
  | `tiers.${number}.${'threshold' | 'value'}`;
/** What is wrong, by field: a message id of `promotions.form.error`. */
export type FormProblems = Readonly<Partial<Record<FormField, string>>>;

const isDelivery = (type: FormType) => type === 'FREE_SHIPPING';
export const hasHours = (type: FormType): boolean => type !== 'FLASH_SALE';
export const hasTiers = (type: FormType): boolean => type === 'TIERED_CART';
/** "Spend this much at one store, get this product free". */
export const isGift = (type: FormType): boolean => type === 'GIFT_WITH_PURCHASE';
export const isCode = (type: FormType): boolean => type === 'CART_CODE' || type === 'BATCH_CODE';
/**
 * Whether it is for the members of one customer group only: a customer group discount aimed at a
 * group, or a code with that switch on.
 */
export const hasGroup = (form: Pick<PromotionForm, 'type' | 'segment'>): boolean =>
  (form.type === 'CUSTOMER_GROUP' || isCode(form.type)) && form.segment === 'MANUAL_GROUP';
/** Delivery zones belong to free delivery and to customers by zone. */
export const hasZones = (form: Pick<PromotionForm, 'type' | 'segment'>): boolean =>
  isDelivery(form.type) || (form.type === 'CUSTOMER_GROUP' && form.segment === 'DELIVERY_ZONE');
/** What a type can be aimed at: delivery has no groups, and sellers may not see a collection. */
export const goodsChoices = (type: FormType): readonly GoodsChoice[] => {
  if (isDelivery(type)) return ['ALL', 'PRODUCT'];
  if (type === 'FLASH_SALE') return GOODS_KINDS;
  return [
    'ALL',
    ...GOODS_KINDS.filter((kind) => kind !== 'COLLECTION' || type !== 'CO_FUNDED_CAMPAIGN'),
  ];
};
/** Whether the promotion leaves some products or stores out. */
export const isLimited = (form: Pick<PromotionForm, 'goods' | 'sellerIds'>): boolean =>
  form.goods !== 'ALL' || form.sellerIds.length > 0;
/** The ids that are sent: those of the chosen kind of goods. */
const goodsOf = (form: PromotionForm) => {
  const sent = (kind: GoodsKind) => (form.goods === kind ? form[GOODS_FIELDS[kind]] : []);
  return {
    productIds: sent('PRODUCT'),
    categoryIds: sent('CATEGORY'),
    brandIds: sent('BRAND'),
    collectionIds: sent('COLLECTION'),
  };
};

export function emptyForm(type: FormType, options: FormOptions, now: string): PromotionForm {
  return {
    type,
    name: '',
    code: '',
    kind: isGift(type) ? 'FIXED' : 'PERCENT',
    percent: isDelivery(type) ? '100' : '',
    amount: '',
    tiers: [
      { threshold: '', value: '' },
      { threshold: '', value: '' },
    ],
    maxPerOrder: '',
    cap: '',
    minSpend: '',
    goods: type === 'FLASH_SALE' ? 'PRODUCT' : 'ALL',
    productIds: [],
    categoryIds: [],
    brandIds: [],
    collectionIds: [],
    sellerIds: [],
    zones: [],
    segment: 'RETURNING_CUSTOMER',
    days: options.returningDays === null ? '' : String(options.returningDays),
    groupId: '',
    giftProductId: '',
    giftUnits: isGift(type) ? '1' : '',
    unitLimit: '',
    budget: '',
    totalUses: '',
    usesPerCustomer: type === 'BATCH_CODE' ? '' : '1',
    combinable: true,
    split: '50',
    testMode: isTestOnly(options, type),
    startsAt: instantToLocal(now, options.timeZone),
    endsAt: '',
    hours: NO_WEEKLY_HOURS,
  };
}

/** Whether this form can open a saved promotion: the platform's own, of a type made here. */
export const canEdit = (promotion: {
  readonly type: string;
  readonly seller: PromotionOwner | null;
  readonly status: PromotionStatus;
}): boolean =>
  promotion.seller === null && isFormType(promotion.type) && promotion.status !== 'REJECTED';
export const canDuplicate = (promotion: {
  readonly type: string;
  readonly seller: PromotionOwner | null;
}): boolean => promotion.seller === null && isFormType(promotion.type);

/** The zone the form reads its times in: a saved flash sale keeps the one it was written in. */
export const zoneOf = (options: FormOptions, saved: PromotionDetail | null): string =>
  saved?.flash?.timeZone ?? options.timeZone;

/** The fields of a saved promotion. */
export function formOf(saved: PromotionDetail, options: FormOptions): PromotionForm {
  const { currency } = saved;
  const zone = zoneOf(options, saved);
  const money = (minor: string | null) => (minor === null ? '' : decimalOf(minor, currency));
  const count = (value: number | null) => (value === null ? '' : String(value));
  const kind = saved.tiers[0]?.reward.kind ?? saved.reward.kind;
  const valueOf = (reward: Reward) =>
    reward.kind === 'PERCENT' ? percentOf(reward.bps) : money(reward.amountMinor);
  const segment = SEGMENTS.find((one) => one === saved.segment?.kind) ?? 'RETURNING_CUSTOMER';
  return {
    type: isFormType(saved.type) ? saved.type : 'CART_DISCOUNT',
    name: saved.name,
    code: saved.code ?? '',
    kind,
    percent: saved.reward.kind === 'PERCENT' ? percentOf(saved.reward.bps) : '',
    amount: money(saved.reward.amountMinor),
    tiers: saved.tiers.map((tier) => ({
      threshold: money(tier.thresholdMinor),
      value: valueOf(tier.reward),
    })),
    maxPerOrder: money(saved.maxPerOrderMinor),
    cap: money(saved.capMinor),
    minSpend: money(saved.minSpendMinor),
    goods: goodsKindOf(saved) ?? 'ALL',
    productIds: saved.productIds,
    categoryIds: saved.categoryIds,
    brandIds: saved.brandIds,
    collectionIds: saved.collectionIds,
    sellerIds: saved.sellerIds,
    zones: saved.zones,
    segment,
    days: count(saved.segment?.minDaysSinceLastOrder ?? null),
    groupId: saved.segment?.groupId ?? '',
    giftProductId: saved.giftProductId ?? '',
    giftUnits: isGift(isFormType(saved.type) ? saved.type : 'CART_DISCOUNT')
      ? count(saved.getQty)
      : '',
    unitLimit: count(saved.flash?.unitLimit ?? null),
    budget: money(saved.budgetMinor),
    totalUses: count(saved.maxTotalUses),
    usesPerCustomer: count(saved.maxUsesPerCustomer),
    combinable: saved.combinable,
    split: percentOf(saved.platformSplitBps),
    testMode: saved.testMode || isTestOnly(options, saved.type),
    startsAt: instantToLocal(saved.startsAt, zone),
    endsAt: saved.endsAt === null ? '' : instantToLocal(saved.endsAt, zone),
    hours: weeklyHoursForm(saved.hours),
  };
}

/** A copy starts from the old values with no code, running from now with no end. */
export function duplicateOf(
  saved: PromotionDetail,
  options: FormOptions,
  now: string,
  name: string,
): PromotionForm {
  return {
    ...formOf(saved, options),
    name: name.slice(0, MAX_NAME),
    code: '',
    startsAt: instantToLocal(now, zoneOf(options, null)),
    endsAt: '',
  };
}

/** An amount as typed that may also be zero (a minimum spend). */
function minorOrZero(text: string, currency: string) {
  return /^0+(\.0+)?$/u.test(text.trim())
    ? { ok: true as const, minor: '0' }
    : parseAmount(text, currency);
}

const wholeNumber = (text: string, max: number): number | null => {
  const typed = text.trim();
  if (!/^[0-9]{1,10}$/.test(typed)) return null;
  const value = Number(typed);
  return value >= 1 && value <= max ? value : null;
};

/** What fails now, by field, before anything is sent. */
export function problemsOf(
  form: PromotionForm,
  options: FormOptions,
  zone: string,
  spentMinor = '0',
): FormProblems {
  const problems: Partial<Record<FormField, string>> = {};
  const { currency } = options;
  const { type } = form;
  const amount = (field: FormField, text: string, required: boolean, parse = parseAmount) => {
    if (text.trim() === '' && !required) return null;
    const parsed = parse(text, currency);
    if (parsed.ok) return parsed.minor;
    problems[field] = parsed.problem === 'required' ? 'required' : 'amount';
    return null;
  };
  const percent = (field: FormField, text: string) => {
    if (text.trim() === '') problems[field] = 'required';
    else if (bpsOf(text) === null) problems[field] = 'percent';
  };
  const count = (field: FormField, text: string, max: number, required: boolean) => {
    if (text.trim() === '') {
      if (required) problems[field] = 'required';
    } else if (wholeNumber(text, max) === null) problems[field] = 'count';
  };

  if (form.name.trim() === '') problems.name = 'required';
  else if (form.name.trim().length > MAX_NAME) problems.name = 'too-long';
  if (type === 'CART_CODE') {
    if (form.code.trim() === '') problems.code = 'required';
    else if (!CODE.test(form.code.trim().toUpperCase())) problems.code = 'code';
  }

  if (hasTiers(type)) {
    let before: { threshold: string; value: string } | null = null;
    for (const [index, tier] of form.tiers.entries()) {
      const at = (part: 'threshold' | 'value') => `tiers.${index}.${part}` as const;
      const threshold = amount(at('threshold'), tier.threshold, true);
      let value: string | null;
      if (form.kind === 'PERCENT') {
        percent(at('value'), tier.value);
        value = bpsOf(tier.value)?.toString() ?? null;
      } else {
        value = amount(at('value'), tier.value, true);
        if (value !== null && threshold !== null && !isMore(threshold, value)) {
          problems[at('value')] = 'exceeds-threshold';
        }
      }
      if (threshold === null || value === null) continue;
      if (before !== null) {
        if (!isMore(threshold, before.threshold)) problems[at('threshold')] = 'not-increasing';
        if (!isMore(value, before.value)) problems[at('value')] = 'not-increasing';
      }
      before = { threshold, value };
    }
  } else if (form.kind === 'PERCENT') percent('percent', form.percent);
  else amount('amount', form.amount, true);

  amount('maxPerOrder', form.maxPerOrder, false);
  if (form.kind === 'PERCENT') amount('cap', form.cap, false);
  if (isGift(type)) amount('minSpend', form.minSpend, true);
  else if (!hasTiers(type)) amount('minSpend', form.minSpend, isDelivery(type), minorOrZero);
  const budget = amount('budget', form.budget, true);
  if (budget !== null && isMore(spentMinor, budget)) problems.budget = 'below-spent';
  if (isGift(type)) {
    if (form.giftProductId === '') problems.giftProductId = 'gift';
    count('giftUnits', form.giftUnits, MAX_GIFT_UNITS, true);
    if (problems.giftUnits === 'count') problems.giftUnits = 'gift-units';
    if (form.sellerIds.length !== 1) problems.sellerIds = 'one-store';
    const units = wholeNumber(form.giftUnits, MAX_GIFT_UNITS);
    const price = parseAmount(form.amount, currency);
    if (
      budget !== null &&
      problems.budget === undefined &&
      units !== null &&
      price.ok &&
      BigInt(budget) < BigInt(price.minor) * BigInt(units)
    ) {
      problems.budget = 'below-one-gift';
    }
  }
  count('totalUses', form.totalUses, MAX_COUNT, false);
  count('usesPerCustomer', form.usesPerCustomer, MAX_COUNT, false);
  if (form.goods !== 'ALL' && form[GOODS_FIELDS[form.goods]].length === 0) {
    problems[GOODS_FIELDS[form.goods]] = `goods-${form.goods}`;
  }
  if (type === 'FLASH_SALE') count('unitLimit', form.unitLimit, MAX_COUNT, true);
  if (type === 'CO_FUNDED_CAMPAIGN') {
    percent('split', form.split);
    if (bpsOf(form.split) === 10_000) problems.split = 'split';
  }
  if (type === 'CUSTOMER_GROUP') {
    if (form.segment === 'RETURNING_CUSTOMER') count('days', form.days, MAX_DAYS, true);
    if (form.segment === 'DELIVERY_ZONE' && form.zones.length === 0) problems.zones = 'zones';
  }
  if (hasGroup(form) && form.groupId === '') problems.groupId = 'group';

  const starts = localToInstant(form.startsAt, zone);
  const ends = form.endsAt === '' ? null : localToInstant(form.endsAt, zone);
  if (form.startsAt === '') problems.startsAt = 'required';
  else if (starts === null) problems.startsAt = 'date';
  if (form.endsAt === '') {
    if (type === 'FLASH_SALE') problems.endsAt = 'required';
  } else if (ends === null) problems.endsAt = 'date';
  else if (starts !== null && Date.parse(ends) <= Date.parse(starts)) {
    problems.endsAt = 'before-start';
  }
  const hours = hasHours(type) ? weeklyHoursProblem(form.hours) : null;
  if (hours !== null) problems.hours = hours;
  return problems;
}

/** The body of the create and edit routes, from a form with no problems. */
export function requestOf(
  form: PromotionForm,
  options: FormOptions,
  saved: PromotionDetail | null,
): Record<string, unknown> {
  const { currency } = options;
  const { type } = form;
  const zone = zoneOf(options, saved);
  const minor = (text: string) => {
    const parsed = parseAmount(text, currency);
    return parsed.ok ? parsed.minor : undefined;
  };
  const minSpend = minorOrZero(form.minSpend, currency);
  const count = (text: string) => wholeNumber(text, MAX_COUNT) ?? undefined;
  const rewardOf = (percent: string, amount: string) =>
    form.kind === 'PERCENT'
      ? { kind: 'PERCENT', bps: bpsOf(percent) ?? 0 }
      : { kind: 'FIXED', amountMinor: minor(amount) };
  // A date that was not touched goes back as it is stored: the field shows no seconds.
  const instant = (local: string, stored: string | null | undefined) =>
    typeof stored === 'string' && instantToLocal(stored, zone) === local
      ? stored
      : (localToInstant(local, zone) ?? local);
  const segment = {
    RETURNING_CUSTOMER: {
      kind: 'RETURNING_CUSTOMER',
      minDaysSinceLastOrder: wholeNumber(form.days, MAX_DAYS) ?? undefined,
    },
    DELIVERY_ZONE: { kind: 'DELIVERY_ZONE' },
    MANUAL_GROUP: { kind: 'MANUAL_GROUP', groupId: form.groupId },
  }[form.segment];
  return {
    type,
    name: form.name.trim(),
    funding: type === 'CO_FUNDED_CAMPAIGN' ? 'CO_FUNDED' : 'PLATFORM',
    ...(type === 'CO_FUNDED_CAMPAIGN' ? { platformSplitBps: bpsOf(form.split) ?? undefined } : {}),
    ...(type === 'CART_CODE' ? { code: form.code.trim().toUpperCase() } : {}),
    ...(hasTiers(type)
      ? {
          tiers: form.tiers.map((tier) => ({
            thresholdMinor: minor(tier.threshold),
            reward: rewardOf(tier.value, tier.value),
          })),
        }
      : {
          reward: rewardOf(form.percent, form.amount),
          minSpendMinor: minSpend.ok ? minSpend.minor : undefined,
        }),
    ...(form.kind === 'PERCENT' ? { capMinor: minor(form.cap) } : {}),
    ...(isGift(type)
      ? {
          giftProductId: form.giftProductId === '' ? undefined : form.giftProductId,
          getQty: wholeNumber(form.giftUnits, MAX_GIFT_UNITS) ?? undefined,
        }
      : { maxPerOrderMinor: minor(form.maxPerOrder) }),
    budgetMinor: minor(form.budget),
    maxTotalUses: count(form.totalUses),
    maxUsesPerCustomer: count(form.usesPerCustomer),
    combinable: form.combinable,
    testMode: form.testMode,
    // Set by a senior admin outside this form; an edit here keeps it.
    ...(saved?.specialCampaign === true ? { specialCampaign: true } : {}),
    ...goodsOf(form),
    sellerIds: form.sellerIds,
    ...(hasZones(form) ? { zones: form.zones } : {}),
    ...(type === 'CUSTOMER_GROUP' || hasGroup(form) ? { segment } : {}),
    ...(type === 'FLASH_SALE'
      ? {
          flash: { unitLimit: count(form.unitLimit), timeZone: zone },
        }
      : {}),
    startsAt: instant(form.startsAt, saved?.startsAt),
    ...(form.endsAt === '' ? {} : { endsAt: instant(form.endsAt, saved?.endsAt) }),
    ...(hasHours(type) ? { hours: weeklyHoursBody(form.hours) } : {}),
  };
}

const FIELD_OF: Readonly<Record<string, FormField>> = {
  name: 'name',
  code: 'code',
  capMinor: 'cap',
  maxPerOrderMinor: 'maxPerOrder',
  minSpendMinor: 'minSpend',
  budgetMinor: 'budget',
  maxTotalUses: 'totalUses',
  maxUsesPerCustomer: 'usesPerCustomer',
  productIds: 'productIds',
  categoryIds: 'categoryIds',
  brandIds: 'brandIds',
  collectionIds: 'collectionIds',
  sellerIds: 'sellerIds',
  zones: 'zones',
  tiers: 'tiers',
  platformSplitBps: 'split',
  testMode: 'testMode',
  startsAt: 'startsAt',
  endsAt: 'endsAt',
  hours: 'hours',
  giftProductId: 'giftProductId',
  getQty: 'giftUnits',
  'flash.unitLimit': 'unitLimit',
  'segment.minDaysSinceLastOrder': 'days',
  'segment.groupId': 'groupId',
};
const TIER = /^tiers\.(\d+)\.(thresholdMinor|reward)/u;

/** The field an answer of the API names, or null for one the form does not show. */
export function fieldOfPath(path: string, kind: PromotionForm['kind']): FormField | null {
  const plain = path.replace(/^promotion\./u, '');
  const tier = TIER.exec(plain);
  if (tier !== null) {
    return `tiers.${Number(tier[1])}.${tier[2] === 'reward' ? 'value' : 'threshold'}`;
  }
  if (plain.startsWith('reward')) return kind === 'PERCENT' ? 'percent' : 'amount';
  return FIELD_OF[plain] ?? FIELD_OF[plain.split('.')[0] ?? ''] ?? null;
}

/** The messages the form has for a refusal; anything else is "Check this value". */
const KNOWN = new Set([
  'required',
  'too-long',
  'before-start',
  'whole-site-claim',
  'exceeds-seller-maximum',
  'not-increasing',
  'exceeds-threshold',
  'below-spent',
  'too-many',
  'not-hand-picked',
  'one-store',
  'below-one-gift',
  'not-sold',
]);
export function problemsFromApi(
  fields: readonly { readonly path: string; readonly code: string }[],
  kind: PromotionForm['kind'],
): { readonly problems: FormProblems; readonly unplaced: boolean } {
  const problems: Partial<Record<FormField, string>> = {};
  let unplaced = false;
  for (const { path, code } of fields) {
    const field = fieldOfPath(path, kind);
    if (field === null) unplaced = true;
    else if (field === 'hours') problems.hours ??= weeklyHoursProblemOf(path, code);
    else problems[field] ??= KNOWN.has(code) ? code : 'value';
  }
  return { problems, unplaced };
}

/** The promotion as its page would show it, for the summary in plain words; null while it cannot. */
export function previewDetail(
  form: PromotionForm,
  options: FormOptions,
  zone: string,
): PromotionDetail | null {
  const problems = problemsOf(form, options, zone);
  const needed = Object.keys(problems).some(
    (field) =>
      /^(percent|amount|tiers|split|days|unitLimit|giftUnits|hours)/u.test(field) ||
      (field === 'minSpend' && isGift(form.type)),
  );
  if (needed) return null;
  const body = requestOf(form, options, null) as unknown as Partial<PromotionDetail> & {
    readonly flash?: Omit<NonNullable<PromotionDetail['flash']>, 'packDate'> | null;
    readonly hours?: Omit<WeeklyHours, 'timeZone'> | null;
  };
  const full = (reward: Partial<Reward> | undefined): Reward => ({
    kind: reward?.kind ?? 'PERCENT',
    bps: reward?.bps ?? null,
    amountMinor: reward?.amountMinor ?? null,
  });
  return {
    id: '',
    type: form.type,
    name: form.name,
    code: body.code ?? null,
    displayStatus: 'SCHEDULED',
    pausedBy: null,
    testMode: form.testMode,
    specialCampaign: false,
    funding: form.type === 'CO_FUNDED_CAMPAIGN' ? 'CO_FUNDED' : 'PLATFORM',
    platformSplitBps: body.platformSplitBps ?? null,
    seller: null,
    openReviewId: null,
    openApproval: null,
    rejection: null,
    combinable: form.combinable,
    startsAt: '',
    endsAt: null,
    createdAt: '',
    updatedAt: '',
    currency: options.currency,
    reward: full(body.reward),
    minSpendMinor: body.minSpendMinor ?? null,
    capMinor: body.capMinor ?? null,
    maxPerOrderMinor: body.maxPerOrderMinor ?? null,
    budgetMinor: body.budgetMinor ?? null,
    budgetUse: null,
    maxTotalUses: body.maxTotalUses ?? null,
    maxUsesPerCustomer: body.maxUsesPerCustomer ?? null,
    ...goodsOf(form),
    sellerIds: form.sellerIds,
    zones: hasZones(form) ? form.zones : [],
    tiers: (body.tiers ?? []).map((tier) => ({
      thresholdMinor: tier.thresholdMinor,
      reward: full(tier.reward),
    })),
    buyQty: null,
    getQty: body.getQty ?? null,
    giftProductId: body.giftProductId ?? null,
    groupQty: null,
    bundleItems: [],
    maxRepeatsPerOrder: null,
    // The date on the pack is a seller's: no promotion of the platform has one.
    flash: body.flash == null ? null : { ...body.flash, packDate: null },
    // The server puts the hours on the Market's clock.
    hours: body.hours == null ? null : { ...body.hours, timeZone: options.timeZone },
    segment:
      body.segment === undefined || body.segment === null
        ? null
        : {
            kind: body.segment.kind,
            minDaysSinceLastOrder: body.segment.minDaysSinceLastOrder ?? null,
            groupId: body.segment.groupId ?? null,
          },
    refereeRewardMinor: null,
    usage: { usesCount: 0, spentMinor: '0', sellerShareMinor: '0', platformShareMinor: '0' },
  };
}

/** A public code worth more than the Market's warning level of the smallest cart it works on (R3). */
export function isLargeCode(form: PromotionForm, options: FormOptions): boolean {
  if (!isCode(form.type)) return false;
  if (form.kind === 'PERCENT') return (bpsOf(form.percent) ?? 0) > options.codeWarningBps;
  const amount = parseAmount(form.amount, options.currency);
  if (!amount.ok) return false;
  const spend = parseAmount(form.minSpend, options.currency);
  // With no minimum spend the amount can be the whole cart.
  return (
    !spend.ok ||
    BigInt(amount.minor) * 10_000n > BigInt(spend.minor) * BigInt(options.codeWarningBps)
  );
}

/** Whether a budget makes the platform's money at stake larger than the step-up limit. */
export function needsFreshCode(
  form: PromotionForm,
  options: FormOptions,
  saved: PromotionDetail | null,
): boolean {
  const share = form.type === 'CO_FUNDED_CAMPAIGN' ? (bpsOf(form.split) ?? 0) : 10_000;
  const stake = (minor: string) => (BigInt(minor) * BigInt(share)) / 10_000n;
  const budget = parseAmount(form.budget, options.currency);
  if (!budget.ok) return false;
  const now = stake(budget.minor);
  const before =
    saved === null || saved.budgetMinor === null || (saved.testMode && !form.testMode)
      ? 0n
      : stake(saved.budgetMinor);
  return now > BigInt(options.stepUpAboveMinor) && now > before;
}

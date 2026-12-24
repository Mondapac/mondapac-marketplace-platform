import { isObject, textOf } from './checks.ts';
import type {
  Money,
  PlanBenefit,
  PlanCondition,
  PlanConditions,
  PlanOffer,
  PlanSection,
  PlanView,
} from './types.ts';

// The plan modules of a page (`plan-cards`, `plan-comparison`, `plan-calculator`, `my-membership`;
// membership build PR 1.5). The page answer carries the programs its modules name beside the slots, as memberships
// lets anyone read them; every number shown comes from there. Checked field by field: a benefit
// this site does not know is left out, never shown as a raw key, and nothing decides by the name
// or id of a plan.

/** What a plan module needs of the page answer. */
export interface PlanProgram {
  readonly id: string;
  readonly audience: 'buyer' | 'seller';
  /** Preview only: buyers and sellers do not see this program now. */
  readonly draft: boolean;
  readonly plans: readonly PlanView[];
}

const TONES = ['neutral', 'bronze', 'silver', 'gold', 'brand'] as const;
const FEATURES = ['price-list', 'bulk-edit', 'today', 'photo-pdf'] as const;
const OFFER_KINDS = ['pass', 'fee', 'invite'] as const;
const PROGRAMS_MAX = 8;
const PLANS_MAX = 20;
/** A whole commission rate (100%) in basis points: more is a fault, not a rate. */
const RATE_MAX = 10_000;

const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Tax-included money, in minor units as a decimal string. */
function moneyOf(value: unknown): Money | null {
  if (!isObject(value) || typeof value.currency !== 'string') return null;
  if (!/^[A-Z]{3}$/u.test(value.currency)) return null;
  const { amount } = value;
  if (typeof amount !== 'string' || !/^[0-9]{1,15}$/u.test(amount)) return null;
  return { amount: Number(amount), currency: value.currency };
}

/** An offer, or null when it cannot be told whole (a price is never left out without a word). */
function offerOf(value: unknown): PlanOffer | null {
  if (!isObject(value)) return null;
  const kind = OFFER_KINDS.find((entry) => entry === value.kind);
  const months = count(value.months);
  const trialDays = count(value.trialDays);
  const price = moneyOf(value.price);
  if (kind === undefined || months === null || trialDays === null) return null;
  if (kind === 'invite') return { kind, months, trialDays };
  return price === null || months === 0 ? null : { kind, price, months, trialDays };
}

function benefitOf(value: unknown): PlanBenefit | null {
  if (!isObject(value) || !isObject(value.value)) return null;
  const facts = value.value;
  switch (value.key) {
    case 'assistant.seller': {
      const messages = count(facts.messagesPerMonth);
      const files = count(facts.filesPerMonth);
      const rows = count(facts.rowsPerFile);
      if (messages === null || files === null || rows === null) return null;
      const listed: readonly unknown[] = Array.isArray(facts.features) ? facts.features : [];
      const features = FEATURES.filter((feature) => listed.includes(feature));
      return { key: value.key, messages, files, rows, features };
    }
    case 'catalog.photo-studio': {
      const cutouts = count(facts.cutoutsPerMonth);
      const mode = facts.cutoutMode;
      if (cutouts === null || (mode !== 'automatic' && mode !== 'manual')) return null;
      return { key: value.key, mode, cutouts };
    }
    case 'commission.rate': {
      const rateBps = count(facts.rateBps);
      return rateBps === null || rateBps > RATE_MAX ? null : { key: value.key, rateBps };
    }
    default:
      return null;
  }
}

function conditionOf(value: Readonly<Record<string, unknown>>): PlanCondition | null {
  if (!isObject(value.value)) return null;
  const facts = value.value;
  const days = count(facts.days);
  if (days === null || days === 0) return null;
  switch (value.key) {
    case 'orders.spend': {
      const amount = moneyOf(facts.amount);
      return amount === null ? null : { key: value.key, amount, days };
    }
    case 'orders.count': {
      const orders = count(facts.count);
      const minOrder = moneyOf(facts.minOrder);
      if (orders === null || orders === 0 || minOrder === null) return null;
      return { key: value.key, count: orders, days, minOrder };
    }
    default:
      return null;
  }
}

/**
 * Conditions of a plan: undefined when it has none, null when one of them has no words here. The API
 * sends groups at most two deep.
 */
function conditionsOf(value: unknown, depth = 0): PlanConditions | null | undefined {
  if (value === null || value === undefined) return undefined;
  if (!isObject(value) || !Array.isArray(value.items) || depth > 2) return null;
  if (value.mode !== 'all' && value.mode !== 'any') return null;
  const items = (value.items as unknown[]).map((item) => {
    if (!isObject(item)) return null;
    return 'items' in item ? (conditionsOf(item, depth + 1) ?? null) : conditionOf(item);
  });
  const known = items.filter((item) => item !== null);
  return known.length === 0 || known.length < items.length
    ? null
    : { mode: value.mode, items: known };
}

/** A plan, or null when a part of it cannot be read: it is shown whole or not at all. */
function planOf(value: unknown): PlanView | null {
  if (!isObject(value) || typeof value.id !== 'string') return null;
  const name = textOf(value.name, 80);
  if (name === undefined || !Array.isArray(value.offers) || !Array.isArray(value.benefits)) {
    return null;
  }
  const offers = (value.offers as unknown[]).map(offerOf);
  if (offers.includes(null)) return null;
  const audience = conditionsOf(value.audience);
  const entry = conditionsOf(value.entry);
  const stay = conditionsOf(value.stay);
  if (audience === null || entry === null || stay === null) return null;
  const description = textOf(value.description, 300);
  return {
    id: value.id,
    name,
    ...(description === undefined ? {} : { description }),
    tone: TONES.find((tone) => tone === value.tone) ?? 'neutral',
    isDefault: value.isDefault === true,
    offers: offers.filter((offer) => offer !== null),
    benefits: (value.benefits as unknown[]).flatMap((benefit) => benefitOf(benefit) ?? []),
    ...(audience === undefined ? {} : { audience }),
    ...(entry === undefined ? {} : { entry }),
    ...(stay === undefined ? {} : { stay }),
  };
}

/** The programs of a page answer, by id. */
export function planProgramsOf(body: unknown): ReadonlyMap<string, PlanProgram> {
  const programs = new Map<string, PlanProgram>();
  if (!isObject(body) || !isObject(body.page) || !Array.isArray(body.page.programs)) {
    return programs;
  }
  for (const row of (body.page.programs as unknown[]).slice(0, PROGRAMS_MAX)) {
    if (!isObject(row) || typeof row.id !== 'string' || !Array.isArray(row.plans)) continue;
    if (row.audience !== 'buyer' && row.audience !== 'seller') continue;
    const plans = (row.plans as unknown[]).slice(0, PLANS_MAX).map(planOf);
    // One unreadable plan makes the list wrong ("these are the plans"), so the module says it
    // did not load.
    if (plans.length === 0 || plans.includes(null)) continue;
    programs.set(row.id, {
      id: row.id,
      audience: row.audience,
      draft: row.draft === true,
      plans: plans.filter((plan) => plan !== null),
    });
  }
  return programs;
}

type Config = Readonly<Record<string, unknown>>;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];

/** The plans a module names, in its order; every plan of the program when it names none. */
function chosenPlans(config: Config, plans: readonly PlanView[]): readonly PlanView[] {
  const ids = strings(config.planIds);
  return ids.length === 0 ? plans : ids.flatMap((id) => plans.filter((plan) => plan.id === id));
}

/** The monthly cost of a plan before commission, in minor units; null when it cannot be told. */
function monthlyFee(plan: PlanView): Money | 'none' | null {
  const fee = plan.offers.find((offer) => offer.kind === 'fee');
  if (fee?.price !== undefined) {
    return { amount: Math.round(fee.price.amount / fee.months), currency: fee.price.currency };
  }
  // The plan everyone has without doing anything costs nothing to have. Any other plan with no fee
  // shown says nothing about its cost.
  return plan.isDefault && plan.offers.length === 0 ? 'none' : null;
}

const CALCULATOR_START = 5_000;
const CALCULATOR_MAX = 50_000;

/**
 * The seller calculator: monthly sales in, the cost of each plan out (fee and commission). Null
 * while the commission of every plan is not in force, as memberships answers it, or a fee cannot be
 * told: then nothing is drawn, never a guess. The buyer calculator needs the savings of a pass,
 * which are not in force yet.
 */
function calculatorOf(config: Config, program: PlanProgram): PlanSection | null {
  if (program.audience !== 'seller' || program.plans.length < 2) return null;
  const rows = program.plans.map((plan) => {
    const rate = plan.benefits.find((benefit) => benefit.key === 'commission.rate');
    const fee = monthlyFee(plan);
    return rate === undefined || fee === null ? null : { plan, fee, rateBps: rate.rateBps };
  });
  const known = rows.filter((row) => row !== null);
  const currencies = new Set(known.flatMap(({ fee }) => (fee === 'none' ? [] : [fee.currency])));
  const [currency] = currencies;
  if (known.length < rows.length || currencies.size !== 1 || currency === undefined) return null;
  const max = count(config.max) ?? CALCULATOR_MAX;
  return {
    kind: 'plan-calculator',
    ...titleOf(config),
    currency,
    start: Math.min(count(config.start) ?? CALCULATOR_START, max),
    max,
    plans: known.map(({ plan, fee, rateBps }) => ({
      id: plan.id,
      name: plan.name,
      fee: fee === 'none' ? 0 : fee.amount,
      rateBps,
    })),
  };
}

const titleOf = (config: Config): { readonly title?: string } => {
  const title = textOf(config.title, 80);
  return title === undefined ? {} : { title };
};

/**
 * A plan module as a section of the page; null when it has nothing to draw. The API leaves a
 * module out when its program is not live, so a module whose program is not in the answer did not
 * load: the page says so with Try again.
 */
export function planSectionOf(
  module: string,
  config: Config,
  programs: ReadonlyMap<string, PlanProgram>,
): PlanSection | { readonly kind: 'failed'; readonly title?: string } | null {
  const program = typeof config.programId === 'string' ? programs.get(config.programId) : undefined;
  if (program === undefined) return { kind: 'failed', ...titleOf(config) };
  if (module === 'plan-calculator') return calculatorOf(config, program);
  if (module === 'my-membership') {
    // Only that the program is live is asked of it: the level comes from the buyer's own read.
    if (program.audience !== 'buyer') return null;
    const signedOutText = textOf(config.signedOutText, 200);
    const signedInText = textOf(config.signedInText, 200);
    return {
      kind: 'my-membership',
      ...titleOf(config),
      ...(signedOutText === undefined ? {} : { signedOutText }),
      ...(signedInText === undefined ? {} : { signedInText }),
    };
  }
  if (module === 'plan-comparison') {
    if (program.plans.length < 2) return null;
    const rows = strings(config.rows);
    return {
      kind: 'plan-comparison',
      ...titleOf(config),
      plans: program.plans,
      ...(rows.length === 0 ? {} : { rows }),
      onlyDifferences: config.show === 'differences',
    };
  }
  const plans = chosenPlans(config, program.plans);
  if (plans.length === 0) return null;
  const limit = count(config.benefitCount);
  const cta = textOf(config.ctaLabel, 40);
  return {
    kind: 'plan-cards',
    ...titleOf(config),
    audience: program.audience,
    plans,
    ...(typeof config.featuredPlanId === 'string' ? { featured: config.featuredPlanId } : {}),
    ...(limit === null || limit === 0 ? {} : { benefitLimit: limit }),
    ...(cta === undefined ? {} : { cta }),
  };
}

/** What an admin should know of the plan modules of a previewed page. */
export type PlanNote = 'draft-program' | 'plan-calculator';

export function planNotesOf(
  body: unknown,
  modules: readonly { readonly module: string; readonly config: Config }[],
): readonly PlanNote[] {
  const programs = planProgramsOf(body);
  const undrawn = modules.some(
    ({ module, config }) =>
      module === 'plan-calculator' && planSectionOf(module, config, programs) === null,
  );
  return [
    ...([...programs.values()].some((program) => program.draft) ? ['draft-program' as const] : []),
    ...(undrawn ? ['plan-calculator' as const] : []),
  ];
}

// What one version of a plan holds (membership plan v5.2 sections 2 and 17; ADR-0063 decision 3). A
// published version is never parsed as a whole: a reader takes the part it needs and reads a part it
// cannot parse as "not given".

/** Look of the plan's card: a named tone of the design tokens, never a colour value. */
export const PLAN_TONES = ['neutral', 'bronze', 'silver', 'gold', 'brand'] as const;
/** `public`: shown on the store's plan page; `invite`: only to who is invited. */
export const PLAN_VISIBILITIES = ['public', 'invite'] as const;

export interface PlanPresentation {
  /** By language code (ADR-0057); at least one. */
  readonly names: Readonly<Record<string, string>>;
  readonly descriptions: Readonly<Record<string, string>>;
  readonly tone: (typeof PLAN_TONES)[number];
  readonly visibility: (typeof PLAN_VISIBILITIES)[number];
}

/** One condition of the library with its value. */
export interface ConditionUse {
  readonly key: string;
  readonly value: Readonly<Record<string, unknown>>;
}
export interface ConditionGroup {
  readonly mode: 'all' | 'any';
  readonly items: readonly ConditionUse[];
}
/**
 * Conditions joined by "all" or "any", with groups one level deep, never a formula. No item means "no condition": everyone, for an
 * audience; no way in by conditions, for the entry conditions.
 */
export interface ConditionTree {
  readonly mode: 'all' | 'any';
  readonly items: readonly (ConditionUse | ConditionGroup)[];
}

/** One benefit of the library with its value; a key appears once in a version. */
export interface BenefitUse {
  readonly key: string;
  readonly value: unknown;
}

export interface PlanLifeCycle {
  /** How long a level reached by conditions lasts, in days; null while it has no end. */
  readonly lengthDays: number | null;
  /** Days a member keeps the plan after a fee could not be taken. */
  readonly graceDays: number;
  /** Days before the end on which the member is reminded, largest first. */
  readonly reminderDays: readonly number[];
}

export const OFFER_KINDS = ['pass', 'fee', 'invite'] as const;

/** A way to get the plan that is bought or given. */
export interface PlanOffer {
  readonly kind: (typeof OFFER_KINDS)[number];
  /** Tax included; null for an invite only. */
  readonly price: { readonly amountMinor: number; readonly currency: string } | null;
  /** How long one purchase, fee period or invite lasts. */
  readonly months: number;
  /** Free days before the first fee. */
  readonly trialDays: number;
  /** The most members who may use it; null for no limit. */
  readonly capacity: number | null;
}

export interface VersionContent {
  readonly presentation: PlanPresentation;
  readonly audience: ConditionTree;
  readonly entryConditions: ConditionTree;
  readonly stayConditions: ConditionTree;
  readonly benefits: readonly BenefitUse[];
  readonly lifeCycle: PlanLifeCycle;
}

/** A draft as the admin saves it: the content and the offers together. */
export interface DraftContent extends VersionContent {
  readonly offers: readonly PlanOffer[];
}

export const NO_CONDITIONS: ConditionTree = { mode: 'all', items: [] };

/** The content of a plan that gives only `benefits`: a new plan, and the seed's three plans. */
export function plainContent(name: string, benefits: readonly BenefitUse[]): VersionContent {
  return {
    presentation: {
      names: { en: name },
      descriptions: {},
      tone: 'neutral',
      visibility: 'public',
    },
    audience: NO_CONDITIONS,
    entryConditions: NO_CONDITIONS,
    stayConditions: NO_CONDITIONS,
    benefits,
    lifeCycle: { lengthDays: null, graceDays: 0, reminderDays: [] },
  };
}

// Answers of the plan builder routes (apps/api memberships plan-builder.controller.ts, ADR-0063).
// Reading needs the protected `memberships.plan.view`; adding a program or a plan and saving a
// draft need the protected `memberships.plan.draft` and ask no two-step code: nothing reaches a
// member before a publish (build PR 0.4). Plain module, no browser code.

export const PLAN_DRAFT_PERMISSION = 'memberships.plan.draft';

export const PROGRAMS_HREF = '/memberships/programs';
export const PLANS_HREF = '/memberships/plans';
export const LIBRARY_HREF = '/memberships/library';
export const programHref = (programId: string) =>
  `${PROGRAMS_HREF}/${encodeURIComponent(programId)}`;
export const planHref = (programId: string, planId: string) =>
  `${programHref(programId)}/plans/${encodeURIComponent(planId)}`;

export const PROGRAMS_API_PATH = 'memberships/admin/programs';
export const LIBRARY_API_PATH = 'memberships/admin/library';
export const programApiPath = (programId: string) =>
  `${PROGRAMS_API_PATH}/${encodeURIComponent(programId)}`;

/** The longest name of a program (the API's bound; a plan's is in the library's limits). */
export const PROGRAM_NAME_MAX = 80;
/** Key of a program or plan: lower case, digits and hyphens, 2 to 32. */
export const KEY_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;

export type Audience = 'buyer' | 'seller';
export type ProgramStatus = 'off' | 'on' | 'retired';

/** One field of a library piece. `type` is open: a newer API may send one this panel cannot draw. */
export interface PieceField {
  readonly name: string;
  readonly label: string;
  readonly type: string;
  readonly optional?: boolean;
  /** `integer`: the bounds and what the number counts. */
  readonly min?: number;
  readonly max?: number;
  readonly unit?: string;
  /** `money`: the bounds in minor units of the Market's currency. */
  readonly minMinor?: number;
  readonly maxMinor?: number;
  /** `choice` and `choices`. */
  readonly options?: readonly string[];
  /** `refs`: whose records the ids are. */
  readonly of?: string;
}

export interface Piece {
  readonly key: string;
  readonly label: string;
  readonly audiences: readonly string[];
  readonly ownerModule: string;
  /** `available` works today; `planned` may sit in a draft but never be in force. */
  readonly state: string;
  readonly fields: readonly PieceField[];
  /** Benefits only. */
  readonly payer?: string;
}

export interface Library {
  readonly conditions: readonly Piece[];
  readonly benefits: readonly Piece[];
  readonly tones: readonly string[];
  readonly visibilities: readonly string[];
  readonly offerKinds: readonly string[];
  readonly limits: {
    readonly conditions: number;
    readonly benefits: number;
    readonly offers: number;
    readonly languages: number;
    readonly nameLength: number;
    readonly descriptionLength: number;
  };
  readonly currency: string;
  readonly defaultLocale: string;
}

export interface PieceUse {
  readonly key: string;
  readonly value: unknown;
}
export interface ConditionGroup {
  readonly mode: 'all' | 'any';
  readonly items: readonly PieceUse[];
}
/** Conditions joined by all or any, with groups one level deep. No item: no condition. */
export interface ConditionTree {
  readonly mode: 'all' | 'any';
  readonly items: readonly (PieceUse | ConditionGroup)[];
}
export interface Money {
  readonly amountMinor: number;
  readonly currency: string;
}
export interface Offer {
  readonly kind: string;
  /** Tax included; null for an invite. */
  readonly price: Money | null;
  readonly months: number;
  readonly trialDays: number;
  /** null: no limit. */
  readonly capacity: number | null;
}
export interface PlanContent {
  readonly presentation: {
    readonly names: Readonly<Record<string, string>>;
    readonly descriptions: Readonly<Record<string, string>>;
    readonly tone: string;
    readonly visibility: string;
  };
  readonly audience: ConditionTree;
  readonly entryConditions: ConditionTree;
  readonly stayConditions: ConditionTree;
  readonly benefits: readonly PieceUse[];
  readonly lifeCycle: {
    /** null: no end. */
    readonly lengthDays: number | null;
    readonly graceDays: number;
    readonly reminderDays: readonly number[];
  };
  readonly offers: readonly Offer[];
}

export interface BuilderPlan {
  readonly id: string;
  readonly programId: string;
  readonly key: string;
  readonly name: string;
  /** Higher wins when a member has several ways in. */
  readonly rank: number;
  readonly isDefault: boolean;
  readonly retiredAt: string | null;
  readonly live: {
    readonly number: number;
    readonly publishedAt: string;
    readonly content: PlanContent;
  } | null;
  readonly draft: {
    /** Sent back with the next save. */
    readonly version: number;
    /** Lower than `live.number`: the live version changed after the draft was made. */
    readonly basedOnNumber: number | null;
    readonly updatedAt: string;
    readonly updatedByAccountId: string | null;
    readonly content: PlanContent;
  } | null;
}

interface ProgramFields {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly audience: Audience;
  readonly timeZone: string;
  readonly status: ProgramStatus;
}
export interface Program extends ProgramFields {
  readonly plans: readonly BuilderPlan[];
}
export interface ProgramSummary extends ProgramFields {
  readonly plans: readonly {
    readonly id: string;
    readonly key: string;
    readonly name: string;
    readonly rank: number;
    readonly isDefault: boolean;
    readonly retiredAt: string | null;
    readonly liveNumber: number | null;
    readonly hasDraft: boolean;
  }[];
}
export interface Programs {
  readonly programs: readonly ProgramSummary[];
}

/** One record a `refs` field may name. */
export interface RefOption {
  readonly value: string;
  readonly label: string;
}
/** The records of each `refs` kind; a kind that could not be read is absent. */
export type RefLists = Readonly<Record<string, readonly RefOption[] | undefined>>;

export interface LanguageOption {
  readonly code: string;
  readonly name: string;
  readonly direction: 'ltr' | 'rtl';
}

/** What the editor shows: the draft, else the live version. */
export const shownContent = (plan: BuilderPlan): PlanContent | null =>
  plan.draft?.content ?? plan.live?.content ?? null;

/** The live version changed after this draft was started from an older one. */
export const isStaleDraft = (plan: BuilderPlan): boolean =>
  plan.draft !== null && plan.live !== null && (plan.draft.basedOnNumber ?? 0) < plan.live.number;

export const byRank = <T extends { readonly rank: number }>(plans: readonly T[]): readonly T[] =>
  [...plans].sort((a, b) => a.rank - b.rank);

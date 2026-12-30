// Answers of the Rules page (apps/api settings law-rules.dto.ts, ADR-0076). Reading needs the protected
// `settings.law-rules.view`, every change `settings.law-rules.manage` and a two-step code given for
// exactly that change: the preview's `subject`, or the version's id to cancel it.

export const LAW_RULES_VIEW_PERMISSION = 'settings.law-rules.view';
export const LAW_RULES_MANAGE_PERMISSION = 'settings.law-rules.manage';
export const LAW_RULES_HREF = '/settings/tax/rules';
export const LAW_RULES_PATH = 'settings/admin/law-rules';
export const LAW_RULES_PREVIEW_PATH = `${LAW_RULES_PATH}/preview`;
export const LAW_RULE_VERSIONS_PATH = `${LAW_RULES_PATH}/versions`;
export const LAW_RULE_HOLDS_PATH = `${LAW_RULES_PATH}/holds`;
export const LAW_RULE_PROPOSALS_PATH = `${LAW_RULES_PATH}/proposals`;
export const LAW_RULE_SCHEDULE_ACTION = 'settings.law-rule.schedule';
export const LAW_RULE_CANCEL_ACTION = 'settings.law-rule.cancel';

export const LAW_RULE_HOLD_ACTION = 'settings.law-rule.hold';
export const LAW_RULE_APPROVE_ACTION = 'settings.law-rule.approve';

/** The rules that say when records are deleted; each can be put on legal hold. */
export type RetentionRuleCode =
  | 'tax-status-evidence'
  | 'seller-applications'
  | 'area-waiting-list'
  | 'email-mark'
  | 'sign-in-records'
  | 'unverified-accounts'
  | 'behaviour'
  | 'diet-reports'
  | 'accounting-packages';
export type LawRuleCode =
  | 'invoice-limits'
  | 'tax-year'
  | 'platform-discount-tax'
  | 'commission-tax'
  | 'commission-returned'
  | 'buying-gate'
  | 'own-tax-costs'
  | 'was-price'
  | 'marketing-mail'
  | 'points-notice'
  | 'plan-notice'
  | 'seller-registration-warning'
  | 'seller-terms-acceptance'
  | 'seller-payout-account'
  | 'buyer-terms-notice'
  | RetentionRuleCode;
/** Whole numbers (amounts in minor units of the Market's currency) or an option, by field name. */
export type LawRuleValues = Readonly<Record<string, number | string>>;

export interface LawRuleNumberField {
  readonly name: string;
  readonly min: number;
  readonly max: number;
}
/** One of a few ways to work, each with words of its own. */
export interface LawRuleChoiceField {
  readonly name: string;
  readonly options: readonly string[];
}
export type LawRuleField = LawRuleNumberField | LawRuleChoiceField;

export interface LawRuleHoldState {
  /** Its clean-up deletes nothing. */
  readonly held: boolean;
  /** When the hold ends; null: no end is decided. */
  readonly until: string | null;
  /** The number of its last decision; a new one sends it back. */
  readonly seq: number;
}

export interface LawRule {
  readonly rule: LawRuleCode;
  readonly fields: readonly LawRuleField[];
  readonly inForce: {
    /** Null: the Market has no such rule, or it is unreadable. */
    readonly values: LawRuleValues | null;
    readonly unreadable: boolean;
    /** Null: the starting value of the Market. */
    readonly versionId: string | null;
    readonly since: string | null;
  };
  /** What a new change follows; null: the starting value. */
  readonly lastId: string | null;
  /** Null: a rule nothing is deleted by. */
  readonly hold: LawRuleHoldState | null;
}

export type LawRuleState = 'scheduled' | 'in-force' | 'ended' | 'cancelled';

export interface LawRuleVersion {
  readonly id: string;
  readonly rule: LawRuleCode;
  readonly values: LawRuleValues | null;
  readonly startsAt: string;
  readonly state: LawRuleState;
  readonly reason: string;
  readonly scheduledAt: string;
  readonly scheduledBy: string | null;
  readonly cancelled: {
    readonly at: string;
    readonly by: string | null;
    readonly reason: string;
  } | null;
  readonly cancellable: boolean;
  /** While a second admin is required, cancelling it waits for another admin. */
  readonly cancelNeedsSecond: boolean;
}

/** A decision about a legal hold: placed at once, or its end 30 days later. */
export interface LawRuleHold {
  readonly id: string;
  readonly rule: RetentionRuleCode;
  readonly held: boolean;
  readonly effectiveAt: string;
  readonly reason: string;
  readonly decidedAt: string;
  readonly decidedBy: string | null;
}

/** What one admin asked for and another one approves, while a second admin is required. */
export interface LawRuleProposal {
  readonly id: string;
  readonly rule: LawRuleCode;
  /** A change, the cancellation of one, or the end of a legal hold. */
  readonly kind: 'schedule' | 'cancel' | 'release';
  readonly values: LawRuleValues | null;
  /** `YYYY-MM-DD` in the Market's zone; null: as soon as it is approved. */
  readonly startsOn: string | null;
  readonly followsId: string | null;
  /** The change that is cancelled. */
  readonly versionId: string | null;
  readonly reason: string;
  readonly proposedAt: string;
  readonly proposedBy: string | null;
  /** What it was made on has changed: it can only be withdrawn. */
  readonly stale: boolean;
  /** The refusal this admin would get for approving it; null: none. */
  readonly blockedBy: string | null;
}

export interface LawRules {
  readonly now: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly rules: readonly LawRule[];
  /** Newest first. */
  readonly versions: readonly LawRuleVersion[];
  /** Newest first. */
  readonly holds: readonly LawRuleHold[];
  readonly secondAdminRequired: boolean;
  /** Oldest first, at most one of a rule. */
  readonly proposals: readonly LawRuleProposal[];
}

export interface LawRulePreview {
  readonly rule: LawRuleCode;
  readonly before: LawRuleValues | null;
  readonly after: LawRuleValues;
  /** Null: as soon as it is confirmed. */
  readonly startsAt: string | null;
  readonly noticeHours: number;
  /** It can be cancelled until this long before its start; 0: until a minute before. */
  readonly cancelNoticeHours: number;
  readonly tooEarly: boolean;
  /** `YYYY-MM-DD` in the Market's zone. */
  readonly earliestDay: string;
  readonly subject: string;
  /** The records there now that it deletes on its first day; null: none of them. */
  readonly deletes: {
    /** Null: not known. */
    readonly count: number | null;
    readonly more: boolean;
  } | null;
}

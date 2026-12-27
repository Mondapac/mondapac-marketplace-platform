// Answers of the Rules page (apps/api settings law-rules.dto.ts, ADR-0076). Reading needs the protected
// `settings.law-rules.view`, every change `settings.law-rules.manage` and a two-step code given for
// exactly that change: the preview's `subject`, or the version's id to cancel it.

export const LAW_RULES_VIEW_PERMISSION = 'settings.law-rules.view';
export const LAW_RULES_MANAGE_PERMISSION = 'settings.law-rules.manage';
export const LAW_RULES_HREF = '/settings/tax/rules';
export const LAW_RULES_PATH = 'settings/admin/law-rules';
export const LAW_RULES_PREVIEW_PATH = `${LAW_RULES_PATH}/preview`;
export const LAW_RULE_VERSIONS_PATH = `${LAW_RULES_PATH}/versions`;
export const LAW_RULE_SCHEDULE_ACTION = 'settings.law-rule.schedule';
export const LAW_RULE_CANCEL_ACTION = 'settings.law-rule.cancel';

export type LawRuleCode =
  | 'invoice-limits'
  | 'tax-year'
  | 'tax-status-evidence'
  | 'platform-discount-tax'
  | 'was-price'
  | 'marketing-mail'
  | 'points-notice'
  | 'plan-notice'
  | 'seller-terms-acceptance'
  | 'buyer-terms-notice';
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
}

export interface LawRules {
  readonly now: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly rules: readonly LawRule[];
  /** Newest first. */
  readonly versions: readonly LawRuleVersion[];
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
}

import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

// Law and tax rules (ADR-0076): numbers and choices a law or an adviser sets, changed by an admin from a date on
// without a release. A version holds a whole rule; "in force" is worked out, never stored. Only what
// the code can really do is a rule here: a new way to calculate comes with the change that builds it.

/** Every rule and its values. A version always holds all of them. */
export interface LawRuleValues {
  /** Order totals with tax, in minor units of the Market's currency. */
  readonly 'invoice-limits': {
    /** From here a tax invoice is needed. */
    readonly requiredMinor: number;
    /** From here it names the buyer. */
    readonly buyerDetailsMinor: number;
  };
  /** The month (1 to 12) the Market's tax year starts in. */
  readonly 'tax-year': { readonly startMonth: number };
  /** How long the evidence of a seller's GST status is kept after its period ended. */
  readonly 'tax-status-evidence': { readonly retentionDays: number };
  /**
   * What a discount the platform pays does to the amount a seller's sale is taxed on. It counts for new
   * orders: each order keeps the answer it was placed under.
   */
  readonly 'platform-discount-tax': { readonly taxableAmount: 'does-not-reduce' | 'reduces' };
  /** When a seller who is not registered for tax is told that its sales come near the limit to register. */
  readonly 'seller-registration-warning': {
    /** The sales in 12 months, without tax, from which a business must register. */
    readonly thresholdMinor: number;
    /** From what share of it the seller is told. */
    readonly warnFromPercent: number;
    readonly refunds: 'not-subtracted' | 'subtracted';
    /** The next 12 months are worked out from the sales of this many last days. */
    readonly projectionDays: number;
  };
}
export type LawRule = keyof LawRuleValues;
/** Every option of every choice: a list of its own, because the audit needs it literal. */
export const LAW_RULE_OPTIONS = [
  'does-not-reduce',
  'reduces',
  'not-subtracted',
  'subtracted',
] as const;
export type LawRuleOption = (typeof LAW_RULE_OPTIONS)[number];
/** The values of a rule whose name is only known at run time. */
export type AnyLawRuleValues = Readonly<Record<string, number | LawRuleOption>>;

/** A whole number within its limits. */
export interface LawRuleNumberField {
  readonly name: string;
  readonly min: number;
  readonly max: number;
}
/** One of the ways the code can work: never free text. */
export interface LawRuleChoiceField {
  readonly name: string;
  readonly options: readonly LawRuleOption[];
}
export type LawRuleField = LawRuleNumberField | LawRuleChoiceField;

/** A risky change starts this long after it is decided, so that a mistake can be cancelled. */
export const RISKY_NOTICE_HOURS = 72;
/** Shorter retention, which deletes for good, starts later still (owner decision, 26 Dec 2026). */
export const LONG_NOTICE_HOURS = 30 * 24;

export interface LawRuleDefinition {
  readonly fields: readonly LawRuleField[];
  /** A field that does not fit the others; null: all fit. */
  readonly misfit?: (values: AnyLawRuleValues) => string | null;
  /** The notice a change needs. `before` is null where nothing applied. */
  readonly noticeHours: (before: AnyLawRuleValues | null, after: AnyLawRuleValues) => number;
  /** The longest of them: what a change needs when what it replaces cannot be read. */
  readonly mostNoticeHours: number;
  /** Cancelling never needs notice here, so that a mistake is stopped until the last minute. */
  readonly cancelFree?: true;
}

/** The notice that giving up a change needs: `after` never starts, and `back` goes on. */
export function cancelNoticeHours(
  rule: LawRule,
  after: AnyLawRuleValues | null,
  back: AnyLawRuleValues | null,
): number {
  const { cancelFree, noticeHours } = LAW_RULES[rule];
  return cancelFree === true || after === null || back === null ? 0 : noticeHours(after, back);
}

/**
 * The registry, in the page's order. The CHECKs of the table hold the same names and limits: a limit is
 * there so that a slip of the keyboard does no harm, and a law beyond it is a release. Stored versions
 * never change, so limits only widen and the fields of a rule stay; another shape is another rule.
 */
export const LAW_RULES: Readonly<Record<LawRule, LawRuleDefinition>> = {
  'invoice-limits': {
    fields: [
      { name: 'requiredMinor', min: 0, max: 100_000_000 },
      { name: 'buyerDetailsMinor', min: 0, max: 100_000_000 },
    ],
    misfit: ({ requiredMinor, buyerDetailsMinor }) =>
      requiredMinor! > buyerDetailsMinor! ? 'buyerDetailsMinor' : null,
    // A higher limit leaves buyers without an invoice, or their name off it.
    noticeHours: (before, after) =>
      before !== null &&
      (after.requiredMinor! > before.requiredMinor! ||
        after.buyerDetailsMinor! > before.buyerDetailsMinor!)
        ? RISKY_NOTICE_HOURS
        : 0,
    mostNoticeHours: RISKY_NOTICE_HOURS,
  },
  'tax-year': {
    fields: [{ name: 'startMonth', min: 1, max: 12 }],
    noticeHours: () => 0,
    mostNoticeHours: 0,
  },
  'tax-status-evidence': {
    // Five years, the least a tax record is kept in Australia, to twenty.
    fields: [{ name: 'retentionDays', min: 1827, max: 7305 }],
    // Without a period every file is kept, so a first one is shorter too.
    noticeHours: (before, after) =>
      before === null || after.retentionDays! < before.retentionDays! ? LONG_NOTICE_HOURS : 0,
    mostNoticeHours: LONG_NOTICE_HOURS,
  },
  'platform-discount-tax': {
    fields: [{ name: 'taxableAmount', options: ['does-not-reduce', 'reduces'] }],
    // Either way sellers owe another GST, and an order placed under a mistake keeps it.
    noticeHours: () => RISKY_NOTICE_HOURS,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'seller-registration-warning': {
    fields: [
      { name: 'thresholdMinor', min: 1, max: 1_000_000_000 },
      { name: 'warnFromPercent', min: 50, max: 100 },
      { name: 'refunds', options: ['not-subtracted', 'subtracted'] },
      { name: 'projectionDays', min: 30, max: 365 },
    ],
    // Whatever may tell a seller later, or no longer: more or fewer days can do either.
    noticeHours: (before, after) =>
      before !== null &&
      (after.thresholdMinor! > before.thresholdMinor! ||
        after.warnFromPercent! > before.warnFromPercent! ||
        (after.refunds === 'subtracted' && before.refunds !== 'subtracted') ||
        after.projectionDays !== before.projectionDays)
        ? RISKY_NOTICE_HOURS
        : 0,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
};
/** The rules in the page's order: a list of its own, because audit and events need it literal. */
export const LAW_RULE_NAMES = [
  'invoice-limits',
  'tax-year',
  'tax-status-evidence',
  'platform-discount-tax',
  'seller-registration-warning',
] as const satisfies readonly LawRule[];

export const isLawRule = (name: unknown): name is LawRule =>
  typeof name === 'string' && Object.hasOwn(LAW_RULES, name);

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

const fits = (field: LawRuleField, value: unknown): boolean =>
  'options' in field
    ? field.options.some((option) => option === value)
    : typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= field.min &&
      value <= field.max;

/** Every field at fault, or none: exactly the rule's fields, each within its limits or options. */
export function lawRuleIssues(rule: LawRule, raw: unknown): readonly FieldIssue[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return [{ path: 'values', code: 'type' }];
  }
  const { fields, misfit } = LAW_RULES[rule];
  const values = raw as Record<string, unknown>;
  const issues = fields.flatMap((field) => {
    const { name } = field;
    if (fits(field, Object.hasOwn(values, name) ? values[name] : undefined)) return [];
    return [{ path: `values.${name}`, code: 'options' in field ? 'value' : 'range' }];
  });
  if (Object.keys(values).length > fields.length) issues.push({ path: 'values', code: 'type' });
  if (issues.length > 0) return issues;
  const field = misfit?.(values as AnyLawRuleValues) ?? null;
  return field === null ? [] : [{ path: `values.${field}`, code: 'order' }];
}

/** The values in the registry's order, or null when they are not the rule's: nobody guesses one. */
export function lawRuleValues(rule: LawRule, raw: unknown): AnyLawRuleValues | null {
  if (lawRuleIssues(rule, raw).length > 0) return null;
  const values = raw as AnyLawRuleValues;
  return Object.fromEntries(LAW_RULES[rule].fields.map(({ name }) => [name, values[name]!]));
}

export const sameValues = (rule: LawRule, a: AnyLawRuleValues, b: AnyLawRuleValues): boolean =>
  LAW_RULES[rule].fields.every(({ name }) => a[name] === b[name]);

/** A start is decided at least this long ahead; the database checks the same with its own clock. */
const DECIDED_AHEAD = { minutes: 1 } as const;
/** How far ahead a start may lie: a later one is a typing mistake. */
const MAX_YEARS_AHEAD = 10;

/** Midnight (or the first moment) of a day `YYYY-MM-DD` in the Market's zone; null: no such day. */
export function startOfDay(day: unknown, timeZone: string): Temporal.Instant | null {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  try {
    return Temporal.PlainDate.from(day, { overflow: 'reject' })
      .toZonedDateTime(timeZone)
      .toInstant();
  } catch {
    return null;
  }
}

/** Whether a start has come, or is too near to be decided any more. */
export const hasStarted = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now.add(DECIDED_AHEAD)) <= 0;

/** The first day whose midnight in the Market's zone lies after an instant. */
export function dayAfter(instant: Temporal.Instant, timeZone: string): Temporal.PlainDate {
  return instant.toZonedDateTimeISO(timeZone).toPlainDate().add({ days: 1 });
}

/**
 * The instant a change may not start before: its notice from now, and the start of the change it
 * follows, whichever is later. A start "now" fits only when neither is ahead.
 */
export function notBefore(
  noticeHours: number,
  followed: LawRuleVersion | null,
  now: Temporal.Instant,
): Temporal.Instant {
  const ready = noticeHours === 0 ? now : now.add({ hours: noticeHours, ...DECIDED_AHEAD });
  return followed !== null && Temporal.Instant.compare(followed.startsAt, ready) >= 0
    ? followed.startsAt.add(DECIDED_AHEAD)
    : ready;
}

/** Whether a day's start is still ahead, and not absurdly far. */
export function startIssue(at: Temporal.Instant, now: Temporal.Instant): 'past' | 'range' | null {
  if (hasStarted(at, now)) return 'past';
  const latest = now.toZonedDateTimeISO('UTC').add({ years: MAX_YEARS_AHEAD }).toInstant();
  return Temporal.Instant.compare(at, latest) > 0 ? 'range' : null;
}

export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 500;

/** An admin's reason, trimmed; null when it is too short, too long or holds control characters. */
export function lawRuleReason(raw: unknown): string | null {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  // Characters, as the database counts them.
  const { length } = Array.from(reason);
  const fits = length >= MIN_REASON_LENGTH && length <= MAX_REASON_LENGTH;
  return fits && !/[^\P{C}\n\r\t]/u.test(reason) ? reason : null;
}

export interface LawRuleVersion {
  readonly id: Id<'LawRuleVersion'>;
  readonly rule: LawRule;
  /** Null when the stored values are not the rule's: it is in force, and nobody can read it. */
  readonly values: AnyLawRuleValues | null;
  readonly startsAt: Temporal.Instant;
  readonly followsId: Id<'LawRuleVersion'> | null;
  readonly reason: string;
  readonly scheduledAt: Temporal.Instant;
  readonly scheduledBy: Id<'Account'>;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: Id<'Account'>;
    readonly reason: string;
  } | null;
}

/** Of a rule's live versions, the one with the latest start; null: none. */
export const lastOf = (live: readonly LawRuleVersion[]): LawRuleVersion | null =>
  live.reduce<LawRuleVersion | null>(
    (last, version) =>
      last === null || Temporal.Instant.compare(version.startsAt, last.startsAt) > 0
        ? version
        : last,
    null,
  );

/** The version in force at an instant; null: the Market's configuration. */
export const inForceAt = (
  live: readonly LawRuleVersion[],
  instant: Temporal.Instant,
): LawRuleVersion | null =>
  lastOf(live.filter(({ startsAt }) => Temporal.Instant.compare(startsAt, instant) <= 0));

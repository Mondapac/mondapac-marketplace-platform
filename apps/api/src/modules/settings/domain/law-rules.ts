import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';

// Law and tax rules (ADR-0076): numbers and choices a law or an adviser sets, changed by an admin from a date on
// without a release. A version holds a whole rule; "in force" is worked out, never stored. Only what
// the code can really do is a rule here: a new way to calculate comes with the change that builds it.

/** The rules that say how long records are kept: the port of `platform/retention` asks for exactly these. */
export interface RetentionRuleValues {
  readonly 'tax-status-evidence': { readonly retentionDays: number };
  readonly 'seller-applications': {
    readonly unfinishedMonths: number;
    readonly rejectedMonths: number;
  };
  readonly 'area-waiting-list': { readonly months: number };
  readonly 'email-mark': { readonly days: number };
  readonly 'sign-in-records': { readonly days: number };
  readonly 'unverified-accounts': { readonly days: number };
  readonly behaviour: { readonly accountMonths: number; readonly guestDays: number };
  readonly 'diet-reports': { readonly years: number };
  readonly 'accounting-packages': { readonly years: number };
}
export type RetentionRuleName = keyof RetentionRuleValues;

/** Every rule and its values. A version always holds all of them. */
export interface LawRuleValues extends RetentionRuleValues {
  /** Order totals with tax, in minor units of the Market's currency. */
  readonly 'invoice-limits': {
    /** From here a tax invoice is needed. */
    readonly requiredMinor: number;
    /** From here it names the buyer. */
    readonly buyerDetailsMinor: number;
  };
  /** The month (1 to 12) the Market's tax year starts in. */
  readonly 'tax-year': { readonly startMonth: number };
  /**
   * What a discount the platform pays does to the amount a seller's sale is taxed on. It counts for new
   * orders: each order keeps the answer it was placed under.
   */
  readonly 'platform-discount-tax': { readonly taxableAmount: 'does-not-reduce' | 'reduces' };
  /**
   * Whether the tax on Mondapac's commission is added to the commission or is inside it. It counts for
   * new orders, once Mondapac is registered: each order keeps the answer it was placed under.
   */
  readonly 'commission-tax': { readonly commissionTax: 'on-top' | 'included' };
  /** How a seller gets the document for commission that a refund gave back after its tax invoice. */
  readonly 'commission-returned': {
    /** An adjustment note of its own, or taken off the seller's next tax invoice. */
    readonly returnedCommission: 'own-document' | 'next-invoice';
    /** With `next-invoice`: after this many days without one it gets its own note. */
    readonly maxWaitDays: number;
  };
  /**
   * Whether Mondapac claims back the tax inside what it pays for. A report of past days asks which
   * choice held on the day of each cost, so a change never moves the figures of the days before it.
   */
  readonly 'own-tax-costs': {
    readonly courierInvoices: 'claimed' | 'not-claimed';
    /** Stripe's fees for card payments and for disputes. */
    readonly cardFees: 'claimed' | 'not-claimed';
  };
  /** An earlier price may be shown only when the unit really sold at it on enough days. */
  readonly 'was-price': {
    /** How many days back the sales are counted. */
    readonly windowDays: number;
    readonly minDaysAtPrice: number;
  };
  /** Marketing mails and phone notifications together, to one customer. */
  readonly 'marketing-mail': {
    readonly maxMessages: number;
    readonly perDays: number;
    /** Nothing leaves from here until `quietUntil`, minutes after midnight in the Market's zone. */
    readonly quietFrom: number;
    readonly quietUntil: number;
  };
  /** How many days before a worse points program starts its customers are told. */
  readonly 'points-notice': { readonly days: number };
  /** How many days before a worse membership plan starts its members are told. */
  readonly 'plan-notice': { readonly days: number };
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
  /** What happens when a new version of the Seller terms is published. */
  readonly 'seller-terms-acceptance': {
    /** Nobody is asked; sellers are asked and reminded; or their sales also stop when the days are over. */
    readonly whenNew: 'not-asked' | 'remind-only' | 'stop-sales';
    /** Full days a seller has to accept, counted from the day it is asked. */
    readonly acceptDays: number;
    /** How many days before the end it is reminded. */
    readonly reminderDays: number;
  };
  /** What follows when a seller has paid orders and no payout account. */
  readonly 'seller-payout-account': {
    /** Nothing; sellers are reminded; or their new sales also stop, and later a person reviews the case. */
    readonly whenMissing: 'nothing' | 'remind-only' | 'stop-sales';
    /** Full days after the first paid order until new sales stop. */
    readonly stopDays: number;
    /** How many days before that it is reminded. */
    readonly reminderDays: number;
    /** Full days after the first paid order until the review; more than `stopDays`. */
    readonly reviewDays: number;
  };
  /** What happens when a new version of the buyers' Terms of use is published. */
  readonly 'buyer-terms-notice': {
    /** Nobody is told, or every customer gets one email. Nobody is asked to accept again. */
    readonly whenTermsChange: 'not-told' | 'email';
    /** Full days between a customer's email and the day the new version applies from. */
    readonly noticeDays: number;
  };
  /** When a seller is closed for buying over its indirect-tax status (ADR-0073 decision 3). */
  readonly 'buying-gate': {
    /** Whether a seller whose status is not settled is closed. */
    readonly gate: 'off' | 'on';
    /** While it is on: what an unsettled later difference with the register does after its deadline. */
    readonly difference: 'warn' | 'close';
  };
}
export type LawRule = keyof LawRuleValues;
/** Every option of every choice: a list of its own, because the audit needs it literal. */
export const LAW_RULE_OPTIONS = [
  'does-not-reduce',
  'reduces',
  'on-top',
  'included',
  'not-subtracted',
  'subtracted',
  'not-asked',
  'nothing',
  'remind-only',
  'stop-sales',
  'not-told',
  'email',
  'own-document',
  'next-invoice',
  'off',
  'on',
  'warn',
  'close',
  'claimed',
  'not-claimed',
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
  /** The other admins hear of every change and cancellation, also of one that needs no notice. */
  readonly alwaysTold?: true;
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

const MINUTES_A_DAY = 24 * 60;

/** Whether a minute that was quiet is not any more. The end of the window is not quiet. */
function lessQuiet(before: AnyLawRuleValues, after: AnyLawRuleValues): boolean {
  const isQuiet = (values: AnyLawRuleValues, minute: number) => {
    const [from, until] = [Number(values.quietFrom), Number(values.quietUntil)];
    return from <= until ? minute >= from && minute < until : minute >= from || minute < until;
  };
  return Array.from({ length: MINUTES_A_DAY }, (_, minute) => minute).some(
    (minute) => isQuiet(before, minute) && !isQuiet(after, minute),
  );
}

const fewerDays = (before: AnyLawRuleValues | null, after: AnyLawRuleValues): number =>
  before !== null && after.days! < before.days! ? RISKY_NOTICE_HOURS : 0;

/** What a new version of the Seller terms does, from the mildest. */
const TERMS_STEPS: readonly unknown[] = ['not-asked', 'remind-only', 'stop-sales'];
/** What a missing payout account does, from the mildest. */
const PAYOUT_ACCOUNT_STEPS: readonly unknown[] = ['nothing', 'remind-only', 'stop-sales'];

/**
 * The notice of a retention period: long when any of its values gets shorter. Without a period every
 * record is kept, so a first one is shorter too.
 */
const RETENTION_NOTICE: Pick<LawRuleDefinition, 'noticeHours' | 'mostNoticeHours'> = {
  noticeHours: (before, after) =>
    before === null || Object.keys(after).some((name) => after[name]! < before[name]!)
      ? LONG_NOTICE_HOURS
      : 0,
  mostNoticeHours: LONG_NOTICE_HOURS,
};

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
    ...RETENTION_NOTICE,
  },
  'seller-applications': {
    fields: [
      { name: 'unfinishedMonths', min: 1, max: 84 },
      { name: 'rejectedMonths', min: 1, max: 84 },
    ],
    ...RETENTION_NOTICE,
  },
  'area-waiting-list': {
    fields: [{ name: 'months', min: 1, max: 36 }],
    ...RETENTION_NOTICE,
  },
  'email-mark': {
    // It ends at the start of a month, so a shorter one would keep nothing.
    fields: [{ name: 'days', min: 62, max: 1830 }],
    ...RETENTION_NOTICE,
  },
  'sign-in-records': {
    fields: [{ name: 'days', min: 30, max: 730 }],
    ...RETENTION_NOTICE,
  },
  'unverified-accounts': {
    fields: [{ name: 'days', min: 1, max: 90 }],
    ...RETENTION_NOTICE,
  },
  behaviour: {
    fields: [
      { name: 'accountMonths', min: 1, max: 24 },
      { name: 'guestDays', min: 1, max: 90 },
    ],
    ...RETENTION_NOTICE,
  },
  'diet-reports': {
    // The least is what the guard of `catalog.product_diet_reports` keeps too.
    fields: [{ name: 'years', min: 1, max: 10 }],
    ...RETENTION_NOTICE,
  },
  'accounting-packages': {
    // Five years, the least a tax record is kept in Australia, to twenty. `reporting.month_end_packages`
    // keeps the same least.
    fields: [{ name: 'years', min: 5, max: 20 }],
    ...RETENTION_NOTICE,
  },
  'platform-discount-tax': {
    fields: [{ name: 'taxableAmount', options: ['does-not-reduce', 'reduces'] }],
    // Either way sellers owe another GST, and an order placed under a mistake keeps it.
    noticeHours: () => RISKY_NOTICE_HOURS,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'commission-tax': {
    fields: [{ name: 'commissionTax', options: ['on-top', 'included'] }],
    // It changes what every seller is paid, and an order placed under a mistake keeps it.
    noticeHours: () => RISKY_NOTICE_HOURS,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'commission-returned': {
    fields: [
      { name: 'returnedCommission', options: ['own-document', 'next-invoice'] },
      // Most sellers are paid each week: with fewer days a next invoice would never come in time.
      { name: 'maxWaitDays', min: 7, max: 90 },
    ],
    // Documents are never written again, so a mistake is stopped before the first one.
    noticeHours: () => RISKY_NOTICE_HOURS,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'own-tax-costs': {
    fields: [
      { name: 'courierInvoices', options: ['claimed', 'not-claimed'] },
      { name: 'cardFees', options: ['claimed', 'not-claimed'] },
    ],
    // It moves an estimate that admins read, from its day on: no order, payout or document has it.
    noticeHours: () => 0,
    mostNoticeHours: 0,
  },
  'was-price': {
    fields: [
      // The history of prices answers for 366 days at most.
      { name: 'windowDays', min: 30, max: 365 },
      { name: 'minDaysAtPrice', min: 1, max: 365 },
    ],
    misfit: ({ windowDays, minDaysAtPrice }) =>
      minDaysAtPrice! > windowDays! ? 'minDaysAtPrice' : null,
    // Earlier prices that could not be shown before: fewer days, a longer window (more days to find
    // them in) and a shorter one (sales of a month ago no longer weigh). A first rule allows them all.
    noticeHours: (before, after) =>
      before === null ||
      after.windowDays !== before.windowDays ||
      after.minDaysAtPrice! < before.minDaysAtPrice!
        ? RISKY_NOTICE_HOURS
        : 0,
    mostNoticeHours: RISKY_NOTICE_HOURS,
  },
  'marketing-mail': {
    fields: [
      // Two, because `notifications` keeps the instants of a customer's last two mails, for 30 days.
      { name: 'maxMessages', min: 1, max: 2 },
      { name: 'perDays', min: 1, max: 30 },
      { name: 'quietFrom', min: 0, max: MINUTES_A_DAY - 1 },
      { name: 'quietUntil', min: 0, max: MINUTES_A_DAY - 1 },
    ],
    // The same time twice says neither "never quiet" nor "always".
    misfit: ({ quietFrom, quietUntil }) => (quietFrom === quietUntil ? 'quietUntil' : null),
    // A Market without the rule sends no marketing mail: a first one starts it.
    noticeHours: (before, after) =>
      before === null ||
      after.maxMessages! > before.maxMessages! ||
      after.perDays! < before.perDays! ||
      lessQuiet(before, after)
        ? RISKY_NOTICE_HOURS
        : 0,
    mostNoticeHours: RISKY_NOTICE_HOURS,
  },
  'points-notice': {
    fields: [{ name: 'days', min: 30, max: 365 }],
    noticeHours: fewerDays,
    mostNoticeHours: RISKY_NOTICE_HOURS,
  },
  'plan-notice': {
    fields: [{ name: 'days', min: 14, max: 365 }],
    noticeHours: fewerDays,
    mostNoticeHours: RISKY_NOTICE_HOURS,
  },
  'seller-registration-warning': {
    fields: [
      { name: 'thresholdMinor', min: 1, max: 1_000_000_000 },
      { name: 'warnFromPercent', min: 50, max: 100 },
      { name: 'refunds', options: ['not-subtracted', 'subtracted'] },
      { name: 'projectionDays', min: 30, max: 365 },
    ],
    // Sellers read these numbers as the law's: a mistake either way is stopped before one sees it.
    noticeHours: () => RISKY_NOTICE_HOURS,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'seller-terms-acceptance': {
    fields: [
      { name: 'whenNew', options: ['not-asked', 'remind-only', 'stop-sales'] },
      // The Seller terms promise at least 30 days.
      { name: 'acceptDays', min: 30, max: 365 },
      // Always inside the days to accept.
      { name: 'reminderDays', min: 1, max: 29 },
    ],
    // A stronger step writes to every seller and may stop its sales; fewer days stop them sooner.
    noticeHours: (before, after) => {
      const step = (values: AnyLawRuleValues | null) =>
        Math.max(0, TERMS_STEPS.indexOf(values?.whenNew));
      return step(after) > step(before) ||
        (before !== null && after.acceptDays! < before.acceptDays!)
        ? RISKY_NOTICE_HOURS
        : 0;
    },
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'seller-payout-account': {
    fields: [
      { name: 'whenMissing', options: ['nothing', 'remind-only', 'stop-sales'] },
      // The Seller terms promise 30 and 60 days, and no hold of a review from day 90.
      { name: 'stopDays', min: 30, max: 88 },
      // Always inside the days until the stop.
      { name: 'reminderDays', min: 1, max: 29 },
      { name: 'reviewDays', min: 60, max: 89 },
    ],
    misfit: ({ stopDays, reviewDays }) => (reviewDays! > stopDays! ? null : 'reviewDays'),
    // A stronger step writes to sellers and may stop their sales; fewer days stop them sooner.
    noticeHours: (before, after) => {
      const step = (values: AnyLawRuleValues | null) =>
        Math.max(0, PAYOUT_ACCOUNT_STEPS.indexOf(values?.whenMissing));
      return step(after) > step(before) ||
        (before !== null &&
          (after.stopDays! < before.stopDays! || after.reviewDays! < before.reviewDays!))
        ? RISKY_NOTICE_HOURS
        : 0;
    },
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'buyer-terms-notice': {
    fields: [
      { name: 'whenTermsChange', options: ['not-told', 'email'] },
      // The Terms of use promise at least 14 days.
      { name: 'noticeDays', min: 14, max: 90 },
    ],
    // Mails to every customer cannot be called back; fewer days tell them later.
    noticeHours: (before, after) =>
      (after.whenTermsChange === 'email' && before?.whenTermsChange !== 'email') ||
      (before !== null && after.noticeDays! < before.noticeDays!)
        ? RISKY_NOTICE_HOURS
        : 0,
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
  },
  'buying-gate': {
    fields: [
      { name: 'gate', options: ['off', 'on'] },
      { name: 'difference', options: ['warn', 'close'] },
    ],
    // Whatever can close more sellers waits; what opens them does not, so that a mistake ends at once.
    noticeHours: (before, after) => {
      const closesMore =
        after.gate === 'on' &&
        (before?.gate !== 'on' || (after.difference === 'close' && before.difference !== 'close'));
      return closesMore ? RISKY_NOTICE_HOURS : 0;
    },
    mostNoticeHours: RISKY_NOTICE_HOURS,
    cancelFree: true,
    // Off gives up a tax control, and a cancelled "off" leaves stores closed: nobody finds out later.
    alwaysTold: true,
  },
};
/** The rules in the page's order: a list of its own, because audit and events need it literal. */
export const LAW_RULE_NAMES = [
  'invoice-limits',
  'tax-year',
  'tax-status-evidence',
  'seller-applications',
  'area-waiting-list',
  'email-mark',
  'sign-in-records',
  'unverified-accounts',
  'behaviour',
  'diet-reports',
  'accounting-packages',
  'platform-discount-tax',
  'commission-tax',
  'commission-returned',
  'own-tax-costs',
  'was-price',
  'marketing-mail',
  'points-notice',
  'plan-notice',
  'seller-registration-warning',
  'seller-terms-acceptance',
  'seller-payout-account',
  'buyer-terms-notice',
  'buying-gate',
] as const satisfies readonly LawRule[];
/** The rules records are deleted by: only these can be put on hold. */
export const RETENTION_RULE_NAMES = [
  'tax-status-evidence',
  'seller-applications',
  'area-waiting-list',
  'email-mark',
  'sign-in-records',
  'unverified-accounts',
  'behaviour',
  'diet-reports',
  'accounting-packages',
] as const satisfies readonly RetentionRuleName[];

export const isLawRule = (name: unknown): name is LawRule =>
  typeof name === 'string' && Object.hasOwn(LAW_RULES, name);

export const isRetentionRule = (name: unknown): name is RetentionRuleName =>
  RETENTION_RULE_NAMES.some((rule) => rule === name);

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

/**
 * A decision to stop the clean-up of a rule (a legal hold), or to end that stop. One row each, never
 * changed: the last one counts.
 */
export interface LawRuleHold {
  readonly id: Id<'LawRuleHold'>;
  readonly rule: RetentionRuleName;
  /** 1, 2, 3 within the rule: a hold, its end, the next hold. */
  readonly seq: number;
  /** True: a hold, at once. False: its end, after the long notice, because deleting starts again. */
  readonly held: boolean;
  readonly effectiveAt: Temporal.Instant;
  readonly reason: string;
  readonly decidedAt: Temporal.Instant;
  readonly decidedBy: Id<'Account'>;
}

/** Whether a rule is on hold, by its last decision; null: never decided. */
export const isHeld = (last: LawRuleHold | null, now: Temporal.Instant): boolean =>
  last !== null && (last.held || Temporal.Instant.compare(last.effectiveAt, now) > 0);

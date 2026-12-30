// The Seller sign-up settings of the Market (apps/api settings module; seller sign-up journey PRs 0.4
// and 2.4a; Connections PR 2): the switch, within how many business days an application is answered, and
// whether the business register is asked by itself. The panel shows what the API answers; it decides nothing.

export const SELLER_SIGN_UP_VIEW_PERMISSION = 'settings.seller-sign-up.view';
/** Protected: every change asks for a fresh two-step code. */
export const SELLER_SIGN_UP_MANAGE_PERMISSION = 'settings.seller-sign-up.manage';
export const SELLER_SIGN_UP_PATH = 'settings/admin/seller-sign-up';
export const SELLER_SIGN_UP_HREF = '/settings/seller-sign-up';
export const SELLER_SIGN_UP_CODE = 'seller-sign-up';
export const ANSWER_DAYS_CODE = 'seller-application-answer-days';
/** Whether the platform asks the business register about each seller's number by itself. */
export const REGISTER_CODE = 'seller-register-lookup';
/** Whether sellers with an unfinished application are reminded by email. */
export const REMINDERS_CODE = 'seller-application-reminders';
export const ANSWER_DAYS_BOUNDS = { min: 1, max: 10 } as const;

export interface SellerSignUpAnswer {
  readonly open: boolean;
  /** 0 while the Market starts from its configuration, then 1, 2, ... per change. */
  readonly version: number;
  /** Null when an older API does not name it: the page then leaves it out. */
  readonly answerDays: { readonly value: string; readonly version: number } | null;
  /** Null in a Market with no business register to ask, or when an older API does not name it. */
  readonly register: { readonly on: boolean; readonly version: number } | null;
  /** Null when an older API does not name it. */
  readonly reminders: { readonly on: boolean; readonly version: number } | null;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly reviewed: boolean;
}

interface Row {
  readonly code?: unknown;
  readonly value?: unknown;
  readonly version?: unknown;
  readonly review?: { readonly reviewed?: unknown };
}

/** The whole number as the API stores it, or null when it is not one from 1 to 10. */
export function answerDaysOf(typed: string): string | null {
  const text = typed.trim();
  const { min, max } = ANSWER_DAYS_BOUNDS;
  if (!/^[0-9]{1,2}$/.test(text)) return null;
  const days = Number(text);
  return days >= min && days <= max ? String(days) : null;
}

/**
 * The answer of the GET route, or of the PUT route over what was saved `before` (it names only what
 * it changed). Null when it does not say whether sign-up is open.
 */
export function sellerSignUpAnswerOf(
  body: unknown,
  before: SellerSignUpAnswer | null = null,
): SellerSignUpAnswer | null {
  const rows = (body as { settings?: unknown } | null)?.settings;
  if (!Array.isArray(rows)) return null;
  const rowOf = (code: string) => {
    const row = (rows as (Row | null)[]).find((candidate) => candidate?.code === code);
    return typeof row?.version === 'number' && typeof row.value === 'string'
      ? { value: row.value, version: row.version, reviewed: row.review?.reviewed === true }
      : null;
  };
  const sign = rowOf(SELLER_SIGN_UP_CODE);
  const days = rowOf(ANSWER_DAYS_CODE);
  const register = rowOf(REGISTER_CODE);
  const reminders = rowOf(REMINDERS_CODE);
  if (sign === null ? before === null : sign.value !== 'on' && sign.value !== 'off') return null;
  return {
    open: sign === null ? before!.open : sign.value === 'on',
    version: sign?.version ?? before!.version,
    answerDays:
      days === null ? (before?.answerDays ?? null) : { value: days.value, version: days.version },
    register:
      register === null
        ? (before?.register ?? null)
        : { on: register.value === 'on', version: register.version },
    reminders:
      reminders === null
        ? (before?.reminders ?? null)
        : { on: reminders.value === 'on', version: reminders.version },
    reviewed: sign?.reviewed ?? before!.reviewed,
  };
}

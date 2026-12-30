// Answer of GET sellers/admin/:sellerId/progress (apps/api draft-progress.dto.ts): where a seller
// that has submitted nothing stands. No business detail in clear; the owner is personal data
// (escaped text only, never logged).

export const progressPath = (sellerId: string) => `sellers/admin/${sellerId}/progress`;

export const STEP_STATES = ['done', 'to-do', 'waiting', 'needs-attention'] as const;
export const STEP_KEYS = ['business', 'activity', 'address', 'number', 'slug', 'submit'] as const;

export const reminderPath = (sellerId: string) => `sellers/admin/${sellerId}/reminder`;
/** Sending a reminder; reading how many went out needs the page's own key only. */
export const REMINDER_PERMISSION = 'sellers.seller-file.review';
export const REMINDERS_MAX = 3;

export interface SellerReminders {
  readonly sentCount: number;
  readonly lastSentAt: string;
  readonly stopped: boolean;
}

export interface ProgressStep {
  /** `sellers.steps.<key>`, one of {@link STEP_KEYS}. */
  readonly titleKey: string;
  readonly state: string;
  readonly fieldsLeft: number | null;
}

export interface SellerProgress {
  readonly sellerId: string;
  readonly status: string;
  readonly storeName: string | null;
  readonly slug: string | null;
  readonly origin: 'self' | 'invitation';
  readonly owner: { readonly displayName: string | null; readonly email: string } | null;
  readonly serviceAreaCode: string | null;
  readonly serviceAreaName: string | null;
  readonly outsideServiceArea: boolean | null;
  readonly timezone: string | null;
  readonly missing: readonly string[];
  readonly steps: readonly ProgressStep[];
  readonly submitted: boolean;
  /** Null: none went out. Absent: an older API, which cannot send one either. */
  readonly reminders?: SellerReminders | null;
  /** A rejected seller: false once its applications are used up. Null in every other state. */
  readonly mayApplyAgain?: boolean | null;
  readonly createdAt: string;
  readonly lastChangedAt: string;
}

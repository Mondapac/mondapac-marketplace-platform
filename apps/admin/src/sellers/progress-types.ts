// Answer of GET sellers/admin/:sellerId/progress (apps/api draft-progress.dto.ts): where a seller
// that has submitted nothing stands. No business detail in clear; the owner is personal data
// (escaped text only, never logged).

export const progressPath = (sellerId: string) => `sellers/admin/${sellerId}/progress`;

export const STEP_STATES = ['done', 'to-do', 'waiting', 'needs-attention'] as const;
export const STEP_KEYS = ['business', 'activity', 'address', 'number', 'slug', 'submit'] as const;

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
  /** A rejected seller: false once its applications are used up. Null in every other state. */
  readonly mayApplyAgain?: boolean | null;
  readonly createdAt: string;
  readonly lastChangedAt: string;
}

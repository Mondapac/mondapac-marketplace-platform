// Answers of the admin routes for seller membership plans (apps/api memberships
// memberships.controller.ts, membership M1). Reading needs the protected `memberships.plan.view`;
// every change needs the protected `memberships.plan.manage`, and setting a plan's entitlement,
// putting a seller on a plan or granting an override asks a fresh two-step code (step-up action
// `memberships.plan.change`, asked in place by the guarded call). Ending an override early takes
// access away and asks no code.

export const MEMBERSHIPS_VIEW_PERMISSION = 'memberships.plan.view';
export const MEMBERSHIPS_MANAGE_PERMISSION = 'memberships.plan.manage';
export const MEMBERSHIP_PLANS_HREF = '/settings/membership-plans';
export const PLANS_PATH = 'memberships/admin/plans';
export const OVERRIDES_PATH = 'memberships/admin/overrides';
/** The seller assistant's entitlement key (M1). */
export const ASSISTANT_KEY = 'assistant.seller';
/** The photo studio's background removal (photo studio phase 2d). */
export const PHOTO_STUDIO_KEY = 'catalog.photo-studio';
export type EntitlementKey = typeof ASSISTANT_KEY | typeof PHOTO_STUDIO_KEY;

export const planEntitlementPath = (plan: string, key: EntitlementKey = ASSISTANT_KEY) =>
  `${PLANS_PATH}/${plan}/entitlements/${key}`;
export const sellerMembershipPath = (sellerId: string) => `memberships/admin/sellers/${sellerId}`;
export const sellerPlanPath = (sellerId: string) => `${sellerMembershipPath(sellerId)}/plan`;
export const endOverridePath = (overrideId: string) => `${OVERRIDES_PATH}/${overrideId}/end`;

export const ASSISTANT_FEATURES = ['price-list', 'bulk-edit', 'today', 'photo-pdf'] as const;
export type AssistantFeature = (typeof ASSISTANT_FEATURES)[number];

/** What a plan or an override gives for `assistant.seller`. */
export interface AssistantValue {
  readonly enabled: boolean;
  /** For the whole seller team. */
  readonly messagesPerMonth: number;
  readonly filesPerMonth: number;
  readonly rowsPerFile: number;
  readonly features: readonly string[];
  /** Micro US dollars: 500000 is 0.50 USD. */
  readonly dailySpendCapMicroUsd: number;
}

/** The background removal modes, in the order the form lists them. */
export const CUTOUT_MODES = ['automatic', 'manual', 'off'] as const;
export type CutoutMode = (typeof CUTOUT_MODES)[number];

/** What a plan or an override gives for `catalog.photo-studio`. */
export interface PhotoStudioValue {
  readonly cutoutMode: CutoutMode;
  /** Photos a calendar month of the Market; a photo counts once. */
  readonly cutoutsPerMonth: number;
  /** Today only `no-cutout`: once the month is used, new photos stay on the white frame. */
  readonly whenLimitReached: string;
}

export interface PhotoStudioLimits {
  readonly cutoutsPerMonth: number;
}

export interface AssistantLimits {
  readonly messagesPerMonth: number;
  readonly filesPerMonth: number;
  readonly rowsPerFile: number;
  readonly dailySpendCapMicroUsd: number;
}

export interface PlanEntitlement {
  readonly entitlementKey: string;
  /** The key's value; null: the plan gives no assistant. */
  readonly value: AssistantValue | PhotoStudioValue | null;
  /** True while the plan has no row and the value is its default (photo studio only). */
  readonly isDefault?: boolean;
  /** 0 while the plan has no row. */
  readonly version: number;
  readonly updatedAt: string | null;
  readonly updatedByAccountId: string | null;
}

export interface Plan {
  readonly code: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly entitlements: readonly PlanEntitlement[];
}

export interface Plans {
  readonly plans: readonly Plan[];
  readonly entitlementKeys: readonly string[];
  readonly assistantFeatures: readonly string[];
  readonly assistantLimits: AssistantLimits;
  readonly photoStudioLimits?: PhotoStudioLimits;
}

export interface Override {
  readonly id: string;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly entitlementKey: string;
  readonly value: AssistantValue | PhotoStudioValue | null;
  readonly reason: string;
  readonly grantedAt: string;
  readonly grantedByAccountId: string;
  readonly endsAt: string;
  readonly endedAt: string | null;
  /** 1 while open, 2 once ended early. */
  readonly version: number;
}

export interface Overrides {
  readonly overrides: readonly Override[];
}

export interface SellerMembership {
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly plan: string;
  /** 0 while the seller is on the default plan without a row. */
  readonly planVersion: number;
  readonly planReason: string | null;
  readonly planChangedAt: string | null;
  readonly planChangedByAccountId: string | null;
  readonly entitlements: {
    readonly plan: string;
    /** null: the seller has no assistant now. */
    readonly assistantSeller: {
      readonly value: AssistantValue;
      readonly source: 'plan' | 'override';
      readonly endsAt: string | null;
    } | null;
    /** null: it could not be read (no background removal). */
    readonly photoStudio?: {
      readonly value: PhotoStudioValue;
      readonly source: 'plan' | 'override';
      readonly endsAt: string | null;
    } | null;
  };
  readonly openOverrides: readonly Override[];
}

/** The assistant entitlement of a plan, or null when the plan has none. */
export function assistantOf(
  plan: Plan,
): (PlanEntitlement & { readonly value: AssistantValue | null }) | null {
  return (
    (plan.entitlements.find((e) => e.entitlementKey === ASSISTANT_KEY) as
      (PlanEntitlement & { readonly value: AssistantValue | null }) | undefined) ?? null
  );
}

/** The photo studio entitlement of a plan (its row or its default), or null when absent. */
export function photoStudioOf(
  plan: Plan,
): (PlanEntitlement & { readonly value: PhotoStudioValue | null }) | null {
  return (
    (plan.entitlements.find((e) => e.entitlementKey === PHOTO_STUDIO_KEY) as
      (PlanEntitlement & { readonly value: PhotoStudioValue | null }) | undefined) ?? null
  );
}

/** The 100,000 photos a month of the API when an older API answers without limits. */
export const DEFAULT_PHOTO_STUDIO_LIMITS: PhotoStudioLimits = { cutoutsPerMonth: 100_000 };

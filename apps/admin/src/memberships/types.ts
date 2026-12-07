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
/** The only entitlement key of M1. */
export const ASSISTANT_KEY = 'assistant.seller';

export const planEntitlementPath = (plan: string) =>
  `${PLANS_PATH}/${plan}/entitlements/${ASSISTANT_KEY}`;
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

export interface AssistantLimits {
  readonly messagesPerMonth: number;
  readonly filesPerMonth: number;
  readonly rowsPerFile: number;
  readonly dailySpendCapMicroUsd: number;
}

export interface PlanEntitlement {
  readonly entitlementKey: string;
  /** null: the plan gives no assistant. */
  readonly value: AssistantValue | null;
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
}

export interface Override {
  readonly id: string;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly entitlementKey: string;
  readonly value: AssistantValue | null;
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
  };
  readonly openOverrides: readonly Override[];
}

/** The assistant entitlement of a plan, or null when the plan has none. */
export function assistantOf(plan: Plan): PlanEntitlement | null {
  return plan.entitlements.find((e) => e.entitlementKey === ASSISTANT_KEY) ?? null;
}

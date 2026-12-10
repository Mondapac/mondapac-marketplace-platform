import { ApiProperty, getSchemaPath } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import type { SellerEntitlements } from '../contracts/memberships.facade';
import type {
  OverrideView,
  PlanEntitlementView,
  PlansView,
  SellerMembershipView,
} from '../application/use-cases/view-plans.use-case';
import {
  ASSISTANT_FEATURES,
  CUTOUT_MODES,
  ENTITLEMENT_KEYS,
  WHEN_LIMIT_REACHED,
  type EntitlementValue,
} from '../domain/entitlements';
import { SELLER_PLAN_CODES } from '../domain/plans';

const iso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();

export class AssistantSellerValueBody {
  @ApiProperty({ description: 'Whether the seller team may use the assistant' }) enabled!: boolean;
  @ApiProperty({ minimum: 0, maximum: 100_000, description: 'For the whole seller team' })
  messagesPerMonth!: number;
  @ApiProperty({ minimum: 0, maximum: 10_000 }) filesPerMonth!: number;
  @ApiProperty({ minimum: 0, maximum: 2_000 }) rowsPerFile!: number;
  @ApiProperty({ enum: ASSISTANT_FEATURES, isArray: true }) features!: string[];
  @ApiProperty({
    minimum: 0,
    maximum: 100_000_000,
    description: 'Daily AI spend cap of the seller, in micro US dollars (500000 = 0.50 USD)',
  })
  dailySpendCapMicroUsd!: number;
}

export class PhotoStudioValueBody {
  @ApiProperty({
    enum: CUTOUT_MODES,
    description: 'automatic: every new photo; manual: the photos the seller asks for; off: none',
  })
  cutoutMode!: string;
  @ApiProperty({
    type: 'integer',
    minimum: 0,
    maximum: 100_000,
    description: 'Background removals a calendar month of the Market; a photo counts once',
  })
  cutoutsPerMonth!: number;
  @ApiProperty({
    enum: WHEN_LIMIT_REACHED,
    description: 'no-cutout: once the month is used, new photos stay on the white frame',
  })
  whenLimitReached!: string;
}

const VALUE_SCHEMA = {
  oneOf: [
    { $ref: getSchemaPath(AssistantSellerValueBody) },
    { $ref: getSchemaPath(PhotoStudioValueBody) },
  ],
  description:
    'The value of the key: AssistantSellerValueBody for assistant.seller, PhotoStudioValueBody ' +
    'for catalog.photo-studio',
};

export class PlanEntitlementBody {
  @ApiProperty({ enum: ENTITLEMENT_KEYS }) entitlementKey!: string;
  @ApiProperty({
    ...VALUE_SCHEMA,
    nullable: true,
    description: `${VALUE_SCHEMA.description}. null: the plan has no such entitlement (off)`,
  })
  value!: EntitlementValueBody | null;
  @ApiProperty({
    description: 'True while the plan has no row and value is its default (catalog.photo-studio)',
  })
  isDefault!: boolean;
  @ApiProperty({ description: '0 when the plan has no row yet' }) version!: number;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) updatedByAccountId!: string | null;
}

export class PlanBody {
  @ApiProperty({ enum: SELLER_PLAN_CODES }) code!: string;
  @ApiProperty({ example: 'Pro' }) name!: string;
  @ApiProperty({ description: 'The plan of a seller no admin put on a plan' }) isDefault!: boolean;
  @ApiProperty({ type: [PlanEntitlementBody] }) entitlements!: PlanEntitlementBody[];
}

export type EntitlementValueBody = AssistantSellerValueBody | PhotoStudioValueBody;

export class AssistantLimitsBody {
  @ApiProperty() messagesPerMonth!: number;
  @ApiProperty() filesPerMonth!: number;
  @ApiProperty() rowsPerFile!: number;
  @ApiProperty() dailySpendCapMicroUsd!: number;
}

export class PhotoStudioLimitsBody {
  @ApiProperty() cutoutsPerMonth!: number;
}

export class PlansBody {
  @ApiProperty({ type: [PlanBody] }) plans!: PlanBody[];
  @ApiProperty({ enum: ENTITLEMENT_KEYS, isArray: true }) entitlementKeys!: string[];
  @ApiProperty({ enum: ASSISTANT_FEATURES, isArray: true }) assistantFeatures!: string[];
  @ApiProperty({ type: AssistantLimitsBody }) assistantLimits!: AssistantLimitsBody;
  @ApiProperty({ enum: CUTOUT_MODES, isArray: true }) cutoutModes!: string[];
  @ApiProperty({ enum: WHEN_LIMIT_REACHED, isArray: true }) whenLimitReached!: string[];
  @ApiProperty({ type: PhotoStudioLimitsBody }) photoStudioLimits!: PhotoStudioLimitsBody;
}

export class EntitlementGrantBody {
  @ApiProperty({ type: AssistantSellerValueBody }) value!: AssistantSellerValueBody;
  @ApiProperty({ enum: ['plan', 'override'] }) source!: 'plan' | 'override';
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) endsAt!: string | null;
}

export class PhotoStudioGrantBody {
  @ApiProperty({ type: PhotoStudioValueBody }) value!: PhotoStudioValueBody;
  @ApiProperty({ enum: ['plan', 'override'] }) source!: 'plan' | 'override';
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) endsAt!: string | null;
}

export class SellerEntitlementsBody {
  @ApiProperty({ enum: SELLER_PLAN_CODES }) plan!: string;
  @ApiProperty({
    type: EntitlementGrantBody,
    nullable: true,
    description: 'null: the seller has no assistant now',
  })
  assistantSeller!: EntitlementGrantBody | null;
  @ApiProperty({
    type: PhotoStudioGrantBody,
    nullable: true,
    description: 'null: it could not be read (no background removal)',
  })
  photoStudio!: PhotoStudioGrantBody | null;
}

export class OverrideBody {
  @ApiProperty() id!: string;
  @ApiProperty() sellerId!: string;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty({ enum: ENTITLEMENT_KEYS }) entitlementKey!: string;
  @ApiProperty({ ...VALUE_SCHEMA, nullable: true })
  value!: EntitlementValueBody | null;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) grantedAt!: string;
  @ApiProperty() grantedByAccountId!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) endedAt!: string | null;
  @ApiProperty({ description: '1 while open, 2 once ended early' }) version!: number;
}

export class OverridesBody {
  @ApiProperty({ type: [OverrideBody] }) overrides!: OverrideBody[];
}

export class OverrideChangeBody {
  @ApiProperty({ type: OverrideBody }) override!: OverrideBody;
}

export class SellerMembershipBody {
  @ApiProperty() sellerId!: string;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty({ enum: SELLER_PLAN_CODES }) plan!: string;
  @ApiProperty({ description: '0 while the seller is on the default plan without a row' })
  planVersion!: number;
  @ApiProperty({ type: String, nullable: true }) planReason!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) planChangedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) planChangedByAccountId!: string | null;
  @ApiProperty({ type: SellerEntitlementsBody }) entitlements!: SellerEntitlementsBody;
  @ApiProperty({ type: [OverrideBody] }) openOverrides!: OverrideBody[];
}

export class ChangePlanEntitlementRequest {
  @ApiProperty({ description: 'The version the admin saw; 0 when the plan has no row yet' })
  expectedVersion!: number;
  @ApiProperty(VALUE_SCHEMA) value!: EntitlementValueBody;
}

export class ChangeSellerPlanRequest {
  @ApiProperty({ enum: SELLER_PLAN_CODES }) plan!: string;
  @ApiProperty({ description: "The seller plan's version the admin saw; 0 without a row" })
  expectedVersion!: number;
  @ApiProperty({ description: '1 to 500 characters, kept on the row' }) reason!: string;
}

export class GrantOverrideRequest {
  @ApiProperty() sellerId!: string;
  @ApiProperty({ enum: ENTITLEMENT_KEYS }) entitlementKey!: string;
  @ApiProperty(VALUE_SCHEMA) value!: EntitlementValueBody;
  @ApiProperty({ format: 'date-time', description: '1 hour to 366 days from now' })
  endsAt!: string;
  @ApiProperty({ description: '1 to 500 characters, kept on the row' }) reason!: string;
}

export class EndOverrideRequest {
  @ApiProperty({ description: 'The version the admin saw (1)' }) expectedVersion!: number;
}

const valueBody = (value: EntitlementValue | null): EntitlementValueBody | null =>
  value === null
    ? null
    : 'features' in value
      ? { ...value, features: [...value.features] }
      : { ...value };

export const plansBody = (view: PlansView): PlansBody => ({
  plans: view.plans.map((plan) => ({
    code: plan.code,
    name: plan.name,
    isDefault: plan.isDefault,
    entitlements: plan.entitlements.map(planEntitlementBody),
  })),
  entitlementKeys: [...view.entitlementKeys],
  assistantFeatures: [...view.assistantFeatures],
  assistantLimits: { ...view.assistantLimits },
  cutoutModes: [...view.cutoutModes],
  whenLimitReached: [...view.whenLimitReached],
  photoStudioLimits: { ...view.photoStudioLimits },
});

export const planEntitlementBody = (view: PlanEntitlementView): PlanEntitlementBody => ({
  entitlementKey: view.entitlementKey,
  value: valueBody(view.value),
  isDefault: view.isDefault,
  version: view.version,
  updatedAt: iso(view.updatedAt),
  updatedByAccountId: view.updatedBy,
});

export const overrideBody = (view: OverrideView): OverrideBody => ({
  id: view.id,
  sellerId: view.sellerId,
  storeName: view.storeName,
  entitlementKey: view.entitlementKey,
  value: valueBody(view.value),
  reason: view.reason,
  grantedAt: view.grantedAt.toString(),
  grantedByAccountId: view.grantedBy,
  endsAt: view.endsAt.toString(),
  endedAt: iso(view.endedAt),
  version: view.version,
});

export const entitlementsBody = (view: SellerEntitlements): SellerEntitlementsBody => ({
  plan: view.plan,
  photoStudio:
    view.photoStudio === null
      ? null
      : {
          value: { ...view.photoStudio.value },
          source: view.photoStudio.source.kind,
          endsAt:
            view.photoStudio.source.kind === 'override'
              ? view.photoStudio.source.endsAt.toString()
              : null,
        },
  assistantSeller:
    view.assistantSeller === null
      ? null
      : {
          value: valueBody(view.assistantSeller.value) as AssistantSellerValueBody,
          source: view.assistantSeller.source.kind,
          endsAt:
            view.assistantSeller.source.kind === 'override'
              ? view.assistantSeller.source.endsAt.toString()
              : null,
        },
});

export const sellerMembershipBody = (view: SellerMembershipView): SellerMembershipBody => ({
  sellerId: view.sellerId,
  storeName: view.storeName,
  plan: view.plan,
  planVersion: view.planVersion,
  planReason: view.planReason,
  planChangedAt: iso(view.planChangedAt),
  planChangedByAccountId: view.planChangedBy,
  entitlements: entitlementsBody(view.entitlements),
  openOverrides: view.openOverrides.map(overrideBody),
});

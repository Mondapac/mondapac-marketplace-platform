import { canonicalJson, Temporal } from '@mondapac/shared-kernel';
import {
  ENTITLEMENT_KEYS,
  isEntitlementKey,
  type EntitlementKey,
  type EntitlementValue,
} from './entitlements';
import { PHOTO_STUDIO_PLAN_DEFAULTS, type SellerPlanCode } from './plans';
import type { BenefitUse } from './version-content';

// The bridge between the tables of M1 and the plan versions, until the contract step drops
// `plan_entitlements` (ADR-0063 decision 6): what a seller plan's first version gives, and what a
// row written after the live version adds to it.

/** A `plan_entitlements` row, as far as the bridge reads it. */
export interface EntitlementRow {
  readonly planCode: string;
  readonly entitlementKey: string;
  readonly value: unknown;
  readonly updatedAt: Temporal.Instant;
}

/**
 * What `plan` gives today: its rows as they are stored, so a value that no longer parses stays "no
 * entitlement"; with no row, the code default (photo studio) or nothing (assistant: off).
 */
export function benefitsOfRows(
  plan: SellerPlanCode,
  rows: readonly EntitlementRow[],
): readonly BenefitUse[] {
  return ENTITLEMENT_KEYS.flatMap((key): BenefitUse[] => {
    const row = rows.find((r) => r.planCode === plan && r.entitlementKey === key);
    if (row !== undefined) return [{ key, value: row.value }];
    return key === 'catalog.photo-studio' ? [{ key, value: PHOTO_STUDIO_PLAN_DEFAULTS[plan] }] : [];
  });
}

/** `benefits` with the value of `key` replaced, or added at the end. */
export function withBenefit(
  benefits: readonly BenefitUse[],
  key: string,
  value: unknown,
): readonly BenefitUse[] {
  return benefits.some((benefit) => benefit.key === key)
    ? benefits.map((benefit) => (benefit.key === key ? { key, value } : benefit))
    : [...benefits, { key, value }];
}

/**
 * The live benefits with every row of the plan that is newer than the live version. Only a release
 * that does not know the plan versions writes such a row (a rolling deploy, a rollback); this
 * release writes both at once, with one time.
 */
export function withNewerRows(
  benefits: readonly BenefitUse[],
  rows: readonly EntitlementRow[],
  planCode: string,
  publishedAt: Temporal.Instant,
): readonly BenefitUse[] {
  return rows
    .filter(
      (row) =>
        row.planCode === planCode &&
        isEntitlementKey(row.entitlementKey) &&
        Temporal.Instant.compare(row.updatedAt, publishedAt) > 0,
    )
    .reduce((merged, row) => withBenefit(merged, row.entitlementKey, row.value), benefits);
}

/** Whether two benefit lists say the same, whatever the order of object keys. */
export function sameBenefits(a: readonly BenefitUse[], b: readonly BenefitUse[]): boolean {
  const left = canonicalJson(a);
  const right = canonicalJson(b);
  return left.ok && right.ok && left.value === right.value;
}

/** "Not given" for a key a plan no longer has: `plan_entitlements` has no way to say it but off. */
const OFF: Readonly<Record<EntitlementKey, EntitlementValue>> = {
  'assistant.seller': {
    enabled: false,
    messagesPerMonth: 0,
    filesPerMonth: 0,
    rowsPerFile: 0,
    features: [],
    dailySpendCapMicroUsd: 0,
  },
  'catalog.photo-studio': {
    cutoutMode: 'off',
    cutoutsPerMonth: 0,
    whenLimitReached: 'no-cutout',
  },
};

/** What `plan_entitlements` must say for each key once `benefits` are live. */
export const rowsOfBenefits = (
  benefits: readonly BenefitUse[],
): readonly { readonly key: EntitlementKey; readonly value: unknown }[] =>
  ENTITLEMENT_KEYS.map((key) => ({
    key,
    value: benefits.find((benefit) => benefit.key === key)?.value ?? OFF[key],
  }));

import { err, ok, parseMinorUnits, Temporal, hasHiddenCharacter } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { CampaignSpend } from './budget';

// A marketing campaign (marketing plan section 6, PR 4.1): one name, one time, one budget and one
// goal over the offers (promotions) that belong to it. A campaign never prices anything: linking a
// promotion does not start, stop or change it. Pure: the Market's numbers and the time come in.

export const CAMPAIGN_GOALS = [
  'NEW_BUYERS',
  'REPEAT_ORDERS',
  'BIGGER_BASKET',
  'NEW_SELLERS',
  'CATEGORY_SALES',
] as const;
export type CampaignGoal = (typeof CAMPAIGN_GOALS)[number];

/** Who pays, or where it runs: the platform, the platform with sellers, or some delivery zones. */
export const CAMPAIGN_KINDS = ['PLATFORM', 'CO_FUNDED', 'LOCAL'] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];

/** What a person decided. Scheduled, running and ended follow from the dates and are not stored. */
export const CAMPAIGN_STATUSES = ['DRAFT', 'PLANNED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_STATES = ['DRAFT', 'SCHEDULED', 'RUNNING', 'ENDED'] as const;
export type CampaignState = (typeof CAMPAIGN_STATES)[number];

export const MAX_CAMPAIGN_NAME_LENGTH = 120;
export const MAX_CAMPAIGN_ZONES = 50;
export const MAX_CAMPAIGN_PROMOTIONS = 50;
/** The longest a campaign may run. */
export const MAX_CAMPAIGN_DAYS = 366;
const ZONE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

/** The occasion a campaign was made for, in one Gregorian year. */
export interface CampaignOccasion {
  readonly key: string;
  readonly year: number;
}

export interface CampaignTerms {
  readonly name: string;
  readonly goal: CampaignGoal;
  readonly kind: CampaignKind;
  readonly occasion: CampaignOccasion | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  /** The cap over all offers of the campaign, minor units; null is "no total limit". */
  readonly budgetMinor: bigint | null;
  /** The delivery zones of a LOCAL campaign; empty for the other kinds. */
  readonly zones: readonly string[];
}

export interface CampaignRecord extends CampaignTerms {
  readonly id: Id<'Campaign'>;
  readonly status: CampaignStatus;
  readonly currency: string;
  /** Written by the budget check alone. */
  readonly spend: CampaignSpend;
  /** Optimistic lock: every change adds one. */
  readonly version: number;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isIn = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

const reached = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now) <= 0;

/** A draft is a draft whatever its dates; a planned campaign follows them. */
export function campaignStateOf(
  campaign: Pick<CampaignRecord, 'status' | 'startsAt' | 'endsAt'>,
  now: Temporal.Instant,
): CampaignState {
  if (campaign.status === 'DRAFT') return 'DRAFT';
  if (reached(campaign.endsAt, now)) return 'ENDED';
  return reached(campaign.startsAt, now) ? 'RUNNING' : 'SCHEDULED';
}

/** An ISO instant, kept to the millisecond as every clock and column here. */
export function instantOf(raw: unknown): Temporal.Instant | null {
  if (typeof raw !== 'string') return null;
  try {
    return Temporal.Instant.fromEpochMilliseconds(Temporal.Instant.from(raw).epochMilliseconds);
  } catch {
    return null;
  }
}

function occasionOf(
  raw: unknown,
  occasionKeys: readonly string[],
  issues: FieldIssue[],
): CampaignOccasion | null {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) {
    issues.push({ path: 'occasion', code: 'type' });
    return null;
  }
  const { key, year } = raw;
  if (!isIn(occasionKeys, key)) issues.push({ path: 'occasion.key', code: 'value' });
  if (!isOccasionYear(year)) issues.push({ path: 'occasion.year', code: 'value' });
  return isIn(occasionKeys, key) && isOccasionYear(year) ? { key, year } : null;
}

export const isOccasionYear = (year: unknown): year is number =>
  typeof year === 'number' && Number.isInteger(year) && year >= 2020 && year <= 2100;

function zonesOf(raw: unknown, kind: CampaignKind | null, issues: FieldIssue[]): string[] {
  const list = raw ?? [];
  if (!Array.isArray(list)) {
    issues.push({ path: 'zones', code: 'type' });
    return [];
  }
  if (list.length > MAX_CAMPAIGN_ZONES) {
    issues.push({ path: 'zones', code: 'too-many' });
    return [];
  }
  const zones = new Set<string>();
  for (const [index, zone] of list.entries()) {
    if (typeof zone === 'string' && ZONE_PATTERN.test(zone)) zones.add(zone);
    else issues.push({ path: `zones.${index}`, code: 'value' });
  }
  if (kind === 'LOCAL' && list.length === 0) issues.push({ path: 'zones', code: 'required' });
  if (kind !== null && kind !== 'LOCAL' && list.length > 0) {
    issues.push({ path: 'zones', code: 'not-allowed' });
  }
  return [...zones].sort();
}

/** The terms of a campaign from an untrusted body, or every field that is wrong. */
export function parseCampaignTerms(
  raw: unknown,
  occasionKeys: readonly string[],
): Result<CampaignTerms, readonly FieldIssue[]> {
  if (!isRecord(raw)) return err([{ path: '', code: 'type' }]);
  const issues: FieldIssue[] = [];
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (name === '') issues.push({ path: 'name', code: 'required' });
  else if (hasHiddenCharacter(name)) issues.push({ path: 'name', code: 'format' });
  else if (Array.from(name).length > MAX_CAMPAIGN_NAME_LENGTH) {
    issues.push({ path: 'name', code: 'length' });
  }
  const goal = isIn(CAMPAIGN_GOALS, raw.goal) ? raw.goal : null;
  if (goal === null) issues.push({ path: 'goal', code: 'value' });
  const kind = isIn(CAMPAIGN_KINDS, raw.kind) ? raw.kind : null;
  if (kind === null) issues.push({ path: 'kind', code: 'value' });
  const occasion = occasionOf(raw.occasion, occasionKeys, issues);
  const startsAt = instantOf(raw.startsAt);
  if (startsAt === null) issues.push({ path: 'startsAt', code: 'value' });
  const endsAt = instantOf(raw.endsAt);
  if (endsAt === null) issues.push({ path: 'endsAt', code: 'value' });
  if (startsAt !== null && endsAt !== null) {
    if (reached(endsAt, startsAt)) issues.push({ path: 'endsAt', code: 'before-start' });
    else if (startsAt.until(endsAt).total('hours') > MAX_CAMPAIGN_DAYS * 24) {
      issues.push({ path: 'endsAt', code: 'too-long' });
    }
  }
  // The budget must be said: an amount above zero, or null for "no total limit".
  let budgetMinor: bigint | null = null;
  if (raw.budgetMinor === undefined) issues.push({ path: 'budgetMinor', code: 'required' });
  else if (raw.budgetMinor !== null) {
    const parsed = parseMinorUnits(raw.budgetMinor);
    if (parsed.ok && parsed.value > 0n) budgetMinor = parsed.value;
    else issues.push({ path: 'budgetMinor', code: 'value' });
  }
  const zones = zonesOf(raw.zones, kind, issues);
  if (issues.length > 0 || !goal || !kind || !startsAt || !endsAt) return err(issues);
  return ok({ name, goal, kind, occasion, startsAt, endsAt, budgetMinor, zones });
}

/** What an edit may not change once the campaign is planned (its kind) or started (its start). */
export function lockedFieldIssues(
  before: CampaignRecord,
  after: CampaignTerms,
  now: Temporal.Instant,
): readonly FieldIssue[] {
  if (before.status === 'DRAFT') return [];
  const issues: FieldIssue[] = [];
  if (after.kind !== before.kind) issues.push({ path: 'kind', code: 'locked' });
  const startMoved = !after.startsAt.equals(before.startsAt);
  if (startMoved && reached(before.startsAt, now)) {
    issues.push({ path: 'startsAt', code: 'locked' });
  }
  if (reached(after.endsAt, now)) issues.push({ path: 'endsAt', code: 'in-past' });
  return issues;
}

/**
 * Whether planning a campaign with this budget needs the admin's fresh two-step code: a budget
 * above the Market's threshold, or no limit at all.
 */
export const budgetNeedsProof = (budgetMinor: bigint | null, thresholdMinor: bigint): boolean =>
  budgetMinor === null || budgetMinor > thresholdMinor;

/** Whether an edit of a planned campaign puts more money at stake than was approved. */
export function budgetGrows(before: bigint | null, after: bigint | null): boolean {
  if (before === null) return false;
  return after === null || after > before;
}

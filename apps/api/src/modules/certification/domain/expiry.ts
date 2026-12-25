import { Temporal } from '@mondapac/shared-kernel';
import type { TimeZoneId } from './claim-types';
import { expiryBoundary, isUsableZone, type SellerCertificationStatus } from './validity';
import { MAX_WARNING_THRESHOLD_DAYS } from './warning-days';

// The decision of the expiry and warning job for one seller certificate (certification design
// 3.1, 8.6; AC 8, AC 9; CERT-14, CERT-15). Pure: time and the seller's zones come in as
// arguments (ADR-0005 decision 5). The job only writes a record of what the boundary already
// decided: `evaluateClaims` answers "no" at the boundary whether or not the job ran (2.4 rule 4).

/** What the job knows of an approved certificate (its approved submission and decision). */
export interface ExpiryFacts {
  readonly status: SellerCertificationStatus;
  /** From the approved submission's own type revision (2.4 rule 5). */
  readonly requiresExpiry: boolean;
  /** The expiry date as written, a local date. */
  readonly expiryDate: Temporal.PlainDate | null;
  /** The zone the boundary was computed in at approval. */
  readonly zoneAtApproval: string | null;
  /** The boundary stored with the approval (the decision row). */
  readonly storedBoundary: Temporal.Instant | null;
  /** The thresholds already marked for the approved submission (one marker each). */
  readonly warnedThresholds: readonly number[];
}

/** The seller's current approved zones, as `approvedSellerZones` answers them; null when unread. */
export interface CurrentZones {
  readonly zone: string | null;
  readonly addressZone: string | null;
}

/** The boundary and the zone that gave it (null zone: only the stored instant was usable). */
export interface JobBoundary {
  readonly at: Temporal.Instant;
  readonly zone: TimeZoneId | null;
}

export type ExpiryAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'expire'; readonly boundary: Temporal.Instant }
  | {
      readonly kind: 'warn';
      readonly thresholdDays: number;
      readonly boundary: Temporal.Instant;
    };

/** The Market's warning settings (design 5.1: `warningThresholdsDays`, `renewalSubmitByDays`). */
export interface ExpiryPolicy {
  readonly warningThresholdsDays: readonly number[];
  readonly renewalSubmitByDays: number;
}

/**
 * The selection window's margin (data design A9): the largest gap between the zone at approval
 * and any current zone (UTC-12 to UTC+14), so a record whose exact boundary in a current zone is
 * earlier than the stored one is still selected; the exact boundary is computed per record.
 */
export const ZONE_MARGIN_HOURS = 26;

/**
 * The Market's policy with the reminder days of a certificate's own type revision, when it has
 * any (build brief 1.1b): they replace the Market's thresholds, never add to them.
 */
export const policyWithReminders = (
  market: ExpiryPolicy,
  reminderDays: readonly number[],
): ExpiryPolicy =>
  reminderDays.length === 0 ? market : { ...market, warningThresholdsDays: reminderDays };

/** A policy that cannot be used: the start-up stops. */
export class ExpiryPolicyError extends Error {
  override readonly name = 'ExpiryPolicyError';
}

export function assertExpiryPolicy(policy: ExpiryPolicy, where: string): void {
  const seen = new Set<number>();
  for (const days of policy.warningThresholdsDays) {
    if (!Number.isInteger(days) || days < 1 || days > MAX_WARNING_THRESHOLD_DAYS) {
      throw new ExpiryPolicyError(`${where}: warning threshold ${days} is not 1 to 366 days`);
    }
    if (seen.has(days)) throw new ExpiryPolicyError(`${where}: warning threshold ${days} twice`);
    seen.add(days);
  }
  const submitBy = policy.renewalSubmitByDays;
  if (!Number.isInteger(submitBy) || submitBy < 0 || submitBy > MAX_WARNING_THRESHOLD_DAYS) {
    throw new ExpiryPolicyError(`${where}: renewalSubmitByDays is not 0 to 366`);
  }
}

/**
 * The latest stored boundary the job selects at `now`: 26 hours plus the largest threshold, so
 * every record whose expiry or warning may be due is a candidate (data design A9).
 */
export function candidateHorizon(
  now: Temporal.Instant,
  thresholds: readonly number[],
): Temporal.Instant {
  const largest = thresholds.length === 0 ? 0 : Math.max(...thresholds);
  return now.add({ hours: ZONE_MARGIN_HOURS + 24 * largest });
}

/** The date by which a renewal should be submitted (brief s4 c 2; design 5.1). */
export function renewalSubmitBy(
  expiryDate: Temporal.PlainDate,
  renewalSubmitByDays: number,
): Temporal.PlainDate {
  return expiryDate.subtract({ days: renewalSubmitByDays });
}

/**
 * The boundary the job acts on (design 2.4 rule 2, 8.6): the earliest of the boundary at approval
 * (recomputed in the approval zone, as the claim does; the stored instant only without a usable
 * approval zone) and the boundary in each current approved zone that is usable, so the status never
 * lags the claim and never runs ahead of it. Without usable current zones only the stored
 * boundary counts: the claim already answers "no" for such a seller (`seller-zone-missing`), and
 * a terminal-looking status written before the real boundary would be wrong for the record.
 * Null when there is no expiry to act on.
 */
export function jobBoundary(facts: ExpiryFacts, zones: CurrentZones | null): JobBoundary | null {
  if (!facts.requiresExpiry || facts.expiryDate === null) return null;
  const candidates: JobBoundary[] = [];
  // On a tie the current zones are named first, as the claim does (validity.ts).
  for (const zone of [zones?.zone, zones?.addressZone]) {
    if (isUsableZone(zone)) {
      candidates.push({ at: expiryBoundary(facts.expiryDate, zone), zone });
    }
  }
  // The approval zone's boundary is computed as `validity.ts` computes it (Hassan I1), so the job
  // and the claim agree even if tzdata changed since approval; the stored instant is used only
  // when the approval zone is not usable.
  if (isUsableZone(facts.zoneAtApproval)) {
    candidates.push({
      at: expiryBoundary(facts.expiryDate, facts.zoneAtApproval),
      zone: facts.zoneAtApproval,
    });
  } else if (facts.storedBoundary !== null) {
    candidates.push({ at: facts.storedBoundary, zone: null });
  }
  let earliest: JobBoundary | null = null;
  for (const candidate of candidates) {
    if (earliest === null || Temporal.Instant.compare(candidate.at, earliest.at) < 0) {
      earliest = candidate;
    }
  }
  return earliest;
}

/**
 * The start of the seller's local day `thresholdDays` before the boundary's day (CERT-14): for
 * an expiry date D the boundary is the start of D + 1, so the 1-day warning starts at 00:00 of D.
 * Computed in the zone that gave the boundary, DST-safe as a start of day. Without a zone the
 * stored instant is all there is, and whole 24-hour days are counted back from it.
 */
export function warningStart(boundary: JobBoundary, thresholdDays: number): Temporal.Instant {
  if (boundary.zone === null) return boundary.at.subtract({ hours: 24 * thresholdDays });
  return boundary.at
    .toZonedDateTimeISO(boundary.zone)
    .toPlainDate()
    .subtract({ days: thresholdDays })
    .toZonedDateTime(boundary.zone)
    .toInstant();
}

/**
 * Whole local days from `now` to the last valid day (the day before the boundary's day), in the
 * zone that gave the boundary: 0 on the last day, negative once expired. Without a zone the stored
 * instant is all there is, and whole 24-hour days are counted, as {@link warningStart} does. A
 * display for the seller (seller pages design 5.1); the claim is `evaluateClaims`'.
 */
export function daysLeftAt(boundary: JobBoundary, now: Temporal.Instant): number {
  if (boundary.zone === null) {
    const hours = boundary.at.since(now, { largestUnit: 'hours' }).total({ unit: 'hours' });
    return Math.ceil(hours / 24) - 1;
  }
  const today = now.toZonedDateTimeISO(boundary.zone).toPlainDate();
  const boundaryDay = boundary.at.toZonedDateTimeISO(boundary.zone).toPlainDate();
  return today.until(boundaryDay, { largestUnit: 'days' }).days - 1;
}

/** The boundary as stored at approval, in the approval zone when that zone is usable. */
export function approvalBoundary(
  storedBoundary: Temporal.Instant,
  zoneAtApproval: string | null,
): JobBoundary {
  return { at: storedBoundary, zone: isUsableZone(zoneAtApproval) ? zoneAtApproval : null };
}

/**
 * What the job does with one record at `at` (design 8.6): only an `approved` record with an
 * expiry moves. Past the boundary it expires. Before it, the most urgent threshold whose local
 * day has started is warned once (one marker per submission and threshold, AC 9); when several
 * fall due together (approved close to expiry) only the most urgent is sent and the others never
 * are.
 */
export function expiryActionAt(
  facts: ExpiryFacts,
  zones: CurrentZones | null,
  thresholds: readonly number[],
  at: Temporal.Instant,
): ExpiryAction {
  if (facts.status !== 'approved') return { kind: 'none' };
  const boundary = jobBoundary(facts, zones);
  if (boundary === null) return { kind: 'none' };
  return actionForBoundary(boundary, thresholds, facts.warnedThresholds, at);
}

/**
 * The job's step for a live record whose boundary is known (shared by the seller and the
 * manufacturer paths, design 8.6): past the boundary it expires; before it, the most urgent
 * threshold whose local day has started is warned once, unless its marker exists.
 */
export function actionForBoundary(
  boundary: JobBoundary,
  thresholds: readonly number[],
  warnedThresholds: readonly number[],
  at: Temporal.Instant,
): ExpiryAction {
  if (Temporal.Instant.compare(at, boundary.at) >= 0) {
    return { kind: 'expire', boundary: boundary.at };
  }
  let due: number | null = null;
  for (const days of thresholds) {
    if (Temporal.Instant.compare(at, warningStart(boundary, days)) >= 0) {
      if (due === null || days < due) due = days;
    }
  }
  if (due === null || warnedThresholds.includes(due)) return { kind: 'none' };
  return { kind: 'warn', thresholdDays: due, boundary: boundary.at };
}

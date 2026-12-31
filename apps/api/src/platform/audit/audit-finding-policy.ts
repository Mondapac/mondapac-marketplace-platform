import { Temporal } from '@mondapac/shared-kernel';
import type { AuditFindingEventCode } from '../security-events/security-event-catalogue';
import type { AuditAlertCode } from './audit-alerts';

/**
 * How bad a finding is (docs/design/domain/platform-audit.md 8.1): `s1` somebody may have changed
 * the audit log; `s2` sealing or checking needs a person; `s3` a record to look at.
 */
export type AuditFindingSeverity = 's1' | 's2' | 's3';

export interface AuditFindingRule {
  readonly severity: AuditFindingSeverity;
  /** The code in the payload of the security event `platform.audit.finding`. */
  readonly event: AuditFindingEventCode;
  /**
   * `place`: one finding per place in the chain. `condition`: something that is so for the whole
   * Market at a time, so one finding with no place, however many rows it touches.
   */
  readonly kind: 'place' | 'condition';
}

const place = (severity: AuditFindingSeverity, event: AuditFindingEventCode): AuditFindingRule => ({
  severity,
  event,
  kind: 'place',
});
const condition = (
  severity: AuditFindingSeverity,
  event: AuditFindingEventCode,
): AuditFindingRule => ({ severity, event, kind: 'condition' });

/** Every code of the audit's alerts; a new code does not compile without a line here. */
export const AUDIT_FINDING_RULES: Readonly<Record<AuditAlertCode, AuditFindingRule>> =
  Object.freeze({
    'audit.chain.broken': place('s1', 'chain-broken'),
    'audit.chain.gap': place('s1', 'chain-gap'),
    'audit.row.mismatch': place('s1', 'row-mismatch'),
    'audit.row.missing': place('s1', 'row-missing'),
    'audit.row.unsealed': place('s1', 'row-unsealed'),
    'audit.row.future': place('s1', 'row-future'),
    'audit.row.out-of-range': place('s1', 'row-out-of-range'),
    'audit.seal.unknown-epoch': place('s1', 'seal-unknown-epoch'),
    'audit.seal.time-mismatch': place('s1', 'seal-time-mismatch'),
    'audit.seal.out-of-order': place('s1', 'seal-out-of-order'),
    'audit.seal.hash-version': place('s1', 'seal-hash-version'),
    'audit.seal.out-of-range': place('s1', 'seal-out-of-range'),
    'audit.seal.watermark-future': place('s1', 'seal-watermark-future'),
    'audit.checkpoint.mismatch': place('s1', 'checkpoint-mismatch'),
    'audit.checkpoint.out-of-range': place('s1', 'checkpoint-out-of-range'),
    'audit.checkpoint.conflict': condition('s1', 'checkpoint-conflict'),
    'audit.anchor.mismatch': place('s1', 'anchor-mismatch'),
    'audit.epoch.mismatch': place('s1', 'epoch-mismatch'),
    'audit.seal.lagging': condition('s2', 'seal-lagging'),
    'audit.seal.stalled': condition('s2', 'seal-stalled'),
    'audit.seal.failed': condition('s2', 'seal-failed'),
    'audit.seal.duplicate-row': condition('s2', 'seal-duplicate-row'),
    'audit.anchor.failed': condition('s2', 'anchor-failed'),
    'audit.anchor.unreadable': condition('s2', 'anchor-unreadable'),
    'audit.verify.incomplete': condition('s2', 'verify-incomplete'),
    'audit.seal.late-row': place('s3', 'seal-late-row'),
    'audit.row.noncanonical': place('s3', 'row-noncanonical'),
  });

const CODES = Object.keys(AUDIT_FINDING_RULES) as AuditAlertCode[];

/** The codes with a place: a completed full check that no longer sees one clears it. */
export const PLACE_CODES: readonly AuditAlertCode[] = Object.freeze(
  CODES.filter((code) => AUDIT_FINDING_RULES[code].kind === 'place'),
);

/** The codes of severity s1: alerted again every day while one is open. */
export const TAMPERING_CODES: readonly AuditAlertCode[] = Object.freeze(
  CODES.filter((code) => AUDIT_FINDING_RULES[code].severity === 's1'),
);

/** What a sealer run that ended well shows to be over. */
export const SEALER_CONDITIONS: readonly AuditAlertCode[] = Object.freeze([
  'audit.seal.lagging',
  'audit.seal.stalled',
  'audit.seal.failed',
  'audit.seal.duplicate-row',
  'audit.checkpoint.conflict',
]);

/**
 * Codes a full check looks for in the whole table, whatever the position; every other code is
 * looked for up to the head only, so a finding above it stays open.
 */
export const ANY_POSITION_CODES: readonly AuditAlertCode[] = Object.freeze([
  'audit.seal.unknown-epoch',
  'audit.seal.out-of-range',
  'audit.checkpoint.out-of-range',
]);

/**
 * A finding is cleared only when it was not seen for this long: another worker process that still
 * sees it says so every {@link FINDING_REPEAT_EVERY}, and a problem that comes and goes stays one
 * finding with one alert.
 */
export const CLEAR_AFTER = Temporal.Duration.from({ minutes: 10 });

/** The sealer runs every 10 s and writes about the same finding at most this often. */
export const FINDING_REPEAT_EVERY = Temporal.Duration.from({ minutes: 5 });

/** An open s1 finding is alerted again after this long. */
export const REMIND_EVERY = Temporal.Duration.from({ hours: 24 });

/** The most findings of the sealer kept in memory while the database does not take them. */
export const MAX_WAITING_FINDINGS = 1000;

/** A check still `running` after this long died with its process (a run ends within 10 min). */
export const RUN_ABANDONED_AFTER = Temporal.Duration.from({ minutes: 15 });

/** A requested check at most this often, by the API when it is asked and by the worker again. */
export const REQUESTED_CHECK_EVERY = Temporal.Duration.from({ hours: 1 });

const RULES = Object.entries(AUDIT_FINDING_RULES) as [
  AuditAlertCode,
  (typeof AUDIT_FINDING_RULES)[AuditAlertCode],
][];

/** The kinds of finding as the API names them: the codes of the security event. */
export const AUDIT_FINDING_TYPES: readonly string[] = RULES.map(([, { event }]) => event);

/** What the API calls a stored code; `unknown` for one that this build does not know. */
export const findingTypeOf = (code: string): string =>
  RULES.find(([known]) => known === code)?.[1].event ?? 'unknown';

/** The stored codes of a kind of finding and a severity; null when neither is asked for. */
export function findingCodes(
  type: string | null,
  severity: AuditFindingSeverity | null,
): readonly AuditAlertCode[] | null {
  if (type === null && severity === null) return null;
  return RULES.filter(
    ([, rule]) =>
      (type === null || rule.event === type) && (severity === null || rule.severity === severity),
  ).map(([code]) => code);
}

import type { ApiFailure } from '../../api/client.ts';

/** A message key under `certificates.types.error` for a refused call. */
const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'type.not-found': 'gone',
  'type.already-inactive': 'already-inactive',
  'type.already-active': 'already-active',
  'proposal.not-found': 'proposal-gone',
  'review.proposal-pending': 'proposal-pending',
  'review.proposal-closed': 'proposal-closed',
  'review.second-admin-required': 'second-admin',
  'review.proposer-cannot-reject': 'second-admin',
  'review.not-proposer': 'not-proposer',
  'type.revision-unchanged': 'unchanged',
  'type.revision-invalid': 'revision-invalid',
  'claim-policy.revision-unchanged': 'unchanged',
  'claim-policy.revision-invalid': 'policy-invalid',
  'approval.same-admin': 'second-admin',
  'type.code-taken': 'code-taken',
  'type.code-reserved': 'code-reserved',
  'type.not-proposed': 'not-proposed',
  'type.proposal-closed': 'proposal-closed',
  'conflict.stale': 'stale',
  'conflict.retry': 'retry',
  'access.denied': 'denied',
  'access.acting-as-refused': 'acting-as',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'request.too-large': 'too-large',
  'access.unavailable': 'unavailable',
  'second-factor.required': 'code-again',
};

export interface TypeProblem {
  /** Full message key. */
  readonly key: string;
  /** The type changed or vanished meanwhile: the page is read again. */
  readonly reload: boolean;
  /** The refused call named a code that belongs under the Code field of the New type form. */
  readonly codeField: boolean;
  /**
   * For a refused revision: the keys under `certificates.types.revise.issue`, or for a refused
   * policy save under `certificates.types.policy.issue`, once each.
   */
  readonly issues: readonly string[];
  /** The issues of a type's conditions, with what each is about. */
  readonly placed?: readonly PlacedIssue[];
}

/** An issue about one requirement or check (its position in what was sent, from 0) or language. */
export interface PlacedIssue {
  /** A key under `certificates.types.revise.issue`. */
  readonly key: string;
  readonly requirement?: number;
  readonly check?: number;
  readonly locale?: string;
}

const ISSUES: Readonly<Record<string, string>> = {
  'type.text-invalid': 'text-invalid',
  'type.claim-term-unmatchable': 'term-unmatchable',
  'type.claim-terms-missing': 'terms-missing',
  'type.badge-icon-invalid': 'icon',
  'type.locale-missing': 'locale',
  'type.locale-not-supported': 'locale',
  'type.auto-approve-needs-self-declaration': 'auto',
  'type.verification-mode-immutable': 'mode',
  'type.default-basis-invalid': 'basis',
  'type.code-invalid': 'code',
  'type.document-required': 'document',
  'type.issuer-registry-not-allowed': 'issuer',
  'type.text-forbidden-word': 'forbidden-word',
  'type.claim-term-too-common': 'term-common',
  'type.verification-mode-invalid': 'mode-invalid',
};

/** The issue codes of a type's conditions, which may name a requirement, a check or a language. */
const PLACED_ISSUES: Readonly<Record<string, string>> = {
  'type.guide-invalid': 'guide',
  'type.requirements-too-many': 'requirements-too-many',
  'type.requirement-key-invalid': 'requirement-key',
  'type.requirement-key-duplicate': 'requirement-key',
  'type.requirement-kind-invalid': 'requirement-kind',
  'type.requirement-choices-invalid': 'requirement-choices',
  'type.requirement-locale-missing': 'requirement-locale-missing',
  'type.requirement-locale-not-supported': 'requirement-locale-extra',
  'type.requirement-text-invalid': 'requirement-text',
  'type.requirement-forbidden-word': 'forbidden-word',
  'type.eligible-activities-invalid': 'activities',
  'type.eligible-activity-unknown': 'activity-unknown',
  'type.max-validity-invalid': 'max-validity',
  'type.min-days-left-invalid': 'min-days',
  'type.min-days-left-exceeds-validity': 'min-days-exceeds',
  'type.reminder-days-invalid': 'reminders',
  'type.limits-need-expiry': 'limits-need-expiry',
  'type.review-checks-too-many': 'checks-too-many',
  'type.review-check-key-invalid': 'check-text',
  'type.review-check-key-duplicate': 'check-text',
  'type.review-check-text-invalid': 'check-text',
};

/** The issue codes of a refused policy save: keys under `certificates.types.policy.issue`. */
const POLICY_ISSUES: Readonly<Record<string, string>> = {
  'duplicate-selector': 'duplicate',
  'manufacturer-basis-on-handling': 'manufacturer-handling',
  'category-unknown': 'category-unknown',
  length: 'too-many',
  format: 'row-invalid',
  type: 'row-invalid',
  'unknown-field': 'row-invalid',
};

const RELOAD = new Set([
  'stale',
  'gone',
  'already-inactive',
  'already-active',
  'proposal-gone',
  'proposal-pending',
  'proposal-closed',
  'not-proposed',
]);

export function typeProblemOf(failure: ApiFailure): TypeProblem {
  const named = Object.hasOwn(BY_CODE, failure.code) ? BY_CODE[failure.code] : undefined;
  const key = named ?? (failure.status === 0 || failure.status >= 500 ? 'unavailable' : 'unknown');
  const issues = new Set<string>();
  const map = failure.code === 'claim-policy.revision-invalid' ? POLICY_ISSUES : ISSUES;
  const placed: PlacedIssue[] = [];
  for (const issue of failure.details?.issues ?? []) {
    if (map === ISSUES && Object.hasOwn(PLACED_ISSUES, issue.code)) {
      const { requirement, check, locale } = issue;
      placed.push({
        key: PLACED_ISSUES[issue.code]!,
        ...(requirement === undefined ? {} : { requirement }),
        ...(check === undefined ? {} : { check }),
        ...(locale === undefined ? {} : { locale }),
      });
      continue;
    }
    const named = Object.hasOwn(map, issue.code) ? map[issue.code] : undefined;
    if (named !== undefined) issues.add(named);
  }
  return {
    key: `certificates.types.error.${key}`,
    reload: RELOAD.has(key),
    codeField: key === 'code-taken' || key === 'code-reserved',
    issues: [...issues],
    ...(placed.length === 0 ? {} : { placed }),
  };
}

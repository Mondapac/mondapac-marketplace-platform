import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'languages.conflict': 'conflict',
  'languages.state-invalid': 'state',
  'languages.not-found': 'not-found',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
  'languages.preview-unavailable': 'preview-unavailable',
  'languages.gate-not-ready': 'gate-not-ready',
  'languages.native-reviewer-cannot-publish': 'native-reviewer',
  'languages.native-review-missing': 'native-review-missing',
  'languages.fixed-lists-unavailable': 'unavailable',
  'languages.fixed-texts-changed': 'fixed-texts-changed',
  'languages.native-review-done': 'native-review-done',
  'languages.publisher-cannot-sign': 'publisher-cannot-sign',
  'languages.legal-english-missing': 'legal-english-missing',
  'languages.legal-english-changed': 'legal-english-changed',
  'languages.legal-pages-unavailable': 'unavailable',
  'languages.own-scope': 'own-scope',
  'languages.scope-not-found': 'scope-not-found',
  'languages.sign-off-not-found': 'not-found',
  'file.unsupported-type': 'file-type',
  'file.too-large': 'file-too-large',
  'file.infected': 'file-infected',
  'file.scan-unavailable': 'unavailable',
  'file.storage-unavailable': 'unavailable',
  'second-factor.enrolment-required': 'step-up-enrol',
};

/** The message key (under `languages.error`) for a failed read or write. */
export function languageProblemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 403) return 'denied';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}

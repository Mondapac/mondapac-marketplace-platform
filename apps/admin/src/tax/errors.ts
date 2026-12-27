import type { ApiFailure } from '../api/client.ts';

const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'conflict.stale': 'changed',
  'tax.rate-version-not-found': 'not-found',
  'tax.rate-version-state': 'changed',
  'tax.rate-version-started': 'started',
  'tax.rate-version-start-passed': 'start-passed',
  'tax.rate-version-start-taken': 'start-taken',
  'tax.rate-version-too-many-drafts': 'too-many-drafts',
  'tax.adviser-answer-not-found': 'answer-not-found',
  'tax.adviser-answer-state': 'answer-changed',
  'tax.adviser-answer-prepared': 'answer-prepared',
  'tax.adviser-letter-not-found': 'letter-not-found',
  'tax.own-registration-not-found': 'own-changed',
  'tax.own-registration-state': 'own-changed',
  'tax.own-registration-prepared': 'own-prepared',
  'tax.second-admin-required': 'second-admin-required',
  'tax.second-admin-waiting': 'second-admin-waiting',
  'tax.second-admin-missing': 'second-admin-missing',
  'tax.second-admin-no-step': 'second-admin-no-step',
  'settings.law-rule-not-found': 'rule-change-not-found',
  'settings.law-rule-started': 'rule-started',
  'settings.law-rule-followed': 'rule-followed',
  'settings.law-rule-cancel-notice': 'rule-cancel-notice',
  'settings.law-rule-proposal-open': 'rule-proposal-open',
  'settings.conflict': 'setting-changed',
  'settings.proposal-not-found': 'proposal-not-found',
  'tax.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

/** What is wrong with a period of Mondapac's own registration beside the recorded ones. */
const BY_FIELD: Readonly<Record<string, string>> = {
  'not-after-previous': 'own-not-after-previous',
  'not-before-next': 'own-not-before-next',
  unchanged: 'own-unchanged',
};

const OUTDATED: ReadonlySet<string> = new Set([
  'changed',
  'started',
  'not-found',
  'setting-changed',
  'proposal-not-found',
  'rule-change-not-found',
  'rule-started',
  'rule-followed',
  'rule-cancel-notice',
  'rule-proposal-open',
  'second-admin-no-step',
  'answer-not-found',
  'answer-changed',
  'answer-prepared',
  'own-changed',
  'own-prepared',
]);

/** The message key (under `tax.error`) for a failed call. */
export function taxProblemOf(failure: ApiFailure): string {
  const { code, status, details } = failure;
  if (code === 'validation.failed') {
    const fields = details?.fields ?? [];
    if (fields.some((field) => field.code === 'missing-category')) return 'missing-category';
    // The Rules page says `unchanged` of its values, and Mondapac's registration of the status.
    const beside = fields
      .map(({ path, code: issue }) =>
        issue === 'unchanged' && path !== 'registered' ? undefined : BY_FIELD[issue],
      )
      .find((key) => key !== undefined);
    if (beside !== undefined) return beside;
    // The Rules page: a change that needs a later start, the values it has already, or refused ones.
    if (fields.some(({ code: issue }) => issue === 'notice')) return 'start-notice';
    if (fields.some(({ code: issue }) => issue === 'unchanged')) return 'values-unchanged';
    if (fields.some(({ path }) => path?.startsWith('values'))) return 'values-invalid';
    if (fields.some((field) => field.path === 'startsOn')) return 'start-invalid';
  }
  const named = BY_CODE[code];
  if (named !== undefined) return named;
  if (status === 403) return 'denied';
  return status === 503 || status === 0 ? 'unavailable' : 'unknown';
}

/** The words (under `tax.error`) for the `blockedBy` code of a draft or a proposal. */
export const blockedText = (code: string): string => BY_CODE[code] ?? 'second-admin-required';

/** The page is out of date: it is read again before the admin tries once more. */
export const isOutdated = (problem: string | null): boolean =>
  problem !== null && OUTDATED.has(problem);

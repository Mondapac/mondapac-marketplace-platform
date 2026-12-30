import { callApi, type ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, type GuardedCall } from '../step-up/step-up.tsx';
import type { RowChange } from './row-store.ts';
import {
  HUMAN_REVIEWED_AT_ONCE,
  HUMAN_REVIEWED_PATH,
  TRANSLATIONS_APPROVE_PATH,
  TRANSLATIONS_SAVE_PATH,
  type HumanReviewedAnswer,
  type TranslationKey,
  type TranslationKeyAnswer,
  type TranslationRow,
  type TranslationsApprovedAnswer,
  type TranslationStatus,
} from './types.ts';

// The writes of the list: a row holds every key that shares its English text, so saving or
// approving a row writes each key in turn. A refusal stops at the first key; the keys written
// before it keep their new version, so a second try starts from where the first stopped. The texts of an
// email are approved together, all or none: one two-step code then covers the row.

export type WriteOutcome =
  | { readonly ok: true; readonly change: RowChange }
  | {
      readonly ok: false;
      /** The message key under `translations.error`. */
      readonly problem: string;
      /** Codes (and names) the automatic checks gave, for `translations.rejected`. */
      readonly problems: readonly { readonly code: string; readonly detail?: string }[];
      /** Keys already written before the refusal. */
      readonly change: RowChange | null;
    };

const BY_CODE: Readonly<Record<string, string>> = {
  'translations.rejected': 'rejected',
  'translations.conflict': 'conflict',
  'translations.own-text': 'own-text',
  'translations.ai-draft': 'ai-draft',
  'translations.not-awaiting-approval': 'not-awaiting',
  'translations.key-not-found': 'key-not-found',
  'languages.not-found': 'language-gone',
  'validation.failed': 'invalid',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
  'access.denied': 'denied',
};

export function problemOf(failure: ApiFailure): string {
  const named = BY_CODE[failure.code];
  if (named !== undefined) return named;
  if (failure.status === 403) return 'denied';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}

/** The weakest status of the keys: what has to be read first. */
const ORDER: readonly TranslationStatus[] = [
  'needs-approval',
  'changed',
  'draft',
  'missing',
  'obsolete',
  'reviewed',
];
const worst = (statuses: readonly TranslationStatus[]): TranslationStatus =>
  ORDER.find((status) => statuses.includes(status)) ?? 'reviewed';

type Written = ReadonlyMap<string, TranslationKeyAnswer['row']>;

function changeOf(row: TranslationRow, done: Written): RowChange {
  const rows = [...done.values()];
  return {
    text: rows[0]?.text ?? row.text,
    status: worst(rows.map((each) => each.status)),
    keys: row.keys.map((key) => ({
      key: key.key,
      version: done.get(key.key)?.version ?? key.version,
    })),
    approvableByYou: rows.some((each) => each.approvableByYou),
    mine: rows.some((each) => each.mine),
    newClaim: rows.some((each) => each.newClaim),
    aiDraft: rows.find((each) => each.aiDraft !== null)?.aiDraft ?? null,
    needsHumanReview: rows.some((each) => each.needsHumanReview),
  };
}

const refusedWith = (failure: ApiFailure, change: RowChange | null): WriteOutcome => ({
  ok: false,
  problem: problemOf(failure),
  problems: failure.details?.problems ?? [],
  change,
});

async function writeKeys(
  row: TranslationRow,
  keysOf: readonly TranslationKey[],
  send: (
    key: TranslationKey,
  ) => Promise<
    | { readonly ok: true; readonly body: TranslationKeyAnswer }
    | { readonly ok: false; readonly failure: ApiFailure }
  >,
): Promise<WriteOutcome> {
  const done = new Map<string, TranslationKeyAnswer['row']>();
  for (const key of keysOf) {
    const result = await send(key);
    if (!result.ok) {
      return refusedWith(result.failure, done.size === 0 ? null : changeOf(row, done));
    }
    done.set(key.key, result.body.row);
  }
  return { ok: true, change: changeOf(row, done) };
}

export function saveRow(
  language: string,
  row: TranslationRow,
  text: string,
  csrfToken: string,
): Promise<WriteOutcome> {
  return writeKeys(row, row.keys, (key) =>
    callApi<TranslationKeyAnswer>(
      'POST',
      TRANSLATIONS_SAVE_PATH,
      { language, key: key.key, text, expectedVersion: key.version },
      csrfToken,
    ),
  );
}

/** `cancelled`: the admin closed the dialog of the two-step code, and nothing was approved. */
export async function approveRow(
  language: string,
  row: TranslationRow,
  csrfToken: string,
  guardedCall: GuardedCall,
): Promise<WriteOutcome | 'cancelled'> {
  if (row.kind === 'email') {
    const result = await guardedCall<TranslationsApprovedAnswer>(
      'POST',
      TRANSLATIONS_APPROVE_PATH,
      {
        language,
        keys: row.keys.map(({ key, version }) => ({ key, expectedVersion: version })),
      },
      csrfToken,
    );
    if (isStepUpCancelled(result)) return 'cancelled';
    if (!result.ok) return refusedWith(result.failure, null);
    const done = new Map(result.body.rows.map((each) => [each.key, each]));
    return { ok: true, change: changeOf(row, done) };
  }
  return writeKeys(row, row.keys, (key) =>
    callApi<TranslationKeyAnswer>(
      'POST',
      TRANSLATIONS_APPROVE_PATH,
      { language, key: key.key, expectedVersion: key.version },
      csrfToken,
    ),
  );
}

export type ReviewedOutcome = HumanReviewedAnswer & {
  /** The message key under `translations.error` when a call was refused; the calls before it count. */
  readonly problem: string | null;
};

/** Takes the flag "Needs human review" off the texts of these rows, at the versions shown. */
export async function markReviewed(
  language: string,
  rows: readonly TranslationRow[],
  csrfToken: string,
): Promise<ReviewedOutcome> {
  const keys = rows.flatMap((row) =>
    row.keys.map(({ key, version }) => ({ key, expectedVersion: version })),
  );
  let marked = 0;
  let skipped = 0;
  for (let from = 0; from < keys.length; from += HUMAN_REVIEWED_AT_ONCE) {
    const result = await callApi<HumanReviewedAnswer>(
      'POST',
      HUMAN_REVIEWED_PATH,
      { language, keys: keys.slice(from, from + HUMAN_REVIEWED_AT_ONCE) },
      csrfToken,
    );
    if (!result.ok) return { marked, skipped, problem: problemOf(result.failure) };
    marked += result.body.marked;
    skipped += result.body.skipped;
  }
  return { marked, skipped, problem: null };
}

import { callApi, type ApiFailure } from '../api/client.ts';
import type { RowChange } from './row-store.ts';
import {
  TRANSLATIONS_APPROVE_PATH,
  TRANSLATIONS_SAVE_PATH,
  type TranslationKey,
  type TranslationKeyAnswer,
  type TranslationRow,
  type TranslationStatus,
} from './types.ts';

// The writes of the list: a row holds every key that shares its English text, so saving or
// approving a row writes each key in turn. A refusal stops at the first key; the keys written
// before it keep their new version, so a second try starts from where the first stopped.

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
  'translations.human-only': 'human-only',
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
  const changeOf = (): RowChange => {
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
    };
  };
  for (const key of keysOf) {
    const result = await send(key);
    if (!result.ok) {
      return {
        ok: false,
        problem: problemOf(result.failure),
        problems: result.failure.details?.problems ?? [],
        change: done.size === 0 ? null : changeOf(),
      };
    }
    done.set(key.key, result.body.row);
  }
  return { ok: true, change: changeOf() };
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

export function approveRow(
  language: string,
  row: TranslationRow,
  csrfToken: string,
): Promise<WriteOutcome> {
  return writeKeys(row, row.keys, (key) =>
    callApi<TranslationKeyAnswer>(
      'POST',
      TRANSLATIONS_APPROVE_PATH,
      { language, key: key.key, expectedVersion: key.version },
      csrfToken,
    ),
  );
}

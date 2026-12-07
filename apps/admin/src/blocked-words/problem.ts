import type { ApiFailure } from '../api/client.ts';

/** The message key (under `blocked-words.problem`) for a refused call. Never carries a word. */
export function problemOf(failure: ApiFailure): string {
  const { code, status, details } = failure;
  if (code === 'file.too-large') return 'too-large';
  if (code === 'file.sheet-not-found') return 'sheet-missing';
  if (code.startsWith('file.')) return 'file';
  if (code === 'blocked-words.category-not-empty') return 'not-empty';
  if (code === 'blocked-words.category-not-found') return 'category-gone';
  if (code === 'batch.too-large') return 'batch';
  if (status === 409 || code === 'settings.conflict') return 'conflict';
  if (status === 403) return 'forbidden';
  if (code === 'validation.failed') {
    const fields = details?.fields ?? [];
    if (fields.some((field) => field.code === 'too-many')) return 'limit';
    if (fields.some((field) => field.code === 'duplicate')) return 'duplicate';
    return 'invalid';
  }
  return 'generic';
}

import type { ApiFailure } from '../api/client.ts';

/** Another brand a refusal names; `live` when products can move to it. */
export interface OtherBrand {
  readonly id: string;
  readonly name: string;
  readonly live: boolean;
}

/** A message key under `brands.error` for a refused call. */
const BY_CODE: Readonly<Record<string, string>> = {
  'validation.failed': 'invalid',
  'brand.slug-invalid': 'slug-invalid',
  'brand.slug-taken': 'slug-taken',
  'brand.slug-locked': 'slug-locked',
  'brand.near-duplicate': 'near-duplicate',
  'brand.alias-taken': 'alias-taken',
  'brand.alias-limit': 'alias-limit',
  'brand.not-found': 'gone',
  'brand-merge-queue.group-not-found': 'gone',
  'brand.not-draft': 'stale',
  'brand.archived': 'stale',
  'brand.already-archived': 'stale',
  'brand.products-choice-required': 'products-choice',
  'brand.not-archived': 'stale',
  'brand.restore-merged': 'restore-merged',
  'brand.proposal-limit': 'proposal-limit',
  'brand-merge.not-found': 'merge-gone',
  'brand-merge.already-undone': 'merge-undone',
  'brand-merge.undo-expired': 'undo-expired',
  'brand-merge.later-merge-first': 'later-merge',
  'brand.merge-not-current': 'merge-not-current',
  'brand.merge-target-not-active': 'stale',
  'brand.merge-source-archived': 'stale',
  'brand.merge-into-itself': 'into-itself',
  // Unlinked names (phase 3): the brand is no longer live, or the name was linked meanwhile.
  'brand.not-active': 'stale',
  'brand-name.not-found': 'gone',
  'conflict.stale': 'stale',
  'conflict.retry': 'retry',
  'access.denied': 'denied',
  'request.throttled': 'throttled',
  'request.csrf': 'csrf',
};

/** The refusals after which the screen reads the brand again. */
const RELOAD = new Set(['gone', 'stale', 'merge-gone', 'merge-undone', 'merge-not-current']);

export interface BrandProblem {
  /** Full message key. */
  readonly key: string;
  /** The brand changed or vanished meanwhile: the list is read again. */
  readonly reload: boolean;
  /** A text was refused because its language was turned off: the languages are read again. */
  readonly languageOff: boolean;
  /** Live brands the name looks like (`brand.near-duplicate`, `brand.alias-taken`). */
  readonly similar: readonly string[];
  /** The same brands with their ids, for a link to each (the brand page). */
  readonly others: readonly OtherBrand[];
  /** `brand.alias-taken`: the name or spelling another brand has. */
  readonly alias: string | null;
  /** `brand-merge.later-merge-first`: the brand whose page undoes the later merge. */
  readonly laterBrandId: string | null;
  /** Paths of the fields the API refused (`validation.failed`). */
  readonly fields: readonly string[];
  /** Of those, the paths refused for a word that is not allowed (`blocked-term`). */
  readonly blockedFields: readonly string[];
}

function othersOf(failure: ApiFailure): readonly OtherBrand[] {
  const brands = (failure.details as { readonly brands?: unknown } | undefined)?.brands;
  if (!Array.isArray(brands)) return [];
  return brands
    .map((entry) => entry as { id?: unknown; name?: unknown; status?: unknown } | null)
    .filter(
      (entry): entry is { id: string; name: string; status?: unknown } =>
        typeof entry?.id === 'string' && typeof entry.name === 'string',
    )
    .map(({ id, name, status }) => ({ id, name, live: status === 'active' }))
    .slice(0, 5);
}

export function brandProblemOf(failure: ApiFailure): BrandProblem {
  // A text in a language that was turned off after the page was opened (the page save).
  const languageOff = (failure.details?.fields ?? []).some(
    (field) => field.path.startsWith('texts.') && field.code === 'not-writable',
  );
  const named = languageOff ? 'language-off' : BY_CODE[failure.code];
  const key = named ?? (failure.status === 0 || failure.status >= 500 ? 'unavailable' : 'unknown');
  return {
    key: `brands.error.${key}`,
    reload: RELOAD.has(key),
    languageOff,
    similar: othersOf(failure).map((brand) => brand.name),
    others: othersOf(failure),
    alias: failure.details?.alias ?? null,
    laterBrandId: failure.details?.later?.brandId ?? null,
    fields: (failure.details?.fields ?? []).map((field) => field.path),
    blockedFields: (failure.details?.fields ?? [])
      .filter((field) => field.code === 'blocked-term')
      .map((field) => field.path),
  };
}

/** A refused picture upload as a key under `brands.page.picture.error`. */
const UPLOAD_BY_CODE: Readonly<Record<string, string>> = {
  'file.too-large': 'too-large',
  'file.unsupported-type': 'type',
  'file.too-many-pixels': 'too-many-pixels',
  'file.too-small': 'too-small',
  'file.unreadable': 'unreadable',
  'file.bad-shape': 'bad-shape',
  'request.too-large': 'too-large',
  'access.denied': 'denied',
  'request.throttled': 'throttled',
};

export function uploadProblemOf(failure: ApiFailure): string {
  return (
    UPLOAD_BY_CODE[failure.code] ??
    (failure.status === 0 || failure.status >= 500 ? 'unavailable' : 'unknown')
  );
}

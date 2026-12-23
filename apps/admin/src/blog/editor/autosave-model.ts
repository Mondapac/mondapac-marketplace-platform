// Autosave of the blog editor (blog upgrade spec, section 6 and sample 6b): when it runs, what the
// top bar says, the copy kept in this browser while a save cannot reach the server, and the word
// count of the side column. Pure apart from the small storage helpers, which never throw.

import type { ApiBlock, ApiContent, PostDetail } from './types.ts';

/** A save is sent this long after the last keystroke. */
export const AUTOSAVE_DELAY_MS = 10_000;
/** Reading speed of the word count, as the API's `readingMinutes`. */
export const WORDS_PER_MINUTE = 200;

/**
 * Where the saving of the text stands, for the top bar (sample 6b):
 * - `idle`: nothing to say yet (a manual-save post, or just opened);
 * - `saving`: a save is on its way;
 * - `saved`: the server holds the text, since `at` (ms);
 * - `failed`: the server refused or did not answer; the text stays on screen and in this browser;
 * - `offline`: the browser is offline; the text is kept here and saved when the connection is back;
 * - `conflict`: the post changed in another tab or by someone else; autosave stops;
 * - `invalid`: the server refused `count` fields; the rest is kept.
 */
export type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly at: number }
  | { readonly kind: 'failed' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'invalid'; readonly count: number };

/**
 * Autosave runs only on an open draft written by this person, which a save changes in place (no
 * new version, so the cap of 100 versions is never used up). Anything else keeps the manual Save
 * of the save bar: a returned, approved or live post, or someone else's draft, become a new draft.
 */
export function autosaves(post: PostDetail, accountId: string, canEdit: boolean): boolean {
  return (
    canEdit &&
    post.status !== 'archived' &&
    post.open !== null &&
    post.open.state === 'draft' &&
    post.open.people?.createdBy === accountId
  );
}

/** "Saved" in words for the top bar, refreshed once a minute. */
export function savedAgo(
  at: number,
  now: number,
): { readonly key: 'saved.now' } | { readonly key: 'saved.minutes'; readonly n: number } {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  return minutes < 1 ? { key: 'saved.now' } : { key: 'saved.minutes', n: minutes };
}

/** What a save-draft body sends, as kept in this browser. */
export interface LocalCopy {
  readonly content: ApiContent;
  readonly slug: string;
  /** The post's row version the text was written on. */
  readonly base: number;
  /** When it was kept (ms). */
  readonly at: number;
}

const PREFIX = 'mondapac.blog.draft.';
export const localKey = (postId: string): string => `${PREFIX}${postId}`;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Keeps the unsaved text in this browser; false when the browser refuses (full, private). */
export function keepLocal(postId: string, copy: LocalCopy): boolean {
  try {
    storage()?.setItem(localKey(postId), JSON.stringify(copy));
    return storage() !== null;
  } catch {
    return false;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text kept for this post, or null (none, or not readable). */
export function readLocal(postId: string): LocalCopy | null {
  try {
    const raw = storage()?.getItem(localKey(postId));
    if (raw === null || raw === undefined) return null;
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      !isRecord(value.content) ||
      typeof value.slug !== 'string' ||
      typeof value.base !== 'number' ||
      typeof value.at !== 'number' ||
      typeof value.content.title !== 'string' ||
      !Array.isArray(value.content.body)
    ) {
      return null;
    }
    return value as unknown as LocalCopy;
  } catch {
    return null;
  }
}

export function dropLocal(postId: string): void {
  try {
    storage()?.removeItem(localKey(postId));
  } catch {
    // Nothing to do: the copy is only a safety net.
  }
}

/**
 * Whether the text kept in this browser should be offered back when the post opens: it says
 * something else than the server's working (or live) version. A successful save removes the copy,
 * so a copy that is left is text the server never took, even when the server's version is newer
 * (another tab or person saved meanwhile): it is offered, never dropped without asking, and
 * restoring it over a newer version leads to the conflict choice (`copy.base` is not the post's
 * row version).
 */
export function offersRestore(copy: LocalCopy | null, post: PostDetail): copy is LocalCopy {
  const version = post.open ?? post.live;
  if (copy === null || version === null) return false;
  return (
    JSON.stringify(copy.content) !== JSON.stringify(version.content) || copy.slug !== post.slug
  );
}

/** Whether restoring this copy puts text written on an older version over a newer one. */
export const restoresOverNewer = (copy: LocalCopy, rowVersion: number): boolean =>
  copy.base !== rowVersion;

/** The texts a reader reads in a block, as the API's `bodyTexts`. */
function textsOf(block: ApiBlock): readonly string[] {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
      return [block.text];
    case 'list':
      return block.items;
    case 'image':
      return [block.alt, block.caption ?? ''];
    case 'quote':
      return [block.text, block.attribution ?? ''];
    case 'tip':
      return [block.title ?? '', block.text];
    default:
      return [];
  }
}

/** Words of the body, and whole minutes to read it (at least one), as the API counts them. */
export function wordCount(body: readonly ApiBlock[]): {
  readonly words: number;
  readonly minutes: number;
} {
  let words = 0;
  for (const block of body) {
    for (const text of textsOf(block)) {
      words += text.split(/\s+/u).filter((word) => word !== '').length;
    }
  }
  return { words, minutes: Math.max(1, Math.ceil(words / WORDS_PER_MINUTE)) };
}

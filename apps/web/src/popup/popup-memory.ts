// What this browser remembers of each popup (design promo-popup v2, section 7): one key per popup,
// `mp-popup:<id>`, holding how many times it was shown, when it was closed and whether its button
// was used. No user id, nothing is sent anywhere and Google Analytics never reads it. A key is
// dropped once it has passed its keep-until time. Storage can be missing or full (private
// windows, blocked site data): every read and write is guarded and a failure means "no memory",
// which shows the popup as a first view would.

export const KEY_PREFIX = 'mp-popup:';
/**
 * The rest after any popup is closed (design popup-upgrade v3, Q1): one key for all popups, holding
 * when the last close happened. Its name is outside {@link KEY_PREFIX}, so pruning never reads it.
 */
export const REST_KEY = 'mp-popup-rest';
/** Days of the rest after any close while the Market's own setting is not known (john, Q1). */
export const DEFAULT_REST_DAYS = 2;
/** The popup window is at most 90 days; the key is kept 30 days beyond it (the design's limit). */
export const KEEP_DAYS = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PopupMemory {
  /** Times the popup was shown. */
  readonly views: number;
  /** When the buyer closed it (epoch ms), or null. */
  readonly closedAt: number | null;
  /** The buyer used its button. */
  readonly clicked: boolean;
  /** When this key may be removed (epoch ms). */
  readonly keepUntil: number;
}

export interface MemoryStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export interface Rules {
  readonly restDays: number | null;
  readonly maxViews: number;
}

interface Ranked extends Rules {
  readonly id: string;
  /** A sign-up form, with the page of the visit it waits for. */
  readonly signUp?: true;
  readonly pageNumber?: number;
}

export const keyOf = (id: string): string => `${KEY_PREFIX}${id}`;

const EMPTY = (now: number): PopupMemory => ({
  views: 0,
  closedAt: null,
  clicked: false,
  keepUntil: now + KEEP_DAYS * DAY_MS,
});

function parse(text: string | null, now: number): PopupMemory | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return null;
    const { views, closedAt, clicked, keepUntil } = value as Record<string, unknown>;
    if (typeof views !== 'number' || !Number.isInteger(views) || views < 0 || views > 1000)
      return null;
    if (closedAt !== null && (typeof closedAt !== 'number' || !Number.isFinite(closedAt)))
      return null;
    if (typeof clicked !== 'boolean') return null;
    if (typeof keepUntil !== 'number' || !Number.isFinite(keepUntil) || keepUntil < now)
      return null;
    return { views, closedAt, clicked, keepUntil };
  } catch {
    return null;
  }
}

export function readMemory(store: MemoryStore | null, id: string, now: number): PopupMemory {
  try {
    return parse(store?.getItem(keyOf(id)) ?? null, now) ?? EMPTY(now);
  } catch {
    return EMPTY(now);
  }
}

function write(store: MemoryStore | null, id: string, memory: PopupMemory): void {
  try {
    store?.setItem(keyOf(id), JSON.stringify(memory));
  } catch {
    // Full or blocked: the popup is shown again next time, never an error.
  }
}

/** Whether a popup may be shown to this browser now. */
export function mayShow(memory: PopupMemory, rules: Rules, now: number): boolean {
  if (memory.clicked || memory.views >= rules.maxViews) return false;
  if (memory.closedAt === null) return true;
  if (rules.restDays === null) return false;
  return now >= memory.closedAt + rules.restDays * DAY_MS;
}

export function recordShown(store: MemoryStore | null, id: string, now: number): void {
  const memory = readMemory(store, id, now);
  write(store, id, { ...memory, views: memory.views + 1 });
}

/** The buyer closed it: the rest period starts. */
export function recordClosed(store: MemoryStore | null, id: string, now: number): void {
  write(store, id, { ...readMemory(store, id, now), closedAt: now });
}

/** The buyer used the button: the popup does not come back. */
export function recordClicked(store: MemoryStore | null, id: string, now: number): void {
  write(store, id, { ...readMemory(store, id, now), clicked: true });
}

/** The buyer closed a popup: no popup at all for the global rest from now. */
export function recordRest(store: MemoryStore | null, now: number): void {
  try {
    store?.setItem(REST_KEY, JSON.stringify({ closedAt: now }));
  } catch {
    // Full or blocked: no rest is kept, the per-popup rest still holds.
  }
}

/** Whether this browser is inside the rest of `days` after its last close of any popup. */
export function resting(store: MemoryStore | null, now: number, days: number): boolean {
  try {
    const text = store?.getItem(REST_KEY) ?? null;
    if (text === null) return false;
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return false;
    const { closedAt } = value as Record<string, unknown>;
    if (typeof closedAt !== 'number' || !Number.isFinite(closedAt)) return false;
    const rest = days * DAY_MS;
    // A close stamped further ahead than one rest (a clock set far back, a hand-edited value) is
    // not trusted: no rest rather than a rest without end.
    if (closedAt > now + rest) return false;
    return now < closedAt + rest;
  } catch {
    return false;
  }
}

/**
 * The popup this browser shows of a ranked answer: the first its memory allows, none while the
 * global rest runs. A closed or used-up winner no longer leaves the page without a popup (Y15).
 *
 * A sign-up form is for guests only, so nobody else loses a popup to it. A guest who may still see
 * it but has not come to its page yet gets no lower popup either: a visit shows one, and that one is
 * kept for the form. While it is not known who is here (`guest` null), nothing below it is shown.
 */
export function firstAllowed<T extends Ranked>(
  views: readonly T[],
  store: MemoryStore | null,
  now: number,
  restDays: number,
  visitor: { readonly guest: boolean | null; readonly pages: number },
): T | null {
  if (resting(store, now, restDays)) return null;
  for (const view of views) {
    if (view.signUp === true && visitor.guest === false) continue;
    if (!mayShow(readMemory(store, view.id, now), view, now)) continue;
    if (view.signUp !== true) return view;
    return visitor.guest === true && visitor.pages >= (view.pageNumber ?? 1) ? view : null;
  }
  return null;
}

/**
 * Keeps what is known of a popup without an end date for as long as it runs: without this, one that
 * was used would come back when its key ran out. A popup this browser has never seen stays unknown.
 */
export function renewMemory(store: MemoryStore | null, id: string, now: number): void {
  try {
    const memory = parse(store?.getItem(keyOf(id)) ?? null, now);
    if (memory !== null) write(store, id, { ...memory, keepUntil: now + KEEP_DAYS * DAY_MS });
  } catch {
    // Not readable: nothing to keep.
  }
}

/** Removes every popup key that is past its keep-until time (or unreadable). */
export function pruneMemory(store: MemoryStore | null, now: number): void {
  try {
    if (store === null) return;
    const stale: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key !== null && key.startsWith(KEY_PREFIX) && parse(store.getItem(key), now) === null) {
        stale.push(key);
      }
    }
    for (const key of stale) store.removeItem(key);
  } catch {
    // Nothing to prune where storage is not readable.
  }
}

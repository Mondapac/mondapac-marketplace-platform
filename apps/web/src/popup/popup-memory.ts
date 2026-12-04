// What this browser remembers of each popup (design promo-popup v2, section 7): one key per popup,
// `mp-popup:<id>`, holding how many times it was shown, when it was closed and whether its button
// was used. No user id, nothing is sent anywhere and Google Analytics never reads it. A key is
// dropped once it has passed its keep-until time. Storage can be missing or full (private
// windows, blocked site data): every read and write is guarded and a failure means "no memory",
// which shows the popup as a first view would.

export const KEY_PREFIX = 'mp-popup:';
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

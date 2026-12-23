// Pure helpers of the panel bell (in-app notifications package 2), shared by both panels.

import type { ChimeSound } from './sounds.ts';

/** The read-state filters of the drawer (john 2026-10-17): unread first, then read, then all. */
export const NOTICE_FILTERS = ['unread', 'read', 'all'] as const;
export type NoticeFilter = (typeof NOTICE_FILTERS)[number];

/** The bell's badge text: nothing at 0, the count up to 99, then "99+" (john 2026-10-17). */
export function badgeCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}

/**
 * How often the seller panel asks for the unread count. While its tab is hidden it goes on asking
 * only when a sound is on.
 */
export const SELLER_POLL_MILLISECONDS = 30_000;

/** How often the admin panel asks (package 3); hidden, as the seller panel. */
export const ADMIN_POLL_MILLISECONDS = 60_000;

/** The volume levels of a device; `maximum` (the default) is the sound at its full scale. */
export const RING_VOLUMES = ['normal', 'loud', 'maximum'] as const;
export type RingVolume = (typeof RING_VOLUMES)[number];

/**
 * The share of the full scale of each level: 6 dB apart, so each step is clearly heard. Even
 * `normal` is louder than the panels' first sound was.
 */
export const VOLUME_GAIN: Readonly<Record<RingVolume, number>> = {
  normal: 0.25,
  loud: 0.5,
  maximum: 1,
};

/** Kinds of notice that ring alike, with their own switch on each device. */
export interface RingGroup {
  /** Names the switch in the browser's storage, after the panel's name. */
  readonly id: string;
  readonly kinds: ReadonlySet<string>;
  /** Whether it rings on a device that never set the switch. */
  readonly onByDefault: boolean;
  /** A kind's own sound; without one it rings with the device's ring tone. */
  readonly soundOf?: (kind: string) => ChimeSound | undefined;
  /** Rings at half the device's volume. */
  readonly softer?: boolean;
  /** Rings again, this many times in all and this far apart, until the notice is seen. */
  readonly repeat?: { readonly times: number; readonly everyMilliseconds: number };
}

interface Ringing {
  readonly id: string;
  readonly kind: string;
}

const later = (id: string, than: string) => id.toLowerCase() > than.toLowerCase();

/** Whether a notice arrived after the last one heard. With nothing heard yet, none did. */
export function isNewNotice(notice: { readonly id: string } | null, lastHeard: string | null) {
  return notice !== null && lastHeard !== null && later(notice.id, lastHeard);
}

/**
 * Which of the unread notices rings, if any. Notice ids are UUID v7, so a later notice has a
 * greater id: only one newer than the last heard rings. A burst between two polls rings once, for
 * the first group (in order of urgency) that has a new notice, and for its newest one; the same
 * notice never rings twice, and reading the newest (so an older unread one becomes the newest)
 * rings nothing. With nothing heard yet (the first poll on this device) nothing rings: notices
 * already waiting when the panel opens are shown by the badge.
 */
export function noticeToRing<N extends Ringing>(
  unread: readonly N[],
  lastHeard: string | null,
  groups: readonly RingGroup[],
): { readonly notice: N; readonly group: RingGroup } | null {
  for (const group of groups) {
    let newest: N | null = null;
    for (const notice of unread) {
      if (!group.kinds.has(notice.kind) || !isNewNotice(notice, lastHeard)) continue;
      if (newest === null || later(notice.id, newest.id)) newest = notice;
    }
    if (newest !== null) return { notice: newest, group };
  }
  return null;
}

/** An urgent notice that rings again until it is seen: how many rings are left, and when. */
export interface PendingRing {
  readonly id: string;
  readonly kind: string;
  readonly left: number;
  readonly at: number;
}

/** Reads a stored {@link PendingRing}; anything else is none. */
export function pendingRingOf(stored: string | null): PendingRing | null {
  if (stored === null) return null;
  try {
    const value = JSON.parse(stored) as Partial<PendingRing> | null;
    return typeof value?.id === 'string' &&
      typeof value.kind === 'string' &&
      typeof value.left === 'number' &&
      value.left > 0 &&
      typeof value.at === 'number'
      ? { id: value.id, kind: value.kind, left: value.left, at: value.at }
      : null;
  } catch {
    return null;
  }
}

/** Remembered after a first poll with nothing unread: sorts before every UUID. */
export const HEARD_NONE = '0';

/** What to remember as heard after a poll: the later of the two ids (UUID v7 order). */
export function laterNotice(newestId: string | null, lastHeard: string | null): string {
  if (newestId === null) return lastHeard ?? HEARD_NONE;
  if (lastHeard === null) return newestId.toLowerCase();
  return newestId.toLowerCase() > lastHeard.toLowerCase() ? newestId.toLowerCase() : lastHeard;
}

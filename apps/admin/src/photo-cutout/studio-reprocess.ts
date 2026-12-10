// Re-process all of the Market's product photos (photo studio phase 3b; apps/api catalog). The
// panel shows what the API answers; the API decides and queues.

export const PHOTO_STUDIO_REPROCESS_PATH = 'catalog/admin/photo-studio/reprocess';

export interface StudioReprocess {
  readonly studioEnabled: boolean;
  /** The settings version the photos would be processed with (the start's `expectedVersion`). */
  readonly version: number;
  /** Photos with no studio version at these settings yet. */
  readonly waiting: number;
  /** Of them, photos uploaded before the studio (made from their large picture). */
  readonly legacy: number;
  readonly cutoutMode: 'off' | 'local-cpu';
  /** The most photos one press queues. */
  readonly pressMax: number;
  /** The rough time the worker needs for one press, in seconds. */
  readonly estimateSeconds: number;
}

export interface StudioReprocessStarted {
  readonly queued: number;
  readonly remaining: number;
}

const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The answer of the GET route, or null when it is not one. */
export function studioReprocessOf(body: unknown): StudioReprocess | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (
    typeof b.studioEnabled !== 'boolean' ||
    !whole(b.version) ||
    !whole(b.waiting) ||
    !whole(b.legacy) ||
    (b.cutoutMode !== 'off' && b.cutoutMode !== 'local-cpu') ||
    !whole(b.pressMax) ||
    !whole(b.estimateSeconds)
  ) {
    return null;
  }
  return {
    studioEnabled: b.studioEnabled,
    version: b.version,
    waiting: b.waiting,
    legacy: b.legacy,
    cutoutMode: b.cutoutMode,
    pressMax: b.pressMax,
    estimateSeconds: b.estimateSeconds,
  };
}

/** The answer of the POST route, or null when it is not one. */
export function studioReprocessStartedOf(body: unknown): StudioReprocessStarted | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (!whole(b.queued) || !whole(b.remaining)) return null;
  return { queued: b.queued, remaining: b.remaining };
}

/**
 * The rough time, rounded up as an upper bound should be (Reza): above two hours to whole hours,
 * below to five minutes (at least five when there is any work).
 */
export function durationOf(seconds: number): { readonly hours: number; readonly minutes: number } {
  if (seconds <= 0) return { hours: 0, minutes: 0 };
  const minutes = seconds / 60;
  if (minutes > 120) return { hours: Math.ceil(minutes / 60), minutes: 0 };
  const rounded = Math.max(5, Math.ceil(minutes / 5) * 5);
  return { hours: Math.floor(rounded / 60), minutes: rounded % 60 };
}

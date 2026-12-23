// What a device remembers about its sound, shared by the panel's tabs in local storage.

import { RING_VOLUMES, type RingGroup, type RingVolume } from './notices.ts';
import { RING_TONES, type RingTone } from './sounds.ts';

/** Stands in for blocked storage: each tab then remembers for itself, and still rings. */
const memory = new Map<string, string>();

export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    if (value === null) memory.delete(key);
    else memory.set(key, value);
  }
}

const oneOf = <T extends string>(values: readonly T[], stored: string | null, other: T): T =>
  values.find((value) => value === stored) ?? other;

/** What this device chose, read from storage so every tab rings alike. */
export interface DeviceSound {
  readonly on: ReadonlySet<string>;
  readonly tone: RingTone;
  readonly volume: RingVolume;
}

const isOn = (stored: string | null, byDefault: boolean) =>
  byDefault ? stored !== 'off' : stored === 'on';

export function defaultSound(rings: readonly RingGroup[]): DeviceSound {
  return {
    on: new Set(rings.filter((group) => group.onByDefault).map((group) => group.id)),
    tone: 'rising',
    volume: 'maximum',
  };
}

export function deviceSound(storageName: string, rings: readonly RingGroup[]): DeviceSound {
  const on = rings.filter((group) =>
    isOn(readStored(`${storageName}.${group.id}`), group.onByDefault),
  );
  return {
    on: new Set(on.map((group) => group.id)),
    tone: oneOf(RING_TONES, readStored(`${storageName}.tone`), 'rising'),
    volume: oneOf(RING_VOLUMES, readStored(`${storageName}.volume`), 'maximum'),
  };
}

/** Runs `task` in one tab at a time where the browser has Web Locks; elsewhere just runs it. */
export async function exclusive(lock: string, task: () => void): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks === undefined) {
    task();
    return;
  }
  await locks.request(lock, () => task());
}

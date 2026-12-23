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

const oneOf = <T extends string | null>(values: readonly T[], stored: string | null, other: T): T =>
  values.find((value) => value === stored && value !== null) ?? other;

/**
 * What holds on a device that chose nothing itself, and the rhythm no device chooses: the platform's
 * and the shop's settings (panel sound design, sections 5 and 9). A panel without such settings
 * leaves them as they are here.
 */
export interface SoundDefaults {
  readonly tone: RingTone;
  readonly volume: RingVolume;
  /** Whether the order ring goes on until every order is answered; without it each order rings once. */
  readonly repeat: boolean;
  /** Whether a device may switch the sound off. */
  readonly mayTurnOff: boolean;
  /** Seconds between two rings in the first minutes after a new order, and after them. */
  readonly firstSeconds: number;
  readonly laterSeconds: number;
  readonly silenceMinutes: number;
}

export const SOUND_DEFAULTS: SoundDefaults = {
  tone: 'rising',
  volume: 'maximum',
  repeat: true,
  mayTurnOff: true,
  firstSeconds: 10,
  laterSeconds: 30,
  silenceMinutes: 5,
};

const defaultsKey = (storageName: string) => `${storageName}.defaults`;
const changedEvent = (storageName: string) => `${storageName}.device`;

/** The settings last heard from the server; a stored value that makes no sense is left out. */
export function soundDefaults(storageName: string): SoundDefaults {
  const stored = readStored(defaultsKey(storageName));
  if (stored === null) return SOUND_DEFAULTS;
  try {
    const value = (JSON.parse(stored) ?? {}) as Partial<Record<keyof SoundDefaults, unknown>>;
    const text = (one: unknown) => (typeof one === 'string' ? one : null);
    const flag = (one: unknown, other: boolean) => (typeof one === 'boolean' ? one : other);
    const within = (one: unknown, least: number, most: number, other: number) =>
      typeof one === 'number' && one >= least && one <= most ? one : other;
    const other = SOUND_DEFAULTS;
    return {
      tone: oneOf(RING_TONES, text(value.tone), other.tone),
      volume: oneOf(RING_VOLUMES, text(value.volume), other.volume),
      repeat: flag(value.repeat, other.repeat),
      mayTurnOff: flag(value.mayTurnOff, other.mayTurnOff),
      firstSeconds: within(value.firstSeconds, 5, 30, other.firstSeconds),
      laterSeconds: within(value.laterSeconds, 5, 30, other.laterSeconds),
      silenceMinutes: within(value.silenceMinutes, 1, 15, other.silenceMinutes),
    };
  } catch {
    return SOUND_DEFAULTS;
  }
}

/** Keeps the server's settings for every tab of the panel, which follow them at once. */
export function rememberSoundDefaults(storageName: string, defaults: SoundDefaults): void {
  const next = JSON.stringify(defaults);
  if (readStored(defaultsKey(storageName)) === next) return;
  writeStored(defaultsKey(storageName), next);
  soundChanged(storageName);
}

/** Tells this tab; the browser tells the others. */
export function soundChanged(storageName: string): void {
  window.dispatchEvent(new Event(changedEvent(storageName)));
}

/** Runs `listener` when the sound of this device changed, in this tab or another one. */
export function onSoundChanged(storageName: string, listener: () => void): () => void {
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key.startsWith(`${storageName}.`)) listener();
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener(changedEvent(storageName), listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(changedEvent(storageName), listener);
  };
}

/** What rings on this device and how, read from storage so every tab rings alike. */
export interface DeviceSound {
  readonly on: ReadonlySet<string>;
  readonly tone: RingTone;
  readonly volume: RingVolume;
  /** What this device chose itself; null follows the defaults. */
  readonly own: { readonly tone: RingTone | null; readonly volume: RingVolume | null };
  readonly defaults: SoundDefaults;
}

const isOn = (stored: string | null, byDefault: boolean) =>
  byDefault ? stored !== 'off' : stored === 'on';

export function defaultSound(rings: readonly RingGroup[]): DeviceSound {
  return {
    on: new Set(rings.filter((group) => group.onByDefault).map((group) => group.id)),
    tone: SOUND_DEFAULTS.tone,
    volume: SOUND_DEFAULTS.volume,
    own: { tone: null, volume: null },
    defaults: SOUND_DEFAULTS,
  };
}

/** The device's own choice first, then the defaults; a sound that must stay on is on. */
export function deviceSound(storageName: string, rings: readonly RingGroup[]): DeviceSound {
  const defaults = soundDefaults(storageName);
  const on = rings.filter(
    (group) =>
      (group.onByDefault && !defaults.mayTurnOff) ||
      isOn(readStored(`${storageName}.${group.id}`), group.onByDefault),
  );
  const own = {
    tone: oneOf<RingTone | null>([...RING_TONES], readStored(`${storageName}.tone`), null),
    volume: oneOf<RingVolume | null>([...RING_VOLUMES], readStored(`${storageName}.volume`), null),
  };
  return {
    on: new Set(on.map((group) => group.id)),
    tone: own.tone ?? defaults.tone,
    volume: own.volume ?? defaults.volume,
    own,
    defaults,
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

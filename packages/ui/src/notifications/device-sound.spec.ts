import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deviceSound,
  onSoundChanged,
  rememberSoundDefaults,
  SOUND_DEFAULTS,
  soundDefaults,
  writeStored,
} from './device-sound.ts';
import type { RingGroup } from './notices.ts';

const NAME = 'mp.test.notices';
const RINGS: readonly RingGroup[] = [
  { id: 'sound', kinds: new Set(['order']), onByDefault: true },
  { id: 'other', kinds: new Set(['review']), onByDefault: false },
];

beforeEach(() => {
  const target = new EventTarget();
  const kept = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });
});

describe('the sound of a device', () => {
  it('is its own choice, then the shop and platform settings, then the built-in ones', () => {
    expect(deviceSound(NAME, RINGS)).toMatchObject({ tone: 'rising', volume: 'maximum' });
    rememberSoundDefaults(NAME, { ...SOUND_DEFAULTS, tone: 'bell', volume: 'normal' });
    expect(deviceSound(NAME, RINGS)).toMatchObject({
      tone: 'bell',
      volume: 'normal',
      own: { tone: null, volume: null },
    });
    writeStored(`${NAME}.tone`, 'phone');
    expect(deviceSound(NAME, RINGS)).toMatchObject({
      tone: 'phone',
      volume: 'normal',
      own: { tone: 'phone', volume: null },
    });
  });

  it('cannot switch off a sound that must stay on, and keeps the choice for later', () => {
    writeStored(`${NAME}.sound`, 'off');
    expect([...deviceSound(NAME, RINGS).on]).toEqual([]);
    rememberSoundDefaults(NAME, { ...SOUND_DEFAULTS, mayTurnOff: false });
    // Only what rings by default: the other groups stay a choice of the device.
    expect([...deviceSound(NAME, RINGS).on]).toEqual(['sound']);
    rememberSoundDefaults(NAME, SOUND_DEFAULTS);
    expect([...deviceSound(NAME, RINGS).on]).toEqual([]);
  });

  it('tells this tab when the settings changed, and not when they did not', () => {
    const heard = vi.fn();
    const forget = onSoundChanged(NAME, heard);
    rememberSoundDefaults(NAME, { ...SOUND_DEFAULTS, tone: 'bell' });
    rememberSoundDefaults(NAME, { ...SOUND_DEFAULTS, tone: 'bell' });
    expect(heard).toHaveBeenCalledTimes(1);
    forget();
    rememberSoundDefaults(NAME, SOUND_DEFAULTS);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('leaves out stored settings that make no sense', () => {
    for (const bad of ['x', 'null', '[]', '{"tone":"siren","firstSeconds":0,"repeat":"no"}']) {
      writeStored(`${NAME}.defaults`, bad);
      expect(soundDefaults(NAME)).toEqual(SOUND_DEFAULTS);
    }
  });
});

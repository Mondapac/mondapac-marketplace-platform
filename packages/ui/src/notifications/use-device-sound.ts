'use client';

import { useEffect, useState } from 'react';
import {
  defaultSound,
  deviceSound,
  onSoundChanged,
  soundChanged,
  writeStored,
  type DeviceSound,
} from './device-sound.ts';
import type { RingGroup } from './notices.ts';

const alike = (one: DeviceSound, other: DeviceSound) =>
  JSON.stringify({ ...one, on: [...one.on] }) === JSON.stringify({ ...other, on: [...other.on] });

export interface DeviceSoundChoices extends DeviceSound {
  /**
   * Saves `tone`, `volume` or a group's switch (`on`, `off`) at once, for every tab of this device;
   * null follows the defaults again.
   */
  readonly choose: (what: string, value: string | null) => void;
}

/** This device's sound, kept in step with every tab and with the settings page. */
export function useDeviceSound(
  storageName: string,
  rings: readonly RingGroup[],
): DeviceSoundChoices {
  const [device, setDevice] = useState(() => defaultSound(rings));
  useEffect(() => {
    const read = () =>
      setDevice((current) => {
        const next = deviceSound(storageName, rings);
        return alike(next, current) ? current : next;
      });
    read();
    return onSoundChanged(storageName, read);
  }, [rings, storageName]);
  return {
    ...device,
    choose(what, value) {
      writeStored(`${storageName}.${what}`, value);
      soundChanged(storageName);
    },
  };
}

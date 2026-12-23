'use client';

import { useEffect } from 'react';
import { confirmHere } from './this-device.ts';

/** Once for each time the panel is opened, not for each page of it. */
let confirmed = false;

/** Confirms this browser's phone notifications when the panel opens (see `confirmHere`). */
export function useConfirmDevice(seesOrders: boolean, csrfToken: string): void {
  useEffect(() => {
    if (!seesOrders || confirmed) return;
    confirmed = true;
    // Nothing to tell the member: the next time the panel opens tries again.
    confirmHere(csrfToken).catch(() => {});
  }, [seesOrders, csrfToken]);
}

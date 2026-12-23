'use client';

import { useEffect, useState } from 'react';

/**
 * Whether the device is kept awake: `refused` when the browser said no or took it back (a low
 * battery, a power-saving mode), `unsupported` when it cannot at all.
 */
export type WakeLockState = 'asking' | 'held' | 'refused' | 'unsupported';

/** How often to ask again after a refusal: a battery is charged, a power-saving mode ends. */
const ASK_AGAIN_MILLISECONDS = 60_000;

/**
 * Keeps the screen on while the page is in front (Screen Wake Lock API). The browser drops the lock
 * whenever the page is hidden, so it is asked for again when the page comes back.
 */
export function useWakeLock(): WakeLockState {
  const [state, setState] = useState<WakeLockState>('asking');
  useEffect(() => {
    // Typed as always there, but missing in older browsers and outside https.
    const wakeLock = (navigator as { readonly wakeLock?: WakeLock }).wakeLock;
    if (wakeLock === undefined) {
      setState('unsupported');
      return undefined;
    }
    let stopped = false;
    let asking = false;
    let held: WakeLockSentinel | null = null;
    const visible = () => document.visibilityState === 'visible';

    async function ask(from: WakeLock) {
      if (asking || held !== null || !visible()) return;
      asking = true;
      try {
        const lock = await from.request('screen');
        if (stopped) {
          await lock.release();
          return;
        }
        held = lock;
        setState('held');
        lock.addEventListener('release', () => {
          held = null;
          // Hidden, it is dropped as a matter of course.
          if (!stopped && visible()) setState('refused');
        });
      } catch {
        if (!stopped) setState('refused');
      } finally {
        asking = false;
      }
    }
    const askNow = () => void ask(wakeLock);
    askNow();
    document.addEventListener('visibilitychange', askNow);
    const timer = setInterval(askNow, ASK_AGAIN_MILLISECONDS);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', askNow);
      void held?.release().catch(() => undefined);
    };
  }, []);
  return state;
}

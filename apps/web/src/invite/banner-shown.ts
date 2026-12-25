'use client';

import { useEffect, useSyncExternalStore } from 'react';

// Invite banners on screen now: the shell's prompt stays out of the way while one is shown, so the
// choice is offered once.

let banners = 0;
const listeners = new Set<() => void>();
const bannerShown = () => banners > 0;
const onBanner = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function countBanner(delta: number): void {
  banners += delta;
  listeners.forEach((listener) => listener());
}

/** The calling page shows an invite of its own while it is up. */
export function useCountedBanner(): void {
  useEffect(() => {
    countBanner(1);
    return () => countBanner(-1);
  }, []);
}

export const useBannerShown = (): boolean =>
  useSyncExternalStore(onBanner, bannerShown, () => false);

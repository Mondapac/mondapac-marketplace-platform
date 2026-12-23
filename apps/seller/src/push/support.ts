// Whether this browser can show notifications with the panel closed.

export type PushSupport =
  | 'supported'
  /** iPhone or iPad: only a panel added to the Home Screen can. */
  | 'home-screen'
  /** Added to the Home Screen of an iPhone or iPad that is too old (before iOS 16.4). */
  | 'ios-too-old'
  | 'unsupported';

export interface BrowserFacts {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  /** Opened from its icon, in a window of its own. */
  readonly standalone: boolean;
  /** Service worker, PushManager and Notification are all there. */
  readonly push: boolean;
}

/** An iPad asks for desktop pages and then says it is a Mac; no Mac has a touch screen. */
function isApplePhone({ userAgent, maxTouchPoints }: BrowserFacts): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function pushSupport(facts: BrowserFacts): PushSupport {
  if (facts.push) return 'supported';
  if (!isApplePhone(facts)) return 'unsupported';
  return facts.standalone ? 'ios-too-old' : 'home-screen';
}

export function browserFacts(): BrowserFacts {
  const { userAgent, maxTouchPoints } = window.navigator;
  return {
    userAgent,
    maxTouchPoints,
    standalone:
      (window.navigator as { readonly standalone?: boolean }).standalone === true ||
      window.matchMedia?.('(display-mode: standalone)').matches === true,
    push:
      'serviceWorker' in window.navigator && 'PushManager' in window && 'Notification' in window,
  };
}

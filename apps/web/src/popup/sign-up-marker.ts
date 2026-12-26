import { reportSignUpStep } from '../storefront/sign-up-steps.ts';
import type { Arm } from './comparison-group.ts';
import type { PopupSignUp } from './popup-answer.ts';

// Where a guest is with the sign-up popup, for this tab and ten minutes at most:
// - `code`: a code was asked for, so a reload (the buyer was in their mailbox) opens the code step
//   again; the address itself is kept by ../account/pending-code.ts, once for the whole tab.
// - `away`: the guest went on with a password or a provider; when they come back logged in, the
//   popup did its work.
// It holds no address and goes when the popup is closed or the guest is logged in.

const KEY = 'mp-popup-sign-up';
const MAX_AGE_MS = 10 * 60 * 1000;

export interface SignUpMarker {
  readonly id: string;
  readonly versionNo: number;
  readonly arm: Arm | null;
  readonly way: 'code' | 'away';
}

export function keepSignUpMarker(
  popup: Pick<PopupSignUp, 'id' | 'versionNo'>,
  arm: Arm | null,
  way: SignUpMarker['way'],
): void {
  try {
    const marker = { id: popup.id, versionNo: popup.versionNo, arm, way, at: Date.now() };
    window.sessionStorage.setItem(KEY, JSON.stringify(marker));
  } catch {
    // Storage is blocked: a reload starts from the page.
  }
}

export function clearSignUpMarker(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

export function readSignUpMarker(): SignUpMarker | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return null;
    const { id, versionNo, arm, way, at } = (JSON.parse(raw) ?? {}) as Record<string, unknown>;
    const age = typeof at === 'number' ? Date.now() - at : -1;
    if (
      typeof id === 'string' &&
      typeof versionNo === 'number' &&
      (arm === null || arm === 'A' || arm === 'B') &&
      (way === 'code' || way === 'away') &&
      age >= 0 &&
      age < MAX_AGE_MS
    )
      return { id, versionNo, arm, way };
  } catch {
    // Damaged or blocked: dropped below.
  }
  clearSignUpMarker();
  return null;
}

/** A provider has just made the account of a guest who went there from the popup. */
export function reportSignedUpAway(): void {
  const marker = readSignUpMarker();
  if (marker?.way === 'away') reportSignUpStep(marker, marker.arm, 'account-created');
}

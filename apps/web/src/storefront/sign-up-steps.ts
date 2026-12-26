import type { PopupSignUp } from '../popup/popup-answer.ts';
import type { Arm } from '../popup/comparison-group.ts';
import { under } from '../shell/breakpoints.ts';
import { privacyControlOn } from './showcase-stats.ts';

// How the buyer site reports how far a guest came with the sign-up popup (guest sign-up PR 1.3):
// aggregate counts per comparison group, through this site's own route to `POST
// engagement/sign-up-steps`, with no cookie and nothing about the guest. As the other popup counts
// (./popup-stats.ts), nothing is sent under Global Privacy Control and a failed send is dropped.

export const SIGN_UP_STEP_PATH = '/api/popup/sign-up-step';

export type SignUpCount =
  'reached' | 'shown' | 'closed' | 'code-requested' | 'code-confirmed' | 'account-created';

/** `arm` null: this browser is in no group, so it is not counted. */
export function reportSignUpStep(
  popup: Pick<PopupSignUp, 'id' | 'versionNo'>,
  arm: Arm | null,
  step: SignUpCount,
): void {
  if (arm === null) return;
  if (privacyControlOn(window.navigator as { globalPrivacyControl?: unknown })) return;
  const device = window.matchMedia(under('tablet')).matches ? 'phone' : 'desktop';
  void fetch(SIGN_UP_STEP_PATH, {
    method: 'POST',
    credentials: 'omit',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ popupId: popup.id, versionNo: popup.versionNo, arm, device, step }),
  }).catch(() => undefined);
}

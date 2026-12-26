import type { Id } from '@mondapac/shared-kernel';
import { idOf, type BlockFieldProblem } from './block-count';
import { MAX_POPUP_VERSION_NO, POPUP_DEVICES, type PopupDevice } from './popup-count';

// Counts of the guest sign-up popup (guest sign-up PR 1.2): how many browsers reached the page it
// opens on and how far they went, per (Market, UTC day, group of the comparison test, screen class).
// Aggregate only: a step is never stored, and nothing identifies who sent it (no account, guest
// token, cookie, IP address or user agent is read or kept). The browser reports the steps, so they
// can be forged and are approximate: a person compares the groups and picks the winner. The groups
// are compared by arm, and the numbers never feed a price, a reward or what a buyer is shown.

/** The groups of the comparison test: A is shown the popup, B is the comparison group. */
export const SIGN_UP_ARMS = ['A', 'B'] as const;
export type SignUpArm = (typeof SIGN_UP_ARMS)[number];

/**
 * What a browser reports, once each: it reached the page the popup opens on; the popup was shown
 * (in group B the moment it would have been); closed; a code was asked for in it; the code was
 * correct; the account was created.
 */
export const SIGN_UP_STEPS = [
  'reached',
  'shown',
  'closed',
  'code-requested',
  'code-confirmed',
  'account-created',
] as const;
export type SignUpStep = (typeof SIGN_UP_STEPS)[number];

/** How long the daily counts are kept, the same as the popup counts. */
export const SIGN_UP_COUNT_RETENTION = { months: 13 } as const;

/** The fields of the request body; any other is refused. One request reports one step. */
export const SIGN_UP_STEP_FIELDS: readonly string[] = [
  'popupId',
  'versionNo',
  'arm',
  'device',
  'step',
];

/** One reported step, with the version of the sign-up popup the browser was given. */
export interface SignUpStepEvent {
  readonly popupId: Id<'StorefrontPopup'>;
  readonly versionNo: number;
  readonly arm: SignUpArm;
  readonly device: PopupDevice;
  readonly step: SignUpStep;
}

/**
 * Reads the fields of a request body: a canonical UUIDv7 `popupId`, a `versionNo` of 1 to
 * {@link MAX_POPUP_VERSION_NO}, and an `arm`, a `device` and a `step` of their closed lists. A
 * problem names the field and never repeats its value.
 */
export function readSignUpStep(
  body: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly event: SignUpStepEvent }
  | { readonly ok: false; readonly fields: BlockFieldProblem[] } {
  const fields: BlockFieldProblem[] = [];
  const oneOf = <T extends string>(path: string, list: readonly T[]): T | null => {
    const value = body[path];
    if (value === undefined) fields.push({ path, code: 'required' });
    else if (!(list as readonly unknown[]).includes(value)) fields.push({ path, code: 'one-of' });
    else return value as T;
    return null;
  };
  const popupId = idOf<'StorefrontPopup'>(body.popupId, 'popupId', fields);
  const { versionNo } = body;
  if (versionNo === undefined) fields.push({ path: 'versionNo', code: 'required' });
  else if (
    typeof versionNo !== 'number' ||
    !Number.isInteger(versionNo) ||
    versionNo < 1 ||
    versionNo > MAX_POPUP_VERSION_NO
  ) {
    fields.push({ path: 'versionNo', code: 'range' });
  }
  const arm = oneOf('arm', SIGN_UP_ARMS);
  const device = oneOf('device', POPUP_DEVICES);
  const step = oneOf('step', SIGN_UP_STEPS);
  if (
    fields.length > 0 ||
    popupId === null ||
    typeof versionNo !== 'number' ||
    arm === null ||
    device === null ||
    step === null
  ) {
    return { ok: false, fields };
  }
  return { ok: true, event: { popupId, versionNo, arm, device, step } };
}

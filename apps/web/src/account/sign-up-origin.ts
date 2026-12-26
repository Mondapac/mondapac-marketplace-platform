import { currentArm, type Arm } from '../popup/comparison-group.ts';
import { beenHere } from './been-here.ts';
import type { EmailCodeSource } from './customer-api.ts';

export interface SignUpOrigin {
  readonly source: EmailCodeSource;
  readonly arm: Arm;
}

/**
 * What goes with the making of an account, whichever form or provider makes it: where on the site it
 * was, and the browser's comparison group. Only a browser in a group sends them, so nothing is sent
 * before the sign-up popup runs, under Global Privacy Control, or where somebody logged in before.
 */
export function signUpOrigin(source: EmailCodeSource = 'other'): SignUpOrigin | undefined {
  const arm = beenHere() ? null : currentArm();
  return arm === null ? undefined : { source, arm };
}

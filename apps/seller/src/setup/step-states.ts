import { askedIn, askedOf } from './asked-changes.ts';
import { leftIn, SETUP_STEPS, type DetailStepKey, type SetupStepKey } from './steps.ts';
import type { MyFile } from './types.ts';

// Where each setup step stands: read by the list of steps beside a step and by the account page.

export type StepState = 'done' | 'todo' | 'needs' | 'waiting';

/** Why a step with every detail saved, or nearly so, still needs the seller. */
export type StepReason = 'not-in-area' | 'number' | 'asked';

export interface StepView {
  readonly key: SetupStepKey;
  readonly state: StepState;
  /** How many details the step still asks for. */
  readonly left: number;
  readonly reason: StepReason | null;
  /** How many asked changes of the step are not made yet. */
  readonly asked: number;
  /** Null while the step cannot be opened. */
  readonly href: string | null;
}

const SUBMITTABLE: ReadonlySet<string> = new Set([
  'details-incomplete',
  'outside-service-area',
  'ready-to-submit',
  'changes-needed',
]);

/**
 * Whether the file can be sent in its state; a status this panel does not know cannot. A rejected
 * seller can while it may apply again, whichever status it reads.
 */
export const isSubmittable = (file: Pick<MyFile, 'status' | 'mayApplyAgain'>): boolean =>
  SUBMITTABLE.has(file.status) || (file.status === 'not-approved' && file.mayApplyAgain === true);

/** Whether nothing holds the application back: the last step only has to send it. */
export const canSend = (file: MyFile): boolean =>
  isSubmittable(file) &&
  file.missing.length === 0 &&
  file.registerResult !== 'not-matched' &&
  file.outsideServiceArea !== true;

function reasonOf(key: DetailStepKey, file: MyFile, asked: number): StepReason | null {
  if (key === 'address' && file.outsideServiceArea === true) return 'not-in-area';
  if (key === 'business' && file.registerResult === 'not-matched') return 'number';
  return asked > 0 ? 'asked' : null;
}

/** The four steps of a file. While an application waits nothing is asked of the seller. */
export function stepViews(file: MyFile, sendable: boolean = canSend(file)): readonly StepView[] {
  const waiting = file.status === 'awaiting-review';
  const changes = askedOf(file);
  return SETUP_STEPS.map(({ key, href }): StepView => {
    if (key === 'review') {
      const open = waiting || sendable;
      return {
        key,
        state: sendable ? 'todo' : 'waiting',
        left: 0,
        reason: null,
        asked: 0,
        href: open ? href : null,
      };
    }
    const asked = askedIn(key, changes);
    const left = waiting ? 0 : leftIn(key, file.missing);
    const reason = waiting ? null : reasonOf(key, file, asked);
    return {
      key,
      state: reason !== null ? 'needs' : left === 0 ? 'done' : 'todo',
      left,
      reason,
      asked,
      // The store name is saved with the phone of step 1, so the page sends the seller back there.
      href: key === 'store' && file.general.phone === null ? null : href,
    };
  });
}

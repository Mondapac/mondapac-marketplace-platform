// "Get ready to sell" (seller sign-up PR 3.3): the steps between approval and the first live
// product, shown on Home to the Seller Owner only. What each step says is worked out on the panel
// server (steps.ts) and drawn in the browser, where the card can be hidden and shown again.

/** In the order they are shown: what must come before selling or being paid first. */
export const STEP_IDS = ['two-step', 'hours', 'product', 'payout', 'pickup', 'stock'] as const;
export type StepId = (typeof STEP_IDS)[number];

export interface GetReadyStep {
  readonly id: StepId;
  /**
   * `waiting`: nothing to do now (it needs an earlier step, or somebody else checks it);
   * `unknown`: its read failed.
   */
  readonly state: 'done' | 'todo' | 'waiting' | 'unknown';
  /** The line under the title: `dashboard.get-ready.<id>.<text>`. */
  readonly text: string;
  readonly count?: number;
  /** The button: `dashboard.get-ready.action.<label>`. */
  readonly action?: { readonly href: string; readonly label: string };
}

export interface GetReady {
  readonly sellerId: string;
  readonly steps: readonly GetReadyStep[];
  /** Where couriers and customers collect, on one line. */
  readonly address: string | null;
  /** Who can change that address: an approved seller has no page for it. */
  readonly supportEmail: string;
}

/**
 * What the owner chose on this browser. A cookie, like the sidebar's, so the first paint is right.
 * It names the shop, so another shop on the same browser starts with its own card.
 */
export const GET_READY_COOKIE = 'mp-get-ready';

export interface GetReadyChoice {
  readonly hidden: boolean;
  readonly addressChecked: boolean;
}

export const NO_CHOICE: GetReadyChoice = { hidden: false, addressChecked: false };

export function choiceOf(cookie: string | undefined, sellerId: string): GetReadyChoice {
  const [seller, ...flags] = (cookie ?? '').split('.');
  if (seller !== sellerId) return NO_CHOICE;
  return { hidden: flags.includes('hidden'), addressChecked: flags.includes('address') };
}

export const choiceText = (sellerId: string, choice: GetReadyChoice): string =>
  [
    sellerId,
    ...(choice.hidden ? ['hidden'] : []),
    ...(choice.addressChecked ? ['address'] : []),
  ].join('.');

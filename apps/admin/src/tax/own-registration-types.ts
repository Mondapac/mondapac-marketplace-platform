// Answers of the routes of Mondapac's own GST registration (apps/api tax own-registrations.controller.ts).
// Reading needs the protected `tax.own-registration.view`, every change `tax.own-registration.manage`;
// recording and withdrawing also need a two-step code given for the period's `subject`.

import type { AnswerStep } from './answers-types.ts';

export const OWN_VIEW_PERMISSION = 'tax.own-registration.view';
export const OWN_MANAGE_PERMISSION = 'tax.own-registration.manage';
export const OWN_PATH = 'tax/admin/own-registrations';
export const OWN_SECTION_ID = 'own-registration';
export const OWN_RECORD_ACTION = 'tax.own-registration.record';
export const OWN_WITHDRAW_ACTION = 'tax.own-registration.withdraw';
/** What the API accepts. */
export const FIRST_OWN_DAY = '2000-01-01';

export type OwnStatus = 'unknown' | 'registered' | 'not-registered';

export interface OwnPeriod {
  readonly id: string;
  readonly version: number;
  readonly status: 'draft' | 'recorded' | 'replaced' | 'withdrawn';
  readonly registered: boolean;
  /** The first day, in the Market's zone. */
  readonly startsOn: string;
  /** The recorded period it corrects; null: a new one. */
  readonly replacesId: string | null;
  /** The paid orders the next decision about it touches, counted now; null when that is not known. */
  readonly ordersAffected: number | null;
  readonly subject: string;
  /** The code of what stops this admin from recording a prepared period or withdrawing a recorded one. */
  readonly blockedBy: string | null;
  readonly prepared: AnswerStep;
  readonly recorded: AnswerStep | null;
  readonly ended: AnswerStep | null;
}

export interface OwnRegistrations {
  readonly today: string;
  readonly timeZone: string;
  readonly status: OwnStatus;
  readonly inForceId: string | null;
  readonly draft: OwnPeriod | null;
  /** The recorded periods, the latest start first. */
  readonly periods: readonly OwnPeriod[];
  /** The replaced and withdrawn ones, newest first. */
  readonly history: readonly OwnPeriod[];
}

/** What the page holds: null when it could not be read. */
export type OwnRead = OwnRegistrations | null | 'no-access';

export const ownStatusOf = (registered: boolean): OwnStatus =>
  registered ? 'registered' : 'not-registered';

/** The recorded periods as they are after a decision, the latest start first. */
export function periodsAfter(
  { periods }: OwnRegistrations,
  period: OwnPeriod,
  kind: 'record' | 'withdraw',
): readonly OwnPeriod[] {
  const kept = periods.filter(({ id }) => id !== period.replacesId && id !== period.id);
  return kind === 'withdraw'
    ? kept
    : [...kept, period].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
}

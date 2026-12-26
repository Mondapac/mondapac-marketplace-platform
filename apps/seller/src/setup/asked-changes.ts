import { stepHref, type DetailStepKey } from './steps.ts';
import type { MyFile, RequestedChange } from './types.ts';

// What a reviewer asked the seller to change (sign-up 2.5; ADR-0071 decision 1): which step holds
// each part, and the link that opens it there.

/** The parts a reviewer may mark (the API's `CHANGE_PARTS`), each with the step that holds it. */
const STEP_OF_ASKED = {
  identifier: 'business',
  'tax-registration': 'business',
  'business-name': 'business',
  phone: 'business',
  'contact-email': 'business',
  'store-name': 'store',
  slug: 'store',
  activity: 'store',
  address: 'address',
  'registered-address': 'address',
  timezone: 'address',
} as const satisfies Readonly<Record<string, DetailStepKey>>;

export type AskedPart = keyof typeof STEP_OF_ASKED;

/** Whether this panel knows the part; one of a newer API has no field to open. */
export const isAskedPart = (part: unknown): part is AskedPart =>
  typeof part === 'string' && Object.hasOwn(STEP_OF_ASKED, part);

/** What the seller still has to look at; empty while an application waits or nothing was asked. */
export const askedOf = (
  file: Pick<MyFile, 'status' | 'changesRequested'>,
): readonly RequestedChange[] =>
  file.status === 'awaiting-review' ? [] : (file.changesRequested?.changes ?? []);

/** Opens the step that holds the part, with the focus on it. */
export const fixHref = (part: AskedPart): string =>
  `${stepHref(STEP_OF_ASKED[part])}?fix=${encodeURIComponent(part)}`;

/** The part to open, from the address of the page; null for anything else than one known part. */
export const fixOf = (value: string | readonly string[] | undefined): AskedPart | null =>
  isAskedPart(value) ? value : null;

/** How many asked parts of a step are not changed yet. */
export const askedIn = (step: DetailStepKey, asked: readonly RequestedChange[]): number =>
  asked.filter(
    ({ part, changed }) => changed !== true && isAskedPart(part) && STEP_OF_ASKED[part] === step,
  ).length;

/** Whether every asked part has another value now; never for an API that does not say so. */
export const allChanged = (asked: readonly RequestedChange[]): boolean =>
  asked.length > 0 && asked.every(({ changed }) => changed === true);

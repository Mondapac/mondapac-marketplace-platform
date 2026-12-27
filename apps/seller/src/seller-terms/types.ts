// Answer of GET sellers/own-terms-request (apps/api terms-request.controller.ts): whether a new version
// of the Seller terms waits for the owner's acceptance, until when, and whether sales stop then.

export const TERMS_REQUEST_PATH = 'sellers/own-terms-request';
export const TERMS_ACCEPT_PATH = `${TERMS_REQUEST_PATH}/accept`;
/** Held by the Seller Owner only; it cannot be given to another role. */
export const TERMS_ACCEPT_PERMISSION = 'legal.seller-terms.accept';
export const SELLER_TERMS_HREF = '/settings/seller-terms';

export interface TermsAsked {
  readonly state: 'asked' | 'stopped';
  readonly versionNo: number;
  /** The last day to accept starts less than a day before this moment, in `timeZone`. */
  readonly dueAt: string;
  readonly timeZone: string;
  /** Sales stop when it is not accepted in time. */
  readonly stops: boolean;
}

/** What is asked; null when nothing is, and for an answer this page does not know. */
export function termsAskedOf(body: unknown): TermsAsked | null {
  if (typeof body !== 'object' || body === null) return null;
  const { state, request } = body as Record<string, unknown>;
  if ((state !== 'asked' && state !== 'stopped') || typeof request !== 'object' || !request) {
    return null;
  }
  const { versionNo, dueAt, timeZone, stops } = request as Record<string, unknown>;
  if (
    typeof versionNo !== 'number' ||
    typeof dueAt !== 'string' ||
    Number.isNaN(Date.parse(dueAt)) ||
    typeof timeZone !== 'string'
  ) {
    return null;
  }
  return { state, versionNo, dueAt, timeZone, stops: stops === true };
}

/** A moment on the last day to accept: `dueAt` is the start of the day after it. */
export const lastDayOf = ({ dueAt }: Pick<TermsAsked, 'dueAt'>): string =>
  new Date(Date.parse(dueAt) - 1).toISOString();

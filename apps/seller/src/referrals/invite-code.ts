import { callApi } from '../api/client.ts';
import type { ReferralTerms } from './types.ts';

// The invite code of a new shop on its way through sign-up (seller sign-up journey PR 4.3). The link
// is `/sign-up#invite=CODE`: the part after `#` never leaves the browser, so the code is in no log.

/** What a code offers: the public store that invites and the terms in force. Anonymous. */
export const OPEN_CODE_PATH = 'marketing/seller-referral-codes/open';

export interface InviteOffer {
  readonly store: { readonly slug: string; readonly name: string };
  readonly terms: ReferralTerms;
}

export type OpenedInvite =
  | { readonly kind: 'offer'; readonly offer: InviteOffer }
  /** Unknown, replaced, a shop that does not sell now or a closed program: one answer for all. */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'throttled' }
  | { readonly kind: 'unavailable' };

/** The code of an invite link's fragment (without the `#`); null when it carries none. */
export const inviteIn = (fragment: string): string | null =>
  new URLSearchParams(fragment).get('invite');

/**
 * The code in what a person typed or pasted, also a whole invite link; null when it cannot be one.
 * The same rule as the API's `normalizeReferralCode`.
 */
export function inviteCodeOf(text: string): string | null {
  const hash = text.indexOf('#');
  const raw = (hash === -1 ? null : inviteIn(text.slice(hash + 1).trim())) ?? text;
  const code = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(code) ? code : null;
}

export async function openInvite(code: string): Promise<OpenedInvite> {
  const result = await callApi<InviteOffer>('POST', OPEN_CODE_PATH, { code });
  if (result.ok) return { kind: 'offer', offer: result.body };
  const { failure } = result;
  if (failure.code === 'marketing.referral-code-not-found' || failure.code === 'validation.failed')
    return { kind: 'not-found' };
  return { kind: failure.code === 'request.throttled' ? 'throttled' : 'unavailable' };
}

// The link's code stays in this tab until step 1 of the setup sends it: the account is made in
// between. Only a code from a link is kept, never what is typed. Storage can be blocked: the seller
// then types the code.
const KEY = 'mp.invite-code';

export function keepInvite(code: string): void {
  try {
    sessionStorage.setItem(KEY, code);
  } catch {
    // Blocked storage: the field of step 1 starts empty.
  }
}

export function forgetInvite(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Blocked storage: nothing was kept.
  }
}

export function recallInvite(): string | null {
  try {
    return inviteCodeOf(sessionStorage.getItem(KEY) ?? '');
  } catch {
    return null;
  }
}

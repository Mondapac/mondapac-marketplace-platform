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
  return { kind: 'unavailable' };
}

// The link's code stays in this tab until step 1 of the setup sends it: the account is made in
// between. Only a code from a link is kept, never what is typed. It belongs to the address that signs
// up with it, so another account that signs in in the same tab does not get it. A new sign-up in that tab
// takes it over: its page names the shop that invites. Storage can be blocked: the
// seller then types the code.
const KEY = 'mp.invite-code';

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** `email`: whose it is, once that is known. */
export function keepInvite(code: string, email: string | null = null): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ code, email }));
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

function kept(): { readonly code: string; readonly email: string | null } | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    const code = typeof raw?.['code'] === 'string' ? inviteCodeOf(raw['code']) : null;
    if (code === null) return null;
    return { code, email: typeof raw?.['email'] === 'string' ? raw['email'] : null };
  } catch {
    return null;
  }
}

export const recallInvite = (): string | null => kept()?.code ?? null;

/** This address signs up with the code of the link. */
export function claimInvite(email: string): void {
  const invite = kept();
  if (invite !== null) keepInvite(invite.code, email);
}

/** The code for the signed-in address: its own, or one nobody signed up with yet, now its own. */
export function recallInviteFor(email: string): string | null {
  const invite = kept();
  if (invite === null || (invite.email !== null && !sameEmail(invite.email, email))) return null;
  keepInvite(invite.code, email);
  return invite.code;
}

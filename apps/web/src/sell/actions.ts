'use server';

import {
  askAreaWaiting,
  checkSellerArea,
  loadSellerSignUpRules,
  submitSellerSignUp,
  areaWaitingLink,
} from '../storefront/source.ts';
import type { SellerAreaAnswer, SellerSignUpAnswer } from '../storefront/types.ts';
import type {
  AreaWaitingAnswer,
  AreaWaitingLinkAnswer,
  AreaWaitingStep,
} from './area-waiting-api.ts';
import { AREA_WAITING_CONSENT_VERSION } from './area-waiting-consent.ts';
import { checkSignUp, cleanSignUp } from './sign-up-rules.ts';

// The sell page's server actions: the storefront's BFF side of seller sign-up. Next.js refuses a
// server action whose Origin is not this host. Inputs are checked again here, since a browser may
// skip the form's checks; nothing personal is logged.

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Starts a seller sign-up. The answer is the same for every valid address (identity AC 21). */
export async function signUpSeller(raw: unknown): Promise<SellerSignUpAnswer> {
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const name = text(record['name']);
  const email = text(record['email']);
  if (name === null || email === null) return { kind: 'failed' };
  const input = cleanSignUp({ name, email });
  // Read again: sign-up may have closed since the page was opened.
  const rules = await loadSellerSignUpRules();
  if (rules === null) return { kind: 'failed' };
  if (!rules.open) return { kind: 'closed' };
  const fields = checkSignUp(input);
  if (Object.keys(fields).length > 0) return { kind: 'invalid', fields };
  return submitSellerSignUp(input);
}

/** The sell page's postcode check. The postcode is not kept or logged. */
export async function sellerAreaFor(raw: unknown): Promise<SellerAreaAnswer> {
  const postcode = text(raw);
  return postcode === null ? { kind: 'failed' } : checkSellerArea(postcode);
}

/** Asks to be mailed when the area of a postcode opens. Neither value is kept or logged here. */
export async function joinAreaWaiting(raw: unknown): Promise<AreaWaitingAnswer> {
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const email = text(record['email']);
  const postcode = text(record['postcode']);
  if (email === null || postcode === null) return { kind: 'failed' };
  return askAreaWaiting({ email, postcode, consentVersion: AREA_WAITING_CONSENT_VERSION });
}

const STEPS: readonly AreaWaitingStep[] = ['link', 'confirm', 'leave'];

/** One step of the page a waiting-list mail opens: read the link, confirm the address, or leave. */
export async function stepAreaWaiting(
  step: unknown,
  token: unknown,
): Promise<AreaWaitingLinkAnswer> {
  const known = STEPS.find((name) => name === step);
  const value = text(token);
  return known === undefined || value === null ? { kind: 'failed' } : areaWaitingLink(known, value);
}

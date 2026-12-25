import 'server-only';
import { serverGet } from './server-fetch.ts';

export interface SellerSignUpRules {
  readonly passwordMin: number;
  readonly passwordMax: number;
}

/**
 * The form rules of seller sign-up while the Market takes new sellers (public read route of the
 * API), or null while it does not. A failed read counts as closed: never a form that cannot work.
 */
export async function openSellerSignUp(): Promise<SellerSignUpRules | null> {
  const answer = await serverGet<{
    open?: unknown;
    password?: { minLength?: unknown; maxLength?: unknown };
  }>('identity/seller/sign-up', { anonymous: true });
  if (answer.kind !== 'ok' || answer.body.open !== true) return null;
  const { minLength, maxLength } = answer.body.password ?? {};
  if (typeof minLength !== 'number' || typeof maxLength !== 'number') return null;
  return { passwordMin: minLength, passwordMax: maxLength };
}

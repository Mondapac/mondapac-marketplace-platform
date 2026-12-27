import 'server-only';
import { redirect } from 'next/navigation';
import {
  TERMS_ACCEPT_PERMISSION,
  TERMS_REQUEST_PATH,
  termsAskedOf,
  type TermsAsked,
} from '../seller-terms/types.ts';
import { sellerTermsOf, type SellerTermsText } from '../setup/seller-terms.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type SellerTermsPageData =
  | {
      readonly kind: 'ok';
      readonly session: SellerSession;
      readonly terms: SellerTermsText;
      readonly asked: TermsAsked | null;
      readonly now: number;
    }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  /** `session` is set when only the terms failed to load: the page then keeps its shell. */
  | { readonly kind: 'unavailable'; readonly session?: SellerSession };

/** The published Seller terms and what is asked of the owner. A waiting seller goes to its setup. */
export async function loadSellerTermsPage(): Promise<SellerTermsPageData> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  if (!session.permissionKeys.includes(TERMS_ACCEPT_PERMISSION)) {
    return { kind: 'no-access', session };
  }
  const [request, page] = await Promise.all([
    serverGet<unknown>(TERMS_REQUEST_PATH),
    // No language: the source text, which is what the acceptance records.
    serverGet<unknown>('storefront/pages/seller-terms', { anonymous: true }),
  ]);
  if (request.kind === 'signed-out') redirect('/session-ended');
  if (request.kind === 'forbidden') return { kind: 'no-access', session };
  const terms =
    page.kind === 'ok' ? sellerTermsOf(page.body, panelConfig().storefrontOrigin) : null;
  if (request.kind !== 'ok' || terms === null) return { kind: 'unavailable', session };
  return { kind: 'ok', session, terms, asked: termsAskedOf(request.body), now: Date.now() };
}

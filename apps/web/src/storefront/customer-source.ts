import 'server-only';
import { customerOf, customerSessionOf, savedAddressesOf } from '../account/customer-api.ts';
import { hasSessionCookie, sessionGet } from './session.ts';
import type { CheckoutCustomer } from './types.ts';

/**
 * The signed-in customer with their address book for this page, or null for a guest, while the API
 * is off or when a read fails (the browser asks again once the page is up, and its answer wins).
 */
export async function loadCustomer(): Promise<CheckoutCustomer | null> {
  if (!(await hasSessionCookie())) return null;
  const [session, book] = await Promise.all([
    sessionGet<unknown>('identity/customer/session'),
    sessionGet<unknown>('customers/me/addresses'),
  ]);
  if (session.kind !== 'ok' || book.kind !== 'ok') return null;
  const who = customerSessionOf(session.body);
  const addresses = savedAddressesOf(book.body);
  return who === undefined || addresses === undefined ? null : customerOf(who, addresses);
}

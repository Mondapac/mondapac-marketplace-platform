import 'server-only';
import { redirect } from 'next/navigation';
import { ORDER_ALERTS_PATH, orderAlertsOf } from '../order-alerts/types.ts';
import { ORDER_VIEW_PERMISSION } from '../orders/types.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type CounterPage =
  | { readonly kind: 'ok'; readonly session: SellerSession }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  /** The platform closed the Counter screen for every shop. */
  | { readonly kind: 'off'; readonly session: SellerSession }
  | { readonly kind: 'unavailable' };

/**
 * Whether the platform has the Counter screen open. True when it cannot be read: the API refuses
 * the orders of a closed screen by itself, and the screen then says so.
 */
export async function counterScreenOpen(): Promise<boolean> {
  const read = await serverGet<unknown>(ORDER_ALERTS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const view = read.kind === 'ok' ? orderAlertsOf(read.body) : null;
  return view?.platform.counterScreen ?? true;
}

/** The session for the Counter screen; its orders are read by the page itself, again and again. */
export async function loadCounterPage(): Promise<CounterPage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  if (!session.permissionKeys.includes(ORDER_VIEW_PERMISSION)) {
    return { kind: 'no-access', session };
  }
  return { kind: (await counterScreenOpen()) ? 'ok' : 'off', session };
}

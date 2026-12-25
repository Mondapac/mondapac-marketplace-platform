import 'server-only';
import { redirect } from 'next/navigation';
import { localOfInstant, resolveZone } from '../price/zone-time.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import {
  STORE_HOURS_MANAGE_PERMISSION,
  STORE_HOURS_PATH,
  STORE_HOURS_VIEW_PERMISSION,
  storeHoursOf,
  type StoreHoursView,
} from '../store-hours/types.ts';
import {
  STORE_STATUS_MANAGE_PERMISSION,
  STORE_STATUS_PATH,
  storeStatusOf,
  type StoreStatusView,
} from '../store-hours/closing/types.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type StoreHoursPage =
  | {
      readonly kind: 'ok';
      readonly session: SellerSession;
      readonly view: StoreHoursView;
      /** Today on the store's own clock, "2027-03-20". */
      readonly today: string;
      readonly canEdit: boolean;
      /** Null when it could not be read: the hours still work. */
      readonly status: StoreStatusView | null;
      readonly canClose: boolean;
      /** The seller waits for its approval (ADR-0071 decision 2): the hours only, no closing. */
      readonly beforeApproval: boolean;
    }
  /** No key, or the Market has store hours switched off. */
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  /** `session` is set when only the hours failed to load: the page then keeps its shell. */
  | { readonly kind: 'unavailable'; readonly session?: SellerSession };

/**
 * The session and the store's hours for the Opening hours settings page. A waiting seller may set its
 * hours too, when the API says so (ADR-0071 decision 2); refused, it goes back to its setup.
 */
export async function loadStoreHoursPage(): Promise<StoreHoursPage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  if (session.sellerAccessState === 'rejected') redirect(SETUP_ROOT);
  const beforeApproval = session.sellerAccessState === 'pending';
  if (!session.permissionKeys.includes(STORE_HOURS_VIEW_PERMISSION)) {
    return { kind: 'no-access', session };
  }
  const [read, now] = await Promise.all([
    serverGet<unknown>(STORE_HOURS_PATH),
    beforeApproval ? null : serverGet<unknown>(STORE_STATUS_PATH),
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden' && beforeApproval) redirect(SETUP_ROOT);
  if (read.kind === 'forbidden') return { kind: 'no-access', session };
  const view = read.kind === 'ok' ? storeHoursOf(read.body) : null;
  if (view === null) return { kind: 'unavailable', session };
  if (!view.enabled) return { kind: 'no-access', session };
  return {
    kind: 'ok',
    session,
    view,
    today: localOfInstant(new Date().toISOString(), resolveZone(view.zone)).slice(0, 10),
    canEdit: session.permissionKeys.includes(STORE_HOURS_MANAGE_PERMISSION),
    status: now?.kind === 'ok' ? storeStatusOf(now.body) : null,
    canClose: !beforeApproval && session.permissionKeys.includes(STORE_STATUS_MANAGE_PERMISSION),
    beforeApproval,
  };
}

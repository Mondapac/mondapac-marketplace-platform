import 'server-only';
import type { LastChangedValue } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import {
  ORDER_ALERTS_DEVICE_PERMISSION,
  ORDER_ALERTS_EDIT_PERMISSION,
  ORDER_ALERTS_HISTORY_PATH,
  ORDER_ALERTS_PATH,
  orderAlertsOf,
  type OrderAlertsView,
} from '../order-alerts/types.ts';
import { PUSH_PATH, pushViewOf, type PushView } from '../push/types.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type OrderAlertsPage =
  | {
      readonly kind: 'ok';
      readonly session: SellerSession;
      readonly view: OrderAlertsView;
      readonly lastChanged: LastChangedValue | null;
      readonly canEdit: boolean;
      readonly hearsOrders: boolean;
      readonly push: PushView | null;
    }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  /** `session` is set when only the settings failed to load: the page then keeps its shell. */
  | { readonly kind: 'unavailable'; readonly session?: SellerSession };

/** The session and the shop's order alerts for the Order alerts settings page. */
export async function loadOrderAlertsPage(): Promise<OrderAlertsPage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  const canEdit = session.permissionKeys.includes(ORDER_ALERTS_EDIT_PERMISSION);
  const hearsOrders = session.permissionKeys.includes(ORDER_ALERTS_DEVICE_PERMISSION);
  if (!canEdit && !hearsOrders) return { kind: 'no-access', session };
  const [read, history, devices] = await Promise.all([
    serverGet<unknown>(ORDER_ALERTS_PATH),
    // Only the line "Last changed by": without it the page still works.
    canEdit
      ? serverGet<{ readonly items?: readonly LastChangedValue[] }>(
          `${ORDER_ALERTS_HISTORY_PATH}?limit=1`,
        )
      : null,
    hearsOrders ? serverGet<unknown>(PUSH_PATH) : null,
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const view = read.kind === 'ok' ? orderAlertsOf(read.body) : null;
  if (view === null) return { kind: 'unavailable', session };
  const lastChanged = history?.kind === 'ok' ? (history.body.items?.[0] ?? null) : null;
  const push = devices?.kind === 'ok' ? pushViewOf(devices.body) : null;
  return { kind: 'ok', session, view, lastChanged, canEdit, hearsOrders, push };
}

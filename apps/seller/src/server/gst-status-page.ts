import 'server-only';
import { marketToday } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import {
  GST_STATUS_PATH,
  GST_STATUS_PERMISSION,
  gstStatusOf,
  type GstStatusView,
} from '../gst-status/types.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';
import { supportEmail } from './support-email.ts';

export type GstStatusPage =
  | {
      readonly kind: 'ok';
      readonly session: SellerSession;
      readonly view: GstStatusView;
      readonly today: string;
      readonly supportEmail: string;
    }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  /** `session` is set when only the status failed to load: the page then keeps its shell. */
  | { readonly kind: 'unavailable'; readonly session?: SellerSession };

/** The session, the store's GST status and the owner's newest report for the GST status page. */
export async function loadGstStatusPage(): Promise<GstStatusPage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  // Before the approval the answer is part of the application (the account setup).
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  if (!session.permissionKeys.includes(GST_STATUS_PERMISSION))
    return { kind: 'no-access', session };
  const [read, email] = await Promise.all([serverGet<unknown>(GST_STATUS_PATH), supportEmail()]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const view = read.kind === 'ok' ? gstStatusOf(read.body) : null;
  if (view === null) return { kind: 'unavailable', session };
  return { kind: 'ok', session, view, today: marketToday(view.zone), supportEmail: email };
}

import 'server-only';
import type { CommissionInvoice } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import type { ListPaging, OwnPayoutDetail } from '../earnings/payout-types.ts';
import { EARNINGS_VIEW_PERMISSION } from '../earnings/types.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type PayoutDetailPage =
  | {
      readonly kind: 'ok';
      readonly session: SellerSession;
      readonly payout: OwnPayoutDetail;
      readonly paging: ListPaging;
      /** Mondapac's tax invoice for the commission of this payout can be opened. */
      readonly hasInvoice: boolean;
    }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  | { readonly kind: 'not-found'; readonly session: SellerSession }
  | { readonly kind: 'unavailable'; readonly session: SellerSession }
  | { readonly kind: 'no-session' };

const invoicePath = (payoutId: string) => `commission-payouts/seller/payouts/${payoutId}/invoice`;

/** The session, one of the seller's own payouts and how its list of orders pages. */
export async function loadPayoutDetailPage(payoutId: string): Promise<PayoutDetailPage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'no-session' };
  const { session } = gate;
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  if (!session.permissionKeys.includes(EARNINGS_VIEW_PERMISSION)) {
    return { kind: 'no-access', session };
  }
  const [payout, setting, invoice] = await Promise.all([
    serverGet<OwnPayoutDetail>(`commission-payouts/seller/payouts/${payoutId}`),
    serverGet<{ readonly listPaging: string }>('settings/seller/list-paging'),
    serverGet<CommissionInvoice>(invoicePath(payoutId)),
  ]);
  if (payout.kind === 'signed-out') redirect('/session-ended');
  if (payout.kind === 'forbidden') return { kind: 'no-access', session };
  // Another store's payout and one that was cancelled before it was sent answer the same.
  if (payout.kind === 'not-found') return { kind: 'not-found', session };
  if (payout.kind !== 'ok') return { kind: 'unavailable', session };
  return {
    kind: 'ok',
    session,
    payout: payout.body,
    paging: setting.kind === 'ok' && setting.body.listPaging === 'pages' ? 'pages' : 'prev-next',
    // An extra: when it cannot be read the payout still shows.
    hasInvoice: invoice.kind === 'ok',
  };
}

export type CommissionInvoicePage =
  | { readonly kind: 'ok'; readonly invoice: CommissionInvoice }
  | { readonly kind: 'no-access' | 'none' | 'unavailable' };

/** The commission invoice of one of the seller's own payouts; another store's payout answers `none`. */
export async function loadCommissionInvoicePage(payoutId: string): Promise<CommissionInvoicePage> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  if (!session.permissionKeys.includes(EARNINGS_VIEW_PERMISSION)) return { kind: 'no-access' };
  const read = await serverGet<CommissionInvoice>(invoicePath(payoutId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return { kind: 'no-access' };
  if (read.kind === 'not-found') return { kind: 'none' };
  return read.kind === 'ok' ? { kind: 'ok', invoice: read.body } : { kind: 'unavailable' };
}

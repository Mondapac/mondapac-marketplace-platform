import 'server-only';
import {
  DISPUTE_REASONS,
  type DisputeReason,
  type OwnDispute,
  type OwnDisputes,
} from '../disputes/types.ts';
import { serverGet } from './server-fetch.ts';
import { supportEmail } from './support-email.ts';

/** A category the panel has no words for (a newer API) is Other, never shown raw. */
const reasonOf = (category: string | null | undefined): DisputeReason | null =>
  category === null || category === undefined
    ? null
    : (DISPUTE_REASONS.find((known) => known === category) ?? 'other');

/**
 * The seller's disputed orders. A notice is never worth failing a page for: an answer that is not
 * ok reads as no notices (the money rules are enforced by the API, not by this banner). Only the
 * fields named here go on to the browser.
 */
export async function loadOwnDisputes(): Promise<readonly OwnDispute[]> {
  const result = await serverGet<OwnDisputes>('commission-payouts/seller/disputes');
  if (result.kind !== 'ok') return [];
  const disputes = result.body.disputes as OwnDisputes['disputes'] | undefined;
  const now = Date.now();
  return (disputes ?? []).map((dispute) => {
    const sellerDeadline = dispute.sellerDeadline ?? null;
    return {
      sellerOrderId: dispute.sellerOrderId,
      orderId: dispute.orderId,
      since: dispute.since,
      open: dispute.open,
      recoveredAmount: dispute.recoveredAmount,
      reasonCategory: reasonOf(dispute.reasonCategory),
      sellerDeadline,
      deadlinePassed: sellerDeadline !== null && Date.parse(sellerDeadline) < now,
    };
  });
}

/** Where "Contact us" on an open dispute writes to; empty, and not read, when none is open. */
export async function disputeSupportEmail(disputes: readonly OwnDispute[]): Promise<string> {
  return disputes.some((dispute) => dispute.open) ? supportEmail() : '';
}

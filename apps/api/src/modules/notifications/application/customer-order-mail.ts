// The order emails to the customer (Phase 6 package 1, owner decision Q10): which one is sent and the
// values it gets. Their texts are typed parts in platform/mail/texts/parts/order-mails.ts. Every
// value is HTML-escaped by the layout, and text a person entered is flattened to one line first. The
// label of the first mail is "Order confirmation", never "Tax invoice", and it ends with "This is not a
// tax invoice." (the tax adviser's answer of 26 Dec 2026).
import type { Money } from '@mondapac/shared-kernel';
import type { FollowedTexts } from '../../../platform/mail/texts/compose-mail';
import type { TypedMailId } from '../../../platform/mail/texts/mail-registry';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import { httpsLink, lineText, mailAmount, plainLine, type MailLine } from '../domain/order-mail';
import { renderMail, type TypedMail } from './typed-mail';

interface OrderMailInput {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  /** The order's page, which needs sign-in. */
  readonly orderUrl: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: FollowedTexts | undefined;
  /** The texts an admin put in force (`MAIL_TEXTS`). */
  readonly edited: EditedMailTexts;
}

interface RefundMailInput extends OrderMailInput {
  readonly amount: Money;
  /** The Market's locale: how the amount is written. */
  readonly locale?: string;
}

const orderValues = (input: OrderMailInput) => ({
  reference: input.reference,
  orderUrl: input.orderUrl,
});

const refundValues = (input: RefundMailInput) => ({
  ...orderValues(input),
  amount: mailAmount(input.amount, input.locale ?? 'en'),
});

/** The customer's "Order confirmation": the reference, the lines and a link that needs sign-in. */
export function orderConfirmationMail(
  input: OrderMailInput & {
    readonly lines: readonly MailLine[];
    /**
     * What the buyer is told about the seller's answer: `accepted` (every part was accepted at
     * payment), `awaiting` (a seller still has to accept) or absent (the plain confirmation).
     */
    readonly acceptance?: 'accepted' | 'awaiting';
  },
): TypedMail {
  return renderMail(
    input.acceptance === undefined
      ? 'notifications.order-confirmation'
      : `notifications.order-confirmation-${input.acceptance}`,
    { ...orderValues(input), items: input.lines.map(lineText).join('\n') },
    input.translated,
    input.edited,
  );
}

/** The customer's "Shipped": the carrier, the tracking number when there is one, and the order link. */
export function orderShippedMail(
  input: OrderMailInput & {
    readonly carrier: string;
    readonly trackingRef: string | null;
    /** The fleet's tracking page; used only if it is a plain https URL ({@link httpsLink}). */
    readonly trackingUrl?: string | null;
  },
): TypedMail {
  const link = httpsLink(input.trackingUrl);
  return renderMail(
    'notifications.order-shipped',
    {
      ...orderValues(input),
      carrier: plainLine(input.carrier),
      ...(input.trackingRef === null ? {} : { trackingNumber: plainLine(input.trackingRef) }),
      ...(link === null ? {} : { trackingUrl: link }),
    },
    input.translated,
    input.edited,
  );
}

/**
 * The customer's "Part of your order is unavailable" (decision 6): the reference, how many units
 * were not supplied, what went back, and the order link. No product, seller or card data.
 */
export function itemUnavailableRefundMail(
  input: RefundMailInput & { readonly units: number },
): TypedMail {
  return renderMail(
    'notifications.item-unavailable-refund',
    { ...refundValues(input), units: String(input.units) },
    input.translated,
    input.edited,
  );
}

/** The customer's "Ready for pickup": the reference and the order link; never the pickup code. */
export function orderReadyPickupMail(
  input: OrderMailInput & {
    /** Until when to collect it, as the buyer reads it; null leaves the sentence out. */
    readonly collectBy: string | null;
  },
): TypedMail {
  return renderMail(
    'notifications.order-ready-pickup',
    {
      ...orderValues(input),
      ...(input.collectBy === null ? {} : { collectBy: input.collectBy }),
    },
    input.translated,
    input.edited,
  );
}

/** The customer's "A seller accepted your order": the reference and the order link. */
export function orderAcceptedMail(input: OrderMailInput): TypedMail {
  return renderMail(
    'notifications.order-accepted',
    orderValues(input),
    input.translated,
    input.edited,
  );
}

/** The customer's "Your order is ready" for an order that is delivered (not collected). */
export function orderReadyMail(input: OrderMailInput): TypedMail {
  return renderMail(
    'notifications.order-ready',
    orderValues(input),
    input.translated,
    input.edited,
  );
}

const REASON_WORDS: Readonly<Record<string, string>> = {
  'not-received': 'the order was not received',
  damaged: 'an item was damaged',
  'wrong-item': 'the wrong item was sent',
  'not-as-described': 'an item was not as described',
  'seller-cancelled': 'the seller cancelled',
  other: 'a refund was agreed',
};

/** The refund reasons of a part cancelled in the seller accept flow, and the mail each one gets. */
const PART_CANCEL_MAILS: Readonly<Record<string, TypedMailId>> = {
  'seller-rejected': 'notifications.part-rejected',
  'acceptance-expired': 'notifications.part-expired',
  'not-ready-in-time': 'notifications.part-not-ready',
  // Part B2: a ready pickup the buyer did not collect in time.
  'not-collected': 'notifications.part-not-collected',
  'customer-cancelled': 'notifications.part-cancelled-by-customer',
};

/** The customer's "Your refund" after an admin refund Stripe confirmed. */
export function orderRefundedMail(input: RefundMailInput & { readonly reason: string }): TypedMail {
  // A part cancelled in the seller accept flow has a mail of its own: who ended it, in full.
  const partMail = PART_CANCEL_MAILS[input.reason];
  if (partMail !== undefined)
    return renderMail(partMail, refundValues(input), input.translated, input.edited);
  return renderMail(
    'notifications.order-refunded',
    { ...refundValues(input), reason: REASON_WORDS[input.reason] ?? REASON_WORDS['other']! },
    input.translated,
    input.edited,
  );
}

/** The customer's "Your order was cancelled": an admin cancelled and refunded it in full. */
export function orderCancelledMail(input: RefundMailInput): TypedMail {
  return renderMail(
    'notifications.order-cancelled',
    refundValues(input),
    input.translated,
    input.edited,
  );
}

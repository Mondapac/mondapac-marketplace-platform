// The texts of the order emails (Phase 6 package 1, owner decision Q10). The texts are plain; the
// mail transport lays them out by the email standard and HTML-escapes every value it puts in the
// HTML part, so user-entered text (product names) cannot become markup. A name is still flattened to one line without control or format characters, so it cannot break
// the layout of the message. The texts live in `message-templates.ts`. The label of the customer
// mail is "Order confirmation", never "Tax invoice" (the tax adviser has not confirmed the wording).

import { minorUnitExponent, numberLocale } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import {
  renderTemplate,
  type MessageFamily,
  type TemplateId,
  type TranslatedTexts,
} from './message-templates';

export interface MailLine {
  /** The product name as the seller entered it, or null when catalog has none. */
  readonly name: string | null;
  readonly quantity: number;
}

export interface ComposedMail {
  readonly subject: string;
  readonly text: string;
  /** The email standard's family of the mail (section 3). */
  readonly family: MessageFamily;
}

const FALLBACK_NAME = 'Item';
const MAX_NAME = 120;

/** One line of plain text from seller-entered text: no control or format characters. */
export function plainLine(value: string | null): string {
  const flat = (value ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length === 0) return FALLBACK_NAME;
  return flat.length > MAX_NAME ? `${flat.slice(0, MAX_NAME - 1)}…` : flat;
}

const lineText = (line: MailLine): string => `- ${plainLine(line.name)} x ${line.quantity}`;

/** The customer's "Order confirmation": the reference, the lines and a link that needs sign-in. */
export function orderConfirmationMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly lines: readonly MailLine[];
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
  /**
   * What the buyer is told about the seller's answer: `accepted` (every part was accepted at
   * payment), `awaiting` (a seller still has to accept) or absent (the plain confirmation).
   */
  readonly acceptance?: 'accepted' | 'awaiting';
}): ComposedMail {
  const template =
    input.acceptance === 'accepted'
      ? 'order-confirmation-accepted'
      : input.acceptance === 'awaiting'
        ? 'order-confirmation-awaiting'
        : 'order-confirmation';
  const { subject, text, family } = renderTemplate(
    template,
    input.locale ?? 'en',
    {
      reference: input.reference,
      items: input.lines.map(lineText).join('\n'),
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

/** The seller's "New order": the reference and the seller's own lines. No customer data. */
export function sellerNewOrderMail(input: {
  /** The seller order's reference (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly lines: readonly MailLine[];
  readonly locale?: string;
}): ComposedMail {
  const { subject, text, family } = renderTemplate('seller-new-order', input.locale ?? 'en', {
    reference: input.reference,
    items: input.lines.map(lineText).join('\n'),
  });
  return { subject, text, family };
}

/**
 * A link as it may go into a mail: an absolute `https` URL with no credentials, no space or
 * control character and at most 500 characters, re-serialised; anything else is null. A mail is
 * plain text, so the link is inert; the scheme check keeps `javascript:` and `http:` out anyway.
 */
export function httpsLink(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
    const text = url.toString();
    return [...text].some((c) => c <= ' ' || c === '\u007f') ? null : text;
  } catch {
    return null;
  }
}

/** The seller's "Payment dispute" notice: the order reference only. No reason, amount or buyer data. */
export function sellerOrderDisputedMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly locale?: string;
}): ComposedMail {
  const { subject, text, family } = renderTemplate('seller-order-disputed', input.locale ?? 'en', {
    reference: input.reference,
  });
  return { subject, text, family };
}

/** The customer's "Shipped": the carrier, the tracking number when there is one, and the order link. */
export function orderShippedMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly carrier: string;
  readonly trackingRef: string | null;
  /** The fleet's tracking page; used only if it is a plain https URL ({@link httpsLink}). */
  readonly trackingUrl?: string | null;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const link = httpsLink(input.trackingUrl);
  const { subject, text, family } = renderTemplate(
    'order-shipped',
    input.locale ?? 'en',
    {
      reference: input.reference,
      carrier: plainLine(input.carrier),
      tracking:
        (input.trackingRef === null ? '' : `\nTracking number: ${plainLine(input.trackingRef)}`) +
        (link === null ? '' : `\nTrack your delivery: ${link}`),
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

/**
 * An amount as the mail shows it: 1,234,567.50 in every language, with the short currency sign of the
 * Market's own locale (e.g. "$15.00" or "¥1,500"). The minor units stay a bigint: the major amount is
 * built as an exact decimal string, never a float.
 */
export function mailAmount(amount: Money, locale: string): string {
  const exponent = minorUnitExponent(amount.currency);
  const negative = amount.amount < 0n;
  const digits = (negative ? -amount.amount : amount.amount).toString().padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const major =
    (negative ? '-' : '') + (exponent === 0 ? whole : `${whole}.${digits.slice(-exponent)}`);
  try {
    return new Intl.NumberFormat(numberLocale(locale), {
      style: 'currency',
      currency: amount.currency,
      minimumFractionDigits: exponent,
      maximumFractionDigits: exponent,
      // An exact decimal string is a valid input (ECMA-402 Intl.NumberFormat v3).
    }).format(major as unknown as number);
  } catch {
    return `${amount.currency} ${major}`;
  }
}

/**
 * The customer's "Part of your order is unavailable" (decision 6): the reference, how many units
 * were not supplied, what went back, and the order link. No product, seller or card data.
 */
export function itemUnavailableRefundMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly units: number;
  readonly amount: Money;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const locale = input.locale ?? 'en';
  const { subject, text, family } = renderTemplate(
    'item-unavailable-refund',
    locale,
    {
      reference: input.reference,
      units: String(input.units),
      amount: mailAmount(input.amount, locale),
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

/** The customer's "Ready for pickup": the reference and the order link; never the pickup code. */
export function orderReadyPickupMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const { subject, text, family } = renderTemplate(
    'order-ready-pickup',
    input.locale ?? 'en',
    {
      reference: input.reference,
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

/** The customer's "A seller accepted your order": the reference and the order link. */
export function orderAcceptedMail(input: {
  readonly reference: string;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const { subject, text, family } = renderTemplate(
    'order-accepted',
    input.locale ?? 'en',
    {
      reference: input.reference,
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

/** The customer's "Your order is ready" for an order that is delivered (not collected). */
export function orderReadyMail(input: {
  readonly reference: string;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const { subject, text, family } = renderTemplate(
    'order-ready',
    input.locale ?? 'en',
    {
      reference: input.reference,
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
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
const PART_CANCEL_TEMPLATES: Readonly<Record<string, TemplateId>> = {
  'seller-rejected': 'part-rejected',
  'acceptance-expired': 'part-expired',
  'not-ready-in-time': 'part-not-ready',
  // Part B2: a ready pickup the buyer did not collect in time.
  'not-collected': 'part-not-collected',
  'customer-cancelled': 'part-cancelled-by-customer',
};

/** The customer's "Your refund" after an admin refund Stripe confirmed. */
export function orderRefundedMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly reason: string;
  readonly amount: Money;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const locale = input.locale ?? 'en';
  // A part cancelled in the seller accept flow has a mail of its own: who ended it, in full.
  const partTemplate = PART_CANCEL_TEMPLATES[input.reason];
  if (partTemplate !== undefined) {
    const { subject, text, family } = renderTemplate(
      partTemplate,
      locale,
      {
        reference: input.reference,
        amount: mailAmount(input.amount, locale),
        orderUrl: input.orderUrl,
      },
      input.translated,
    );
    return { subject, text, family };
  }
  const { subject, text, family } = renderTemplate(
    'order-refunded',
    locale,
    {
      reference: input.reference,
      reason: REASON_WORDS[input.reason] ?? REASON_WORDS['other']!,
      amount: mailAmount(input.amount, locale),
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

/** The customer's "Your order was cancelled": an admin cancelled and refunded it in full. */
export function orderCancelledMail(input: {
  /** The order's reference as people see it (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly amount: Money;
  readonly orderUrl: string;
  readonly locale?: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): ComposedMail {
  const locale = input.locale ?? 'en';
  const { subject, text, family } = renderTemplate(
    'order-cancelled',
    locale,
    {
      reference: input.reference,
      amount: mailAmount(input.amount, locale),
      orderUrl: input.orderUrl,
    },
    input.translated,
  );
  return { subject, text, family };
}

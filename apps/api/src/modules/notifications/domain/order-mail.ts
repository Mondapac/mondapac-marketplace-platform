// The order emails of the seller and the helpers of all order emails (Phase 6 package 1, owner decision
// Q10). The customer's mails are composed in application/customer-order-mail.ts. The texts are plain; the
// mail transport lays them out by the email standard and HTML-escapes every value it puts in the
// HTML part, so user-entered text (product names) cannot become markup. A name is still flattened to one line without control or format characters, so it cannot break
// the layout of the message. The texts live in `message-templates.ts`.

import { minorUnitExponent, numberLocale } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import { renderTemplate, type MessageFamily } from './message-templates';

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

/** One product of an order in the items list of a mail: `- <name> x <quantity>`. */
export const lineText = (line: MailLine): string => `- ${plainLine(line.name)} x ${line.quantity}`;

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

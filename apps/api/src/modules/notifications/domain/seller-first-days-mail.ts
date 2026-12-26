// The two mails of a seller's first days after the approval (seller sign-up PR 3.4): the first
// product is live, and one reminder when there is no product after a week. English only (sellers get
// English, john 11 Nov). The texts live in `message-templates.ts`.
import { renderTemplate, type RenderedMessage } from './message-templates';
import { plainLine } from './order-mail';

/** One of the two mails, with its name in the registry of all mails. */
export interface SellerFirstDaysMail extends RenderedMessage {
  readonly mail: 'notifications.seller-first-product-live' | 'notifications.seller-no-product-yet';
}

export function firstProductLiveMail(input: {
  /** The product's name as the seller wrote it; null leaves its line out. */
  readonly productName: string | null;
  readonly panelUrl: string;
  readonly locale: string;
}): SellerFirstDaysMail {
  const rendered = renderTemplate('seller-first-product-live', input.locale, {
    product: input.productName === null ? '' : `\n\nProduct: ${plainLine(input.productName)}`,
    panelUrl: input.panelUrl,
  });
  return { mail: 'notifications.seller-first-product-live', ...rendered };
}

export function noProductYetMail(input: {
  readonly panelUrl: string;
  readonly locale: string;
}): SellerFirstDaysMail {
  const rendered = renderTemplate('seller-no-product-yet', input.locale, {
    panelUrl: input.panelUrl,
  });
  return { mail: 'notifications.seller-no-product-yet', ...rendered };
}

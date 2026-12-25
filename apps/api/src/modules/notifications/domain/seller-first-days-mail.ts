// The two mails of a seller's first days after the approval (seller sign-up PR 3.4): the first
// product is live, and one reminder when there is no product after a week. English only (sellers get
// English, john 11 Nov). The texts live in `message-templates.ts`.
import { renderTemplate, type RenderedMessage } from './message-templates';
import { plainLine } from './order-mail';

export function firstProductLiveMail(input: {
  /** The product's name as the seller wrote it; null leaves its line out. */
  readonly productName: string | null;
  readonly panelUrl: string;
  readonly locale: string;
}): RenderedMessage {
  return renderTemplate('seller-first-product-live', input.locale, {
    product: input.productName === null ? '' : `\n\nProduct: ${plainLine(input.productName)}`,
    panelUrl: input.panelUrl,
  });
}

export function noProductYetMail(input: {
  readonly panelUrl: string;
  /** Null leaves the line about help out. */
  readonly supportEmail: string | null;
  readonly locale: string;
}): RenderedMessage {
  return renderTemplate('seller-no-product-yet', input.locale, {
    support:
      input.supportEmail === null ? '' : `\n\nIf you need help, email us at ${input.supportEmail}.`,
    panelUrl: input.panelUrl,
  });
}

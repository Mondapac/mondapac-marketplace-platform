import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import { lineText, plainLine, type MailLine } from '../domain/order-mail';

// The mails of this module to a seller's Owner (docs/modules/notifications/mail-texts.md): each function
// gives the values of one mail; its words are in platform/mail/texts/english-parts/notification-mails.ts, or
// are the ones an admin put in force (`edited`). English only (sellers get English, john 11 Nov); no markup.

/** "New order": the reference and the seller's own lines. No customer data. */
export const sellerNewOrderMail = (
  facts: {
    /** The seller order's reference (`MP-7K3D-9QXA-2`). */
    readonly reference: string;
    readonly lines: readonly MailLine[];
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'notifications.seller-new-order',
    null,
    { reference: facts.reference, items: facts.lines.map(lineText).join('\n') },
    edited,
  );

/** "Payment dispute": the order reference only. No reason, amount or buyer data. */
export const sellerOrderDisputedMail = (
  facts: {
    /** The order's reference as people see it (`MP-7K3D-9QXA`). */
    readonly reference: string;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail('notifications.seller-order-disputed', null, { reference: facts.reference }, edited);

/** The first product after the approval is on sale (seller sign-up PR 3.4). */
export const firstProductLiveMail = (
  facts: {
    /** The product's name as the seller wrote it; null leaves its line out. */
    readonly productName: string | null;
    readonly panelUrl: string;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'notifications.seller-first-product-live',
    null,
    {
      product: facts.productName === null ? '' : plainLine(facts.productName),
      signInPage: facts.panelUrl,
    },
    edited,
  );

/** The one reminder when there is no product a week after the approval (seller sign-up PR 3.4). */
export const noProductYetMail = (
  facts: { readonly panelUrl: string },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail('notifications.seller-no-product-yet', null, { signInPage: facts.panelUrl }, edited);

/** The seller's payout account changed or was closed (condition HP-2). It says nothing of the change itself. */
export const payoutAccountChangedMail = (
  facts: { readonly panelUrl: string },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'notifications.seller-payout-account-changed',
    null,
    { signInPage: facts.panelUrl },
    edited,
  );

/** An admin asked the seller to finish the payout account (accounting 2.2). It names no detail of it. */
export const payoutAccountReminderMail = (
  facts: { readonly panelUrl: string },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'notifications.seller-payout-account-reminder',
    null,
    { signInPage: facts.panelUrl },
    edited,
  );

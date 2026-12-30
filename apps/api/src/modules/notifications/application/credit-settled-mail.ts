import { money } from '@mondapac/shared-kernel';
import type { FollowedTexts } from '../../../platform/mail/texts/compose-mail';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type { SettledCreditView, TakenBackCreditView } from '../../wallet';
import { mailAmount } from '../domain/order-mail';
import { renderMail, type TypedMail } from './typed-mail';

/**
 * The mail that tells a customer what became of the credit that was settled before their account is
 * deleted. It names amounts only: never the payment's reference, the ticket or the admin. The texts
 * are in platform/mail/texts/parts/credit-mails.ts.
 */
export function creditSettledMail(input: {
  readonly settled: Pick<SettledCreditView, 'promo' | 'refund' | 'refundOutcome'>;
  readonly locale: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: FollowedTexts | undefined;
  /** The texts an admin put in force (`MAIL_TEXTS`). */
  readonly edited: EditedMailTexts;
}): TypedMail {
  const { promo, refund, refundOutcome } = input.settled;
  const currency = (promo ?? refund)?.currency;
  if (currency === undefined) throw new Error('credit-settled mail: nothing was settled');
  // An empty value leaves its line out of the mail.
  const refundText = refund === null ? '' : mailAmount(refund, input.locale);
  return renderMail(
    'notifications.credit-settled',
    {
      promo: promo === null ? '' : mailAmount(promo, input.locale),
      'paid-back': refundOutcome === 'paid-back' ? refundText : '',
      'given-up': refundOutcome === 'given-up' ? refundText : '',
      // A settlement always empties the wallet.
      left: mailAmount(money(0n, currency), input.locale),
    },
    input.translated,
    input.edited,
  );
}

/**
 * The mail that tells a customer that an admin took store credit back, a mistake or after misuse. It names
 * what was taken and what is left now: never the reason, the ticket or the admin.
 */
export function creditTakenBackMail(input: {
  readonly takenBack: Pick<TakenBackCreditView, 'amount' | 'available'>;
  readonly locale: string;
  readonly translated?: FollowedTexts | undefined;
  readonly edited: EditedMailTexts;
}): TypedMail {
  return renderMail(
    'notifications.credit-taken-back',
    {
      'taken-back': mailAmount(input.takenBack.amount, input.locale),
      left: mailAmount(input.takenBack.available, input.locale),
    },
    input.translated,
    input.edited,
  );
}

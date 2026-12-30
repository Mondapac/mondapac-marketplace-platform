// The mails about store credit that was settled or taken back, as typed parts. Data only: this file may import types and
// nothing else (mail-parts.ts says why). A text here changes only with the owner's OK.
import type { MailTexts, ValuePart } from '../mail-parts';

/** A line with an amount. */
const fact = (id: string, text: string): ValuePart => ({
  id,
  type: 'fact',
  name: text,
  text,
  value: id,
  lock: 'data',
});
/** A line that stands only when it has an amount. */
const amount = (id: string, text: string): ValuePart => ({ ...fact(id, text), optional: true });

export const MAIL_PARTS = {
  'notifications.credit-settled': {
    family: 'account',
    parts: [
      {
        id: 'subject',
        type: 'subject',
        name: 'Subject',
        text: 'Your store credit was settled',
        lock: 'safety',
      },
      {
        id: 'heading',
        type: 'heading',
        name: 'Heading',
        text: 'Your store credit was settled',
        lock: 'safety',
      },
      {
        id: 'opening',
        type: 'paragraph',
        name: 'What happened',
        text: 'We settled all the store credit in your Mondapac account, as agreed with our support team.',
        lock: 'safety',
      },
      amount('promo', 'Promotional credit given up'),
      amount('paid-back', 'Paid back to you'),
      amount('given-up', 'Credit from refunds given up'),
      amount('left', 'Your store credit now'),
      {
        id: 'not-agreed',
        type: 'security',
        name: 'If the customer did not agree',
        text: 'If you did not agree to this, contact us right away. Our support address is at the end of this email.',
        lock: 'safety',
      },
    ],
    samples: {
      promo: '$5.00',
      'paid-back': '$12.00',
      'given-up': '',
      left: '$0.00',
    },
  },
  'notifications.credit-taken-back': {
    family: 'account',
    parts: [
      {
        id: 'subject',
        type: 'subject',
        name: 'Subject',
        text: 'We took back store credit from your account',
        lock: 'safety',
      },
      {
        id: 'heading',
        type: 'heading',
        name: 'Heading',
        text: 'We took back store credit from your account',
        lock: 'safety',
      },
      {
        id: 'opening',
        type: 'paragraph',
        name: 'What happened',
        text: 'We took back store credit from your Mondapac account because it was given by mistake or against our terms.',
        lock: 'safety',
      },
      fact('taken-back', 'Taken back'),
      fact('left', 'Your store credit now'),
      {
        id: 'look-again',
        type: 'security',
        name: 'If the customer does not agree',
        text: 'If you think this is wrong, contact us and a person will look at it again. Our support address is at the end of this email.',
        lock: 'safety',
      },
    ],
    samples: { 'taken-back': '$5.00', left: '$0.00' },
  },
} as const satisfies Readonly<Record<string, MailTexts>>;

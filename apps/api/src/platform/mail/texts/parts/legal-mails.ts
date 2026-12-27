import type { MailTexts } from '../mail-parts';

// The mails to a customer about the platform's legal pages.

export const MAIL_PARTS = {
  'notifications.terms-change': {
    family: 'account',
    parts: [
      {
        id: 'subject',
        type: 'subject',
        name: 'Subject',
        text: 'Mondapac has new Terms of use',
        lock: null,
      },
      {
        id: 'heading',
        type: 'heading',
        name: 'Heading',
        text: 'We have new Terms of use',
        lock: null,
      },
      {
        id: 'opening',
        type: 'paragraph',
        name: 'What changes and when',
        text: 'We have published a new version of our Terms of use. It applies from {day}.',
        lock: 'condition',
        slots: { allowed: ['day'], required: ['day'] },
      },
      {
        id: 'nothing-to-do',
        type: 'paragraph',
        name: 'What it means for the buyer',
        text: "You don't need to do anything. Orders you placed before we published it are not affected. Any order you place from now on is under the new version.",
        lock: 'condition',
      },
      {
        id: 'not-agreed',
        type: 'info',
        name: 'If the buyer does not agree',
        text: "If you don't agree with the new version, you can delete your account before that day.",
        lock: 'condition',
      },
      {
        id: 'button',
        type: 'button',
        name: 'Button',
        text: 'Read the Terms of use',
        value: 'termsUrl',
        lock: null,
      },
    ],
    samples: { day: '26 February 2027', termsUrl: 'https://www.mondapac.com.au/terms' },
  },
} as const satisfies Readonly<Record<string, MailTexts>>;

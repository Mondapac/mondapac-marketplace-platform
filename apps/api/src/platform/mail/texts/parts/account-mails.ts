// The customer's account and sign-in mails as typed parts (email texts plan PR 1.2). Data only: this
// file may import types and nothing else (mail-parts.ts says why). A text here is what a customer reads:
// it changes only with the owner's OK. Each part's translation key is `<mail id>.<part id>`, or its own
// `key` when several mails say the same.
//
// What may be edited (owner decision, design v3): these mails can lock a customer out or be copied by a
// swindler, so only a sentence that explains something is open. Locked are what happened, what to
// do with the link or code, how long it works, "if this wasn't you" and, in the mails about security,
// the subject, the heading and the button. The two codes have no sentence that is open.
import type { MailPart, MailTexts, TextPart, ValuePart } from '../mail-parts';

const subject = (text: string): TextPart => ({
  id: 'subject',
  type: 'subject',
  name: 'Subject',
  text,
  lock: 'safety',
});
const heading = (text: string): TextPart => ({
  id: 'heading',
  type: 'heading',
  name: 'Heading',
  text,
  lock: 'safety',
});
const open = (part: TextPart): TextPart => ({ ...part, lock: null });

type Slots = readonly string[];
const slotsOf = (slots: Slots) =>
  slots.length === 0 ? {} : { slots: { allowed: slots, required: slots } };

/** A locked sentence: what happened, what to do, how long it works. */
const fixed = (id: string, name: string, text: string, ...slots: Slots): TextPart => ({
  id,
  type: 'paragraph',
  name,
  text,
  lock: 'safety',
  ...slotsOf(slots),
});
/** A sentence that explains: the only kind that may be edited. */
const explanation = (id: string, text: string): TextPart => ({
  id,
  type: 'paragraph',
  name: 'Explanation',
  text,
  lock: null,
});
/** Goes on in the paragraph of the part before it. */
const beside = (part: TextPart): TextPart => ({ ...part, gap: 'space' });

/** The link. Its label is locked: a wrong one would make somebody confirm what they do not want. */
const button = (text: string): ValuePart => ({
  id: 'action',
  type: 'button',
  name: 'Button',
  text,
  value: 'url',
  inline: true,
  lock: 'safety',
});

const accountLine: TextPart = {
  id: 'account-line',
  key: 'identity.mail.common.account-line.customer',
  type: 'small-print',
  name: 'Which account',
  text: 'This email is about your customer account. A seller account with the same email is separate.',
  lock: 'shared',
};
const ignore: TextPart = {
  id: 'ignore',
  key: 'identity.mail.common.ignore',
  type: 'small-print',
  name: 'If you did not ask for this',
  text: "If you didn't ask for this, you can ignore this email.",
  lock: 'safety',
};
const notYou: TextPart = {
  id: 'not-you',
  key: 'identity.mail.common.not-you',
  type: 'security',
  name: 'If this was not you',
  text: "If this wasn't you, reset your password from the sign-in page straight away.",
  lock: 'safety',
};
const contactSupport: TextPart = {
  id: 'contact-support',
  key: 'identity.mail.common.contact-support',
  type: 'security',
  name: 'If this was not you',
  text: "If this wasn't you, contact Mondapac support straight away.",
  lock: 'safety',
};
/** Only where store credit can be spent: a change of the sign-in details locks it for a while. */
const creditLocked: TextPart = {
  id: 'credit-locked',
  key: 'identity.mail.common.credit-locked',
  type: 'paragraph',
  name: 'Store credit is locked',
  text: "To keep your store credit safe, you can't pay with it for {duration} after this change.",
  lock: 'condition',
  slots: { allowed: ['duration'], required: ['duration'] },
  optional: true,
};
const footer: TextPart = {
  id: 'footer',
  key: 'identity.mail.common.footer',
  type: 'footer-line',
  name: 'Footer line',
  text: 'This is an automatic message from Mondapac. Replies are not read.',
  lock: 'shared',
};

const EXPIRY = 'The link works for {duration} and only once.';
const TIME = '5 December 2026 at 8:45:00 pm AEST';
const linkTo = (page: string) => `https://www.mondapac.com.au/account/${page}#sample`;

/** A mail with a code: the code stands in a paragraph of its own, never in the subject. */
const codeMail = (texts: { subject: string; heading: string; instruction: string }): MailTexts => ({
  family: 'security',
  parts: [
    subject(texts.subject),
    heading(texts.heading),
    {
      id: 'body',
      type: 'code',
      name: 'What to do with the code',
      text: texts.instruction,
      value: 'code',
      apart: true,
      lock: 'safety',
    },
    {
      ...fixed(
        'limits',
        'How long and where it works',
        'The code works for {duration} and only in the browser that asked for it. It was requested on {time}.',
        'duration',
        'time',
      ),
      type: 'detail',
    },
    {
      ...beside(
        fixed(
          'never-share',
          'Never share the code',
          'Never share it: Mondapac will never ask you for it.',
        ),
      ),
      type: 'security',
    },
  ],
  samples: { code: '123456', duration: '10 minutes', time: TIME },
});
const withEnd = (mail: MailTexts, ...end: readonly MailPart[]): MailTexts => ({
  ...mail,
  parts: [...mail.parts, accountLine, ...end, footer],
});

export const MAIL_PARTS = {
  'identity.mail.confirm-email.customer': {
    family: 'account',
    parts: [
      open(subject('Confirm your email for your Mondapac customer account')),
      open(heading('Confirm your email')),
      fixed(
        'body',
        'What to do, and how long the link works',
        `Open the link below and enter your password to confirm your email and sign in. ${EXPIRY}`,
        'duration',
      ),
      button('Confirm email'),
      accountLine,
      ignore,
      footer,
    ],
    samples: { url: linkTo('confirm-email'), duration: '24 hours' },
  },
  'identity.mail.existing-account.customer': {
    family: 'account',
    parts: [
      open(subject('You already have a Mondapac customer account')),
      open(heading('You already have an account')),
      fixed(
        'event',
        'What happened',
        'Someone tried to create a Mondapac customer account with this email. You already have one, so nothing was changed.',
      ),
      beside(
        explanation('help', 'If you forgot your password, you can reset it on the sign-in page.'),
      ),
      button('Sign in'),
      accountLine,
      ignore,
      footer,
    ],
    samples: { url: 'https://www.mondapac.com.au/account/sign-in' },
  },
  'identity.mail.sign-in-code.customer': withEnd(
    codeMail({
      subject: 'Your Mondapac sign-in code',
      heading: 'Your sign-in code',
      instruction: 'Enter this code on the Mondapac page where you asked for it:',
    }),
    ignore,
  ),
  // Asked for inside a signed-in session: somebody else asking is a warning, not something to ignore.
  'identity.mail.credit-confirmation-code.customer': withEnd(
    codeMail({
      subject: 'Your Mondapac confirmation code',
      heading: "Confirm it's you",
      instruction:
        'Enter this code on the Mondapac page where you asked for it, to pay with your store credit:',
    }),
    notYou,
  ),
  'identity.mail.reset-password.customer': {
    family: 'security',
    parts: [
      subject('Reset the password for your Mondapac customer account'),
      heading('Reset your password'),
      fixed(
        'instruction',
        'What to do, and how long the link works',
        `Open the link below to choose a new password. ${EXPIRY}`,
        'duration',
      ),
      beside(explanation('sessions', 'Choosing a new password signs you out everywhere.')),
      button('Choose a new password'),
      accountLine,
      ignore,
      footer,
    ],
    samples: { url: linkTo('reset-password'), duration: '1 hour' },
  },
  'identity.mail.password-changed.customer': {
    family: 'security',
    parts: [
      subject('The password for your Mondapac customer account was changed'),
      heading('Your password was changed'),
      fixed(
        'event',
        'What happened',
        'The password for your customer account was changed on {time}.',
        'time',
      ),
      beside(explanation('sessions', 'Your other open sessions have been signed out.')),
      creditLocked,
      accountLine,
      notYou,
      footer,
    ],
    samples: { time: TIME, duration: '48 hours' },
  },
  'identity.mail.confirm-email-change.customer': {
    family: 'account',
    parts: [
      subject('Confirm the new sign-in email of your Mondapac account'),
      heading('Confirm your new sign-in email'),
      fixed(
        'event',
        'What was asked, and what to do',
        "Mondapac support was asked to change the sign-in email of a customer account to this address. Nothing changes until you confirm. To confirm, open the link below and enter the account's password.",
      ),
      beside(
        explanation(
          'sessions',
          'Once confirmed, you sign in with this address and every device is signed out.',
        ),
      ),
      beside(fixed('expiry', 'How long the link works', EXPIRY, 'duration')),
      button('Confirm the new email'),
      accountLine,
      ignore,
      footer,
    ],
    samples: { url: linkTo('confirm-email-change'), duration: '24 hours' },
  },
  'identity.mail.email-change-requested.customer': {
    family: 'security',
    parts: [
      subject('A change of your Mondapac sign-in email was requested'),
      heading('A change of your sign-in email was requested'),
      fixed(
        'event',
        'What was asked',
        'On {time} our support team asked to change the sign-in email of your customer account to {address}. Nothing changes until the change is confirmed from that address with your password.',
        'time',
        'address',
      ),
      beside(explanation('until-then', 'You still sign in with this address.')),
      accountLine,
      contactSupport,
      footer,
    ],
    samples: { time: TIME, address: 's***@example.com' },
  },
  'identity.mail.email-changed.customer': {
    family: 'security',
    parts: [
      subject('Your Mondapac sign-in email was changed'),
      heading('Your sign-in email was changed'),
      fixed(
        'event',
        'What happened',
        'On {time} the sign-in email of your customer account was changed to {address}.',
        'time',
        'address',
      ),
      beside(explanation('sessions', 'Every device was signed out.')),
      beside(
        fixed('old-address', 'The old address', 'This address no longer signs in to the account.'),
      ),
      creditLocked,
      accountLine,
      contactSupport,
      footer,
    ],
    samples: { time: TIME, address: 's***@example.com', duration: '48 hours' },
  },
} as const satisfies Readonly<Record<string, MailTexts>>;

// The parts that the English mails of several modules share (email texts plan PRs 2.2 and 2.4). Data only, as the
// files beside it.
import type { MailPart, MailTexts, TextPart } from '../mail-parts';

export type Slots = NonNullable<MailPart['slots']>;

/** Slots that the text may use and must keep. */
export const kept = (...slots: readonly string[]): Slots => ({ allowed: slots, required: slots });

const slotsOf = (slots: Slots | undefined) => (slots === undefined ? {} : { slots });

export const subject = (text: string, slots?: Slots): TextPart => ({
  id: 'subject',
  type: 'subject',
  name: 'Subject',
  text,
  lock: null,
  ...slotsOf(slots),
});
export const heading = (text: string, slots?: Slots): TextPart => ({
  id: 'heading',
  type: 'heading',
  name: 'Heading',
  text,
  lock: null,
  ...slotsOf(slots),
});
export const paragraph = (id: string, name: string, text: string, slots?: Slots): TextPart => ({
  id,
  type: 'paragraph',
  name,
  text,
  lock: null,
  ...slotsOf(slots),
});
export const nextStep = (text: string, slots?: Slots): TextPart =>
  paragraph('next-step', 'What the seller can do', text, slots);

/** A decision and what it means, a promise or a limit: nobody rewords it. */
export const condition = (part: TextPart): TextPart => ({ ...part, lock: 'condition' });
/** Goes on in the paragraph of the part before it, so one of the two can be locked. */
export const beside = (part: TextPart): TextPart => ({ ...part, gap: 'space' });

/**
 * Why it was decided: the words of the admin, or the Market's label of a reason code. The line is left out
 * when there is none.
 */
export const reason: TextPart = {
  id: 'reason',
  type: 'paragraph',
  name: 'Reason for the decision',
  text: 'Reason: {reason}',
  lock: 'data',
  slots: kept('reason'),
  optional: true,
};

/** The sign-in page of the seller panel; a mail without one has no button. */
export const signInButton = (text: string): readonly MailPart[] => [
  {
    id: 'button',
    type: 'button',
    name: 'Button',
    text,
    value: 'signInPage',
    lock: null,
    optional: true,
  },
  {
    id: 'button-note',
    type: 'button-note',
    name: 'Sign-in note',
    text: 'you will be asked to sign in',
    lock: 'shared',
  },
];
export const SIGN_IN = { signInPage: 'https://seller.mondapac.com.au/sign-in' };

export const accountLine: TextPart = {
  id: 'account-line',
  type: 'small-print',
  name: 'Which account',
  text: 'This email is about your seller account. A customer account with the same email is separate.',
  lock: 'shared',
};

/**
 * The layout's own line, set as a part where the mail shows words somebody typed: without it the layout looks
 * for "reply to this email" in the whole mail, those words included.
 */
export const footerLine: TextPart = {
  id: 'footer',
  type: 'footer-line',
  name: 'Footer line',
  text: 'This is an automatic message from Mondapac. Replies are not read.',
  lock: 'shared',
};

export const account = (
  parts: readonly MailPart[],
  samples: Readonly<Record<string, string>>,
): MailTexts => ({ family: 'account', parts, samples });

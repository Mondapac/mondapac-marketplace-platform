// The mails of `sellers` about a seller's store as typed parts (email texts plan PR 2.4). Data only, as
// `parts/`. Locked are what was decided and what it allows, also in the subject and the heading, what
// happens to an application, what Write with AI does with the seller's data, and the warning to check its
// text. The subject and the heading of the receipt and of the AI mail announce no decision: they are open.
//
// The mails about an application never say which part needs a change or why (ADR-0071 decision 1.7), and
// name an answer time only in the locked part that is there when the application holds one (decision 5).
// So their paragraphs are fixed too (mail-registry.ts).
import type { MailPart, MailTexts, TextPart } from '../mail-parts';
import {
  account,
  accountLine,
  beside,
  condition,
  footerLine,
  heading,
  kept,
  nextStep,
  paragraph,
  reason,
  SIGN_IN,
  signInButton,
  subject,
} from './common';

const applicationEnd: readonly TextPart[] = [accountLine, footerLine];

const receipt = (words: {
  readonly subject: string;
  readonly heading: string;
  readonly thanks: string;
}): MailTexts =>
  account(
    [
      subject(words.subject),
      heading(words.heading),
      paragraph('opening', 'Opening text', words.thanks),
      beside(
        condition(
          paragraph(
            'review',
            'What we received, and what happens next',
            "We got your business and shop details on {submittedAt}. We'll review them and email you when there's a decision.",
            kept('submittedAt'),
          ),
        ),
      ),
      {
        ...beside(
          condition(
            paragraph(
              'answer-by',
              'By when we answer',
              "We'll answer by {answerBy}.",
              kept('answerBy'),
            ),
          ),
        ),
        optional: true,
      },
      condition(
        paragraph(
          'while-waiting',
          'What a change does while the seller waits',
          "You don't need to do anything until then. If you change your details while you wait, your submission is withdrawn and you'll need to submit again. Your details stay saved.",
        ),
      ),
      ...signInButton('View your application'),
      ...applicationEnd,
    ],
    {
      ...SIGN_IN,
      submittedAt: '25 December 2026 at 11:00 am AEST',
      answerBy: 'Wednesday 30 December (AEST)',
    },
  );

/** "Main activity: Grocery": the names of the Market's own list. */
const activities: readonly MailPart[] = [
  {
    id: 'main-activity',
    type: 'fact',
    name: 'Main activity',
    text: 'Main activity',
    value: 'mainActivity',
    lock: 'data',
  },
  {
    id: 'other-activities',
    type: 'fact',
    name: 'Other activities',
    text: 'Other activities',
    value: 'otherActivities',
    lock: 'data',
    gap: 'line',
  },
];
const activityDecision = (text: string): TextPart => ({
  ...condition(paragraph('decision', 'What was decided', text)),
  holdsNext: true,
});
const ACTIVITIES = { mainActivity: 'Grocery', otherActivities: 'Butcher, Bakery' };

/**
 * A new version of the Seller terms (lawyer's answer 10): the days a seller has and what happens after them
 * are what the terms promise, so they are locked with the subject and the heading that name them.
 */
const sellerTerms = (words: {
  readonly subject: string;
  readonly heading: string;
  readonly opening: string;
  readonly effect: string;
  readonly button: string;
  readonly namesDay?: false;
}): MailTexts => {
  const day = words.namesDay === false ? undefined : kept('lastDay');
  return account(
    [
      condition(subject(words.subject)),
      condition(heading(words.heading)),
      condition(paragraph('decision', 'What has changed', words.opening)),
      condition(
        paragraph('effect', 'What happens if the seller does not accept', words.effect, day),
      ),
      nextStep(
        'Sign in as the owner of the store, open Settings > Seller terms, read the terms and accept them.',
      ),
      ...signInButton(words.button),
      ...applicationEnd,
    ],
    {
      ...SIGN_IN,
      ...(day === undefined ? {} : { lastDay: 'Tuesday 26 January (AEST)' }),
    },
  );
};
const ORDERS_GO_ON = 'Orders you already have go on as usual, and you are still paid for them.';

export const MAIL_PARTS = {
  'sellers.changes-requested': account(
    [
      condition(subject('Your Mondapac seller application needs changes')),
      condition(heading('Your application needs changes')),
      condition(
        paragraph(
          'decision',
          'What was decided',
          "We've looked at your seller application, and we need you to change some details before we can decide.",
        ),
      ),
      nextStep('Sign in to see what to change, then submit your application again.'),
      beside(
        condition(
          paragraph(
            'saved',
            'What stays saved',
            'The details you gave us are saved, so you only need to fix what we ask for.',
          ),
        ),
      ),
      ...signInButton('See what to change'),
      ...applicationEnd,
    ],
    SIGN_IN,
  ),
  'sellers.activity-request.approved': account(
    [
      condition(subject('Your business activity change was approved')),
      condition(heading('Your business activity change was approved')),
      activityDecision(
        'Mondapac approved your request to change the business activities of your store. Your store now has:',
      ),
      ...activities,
      condition(
        paragraph(
          'allowed',
          'What the store may offer',
          'You can offer products in the departments these activities open.',
        ),
      ),
      beside(nextStep('You can see them under Store profile in your seller panel.')),
    ],
    ACTIVITIES,
  ),
  'sellers.activity-request.turned-down': account(
    [
      condition(subject('Your business activity change was not approved')),
      condition(heading('Your business activity change was not approved')),
      activityDecision(
        'Mondapac did not approve your request to change the business activities of your store. Your store keeps:',
      ),
      ...activities,
      reason,
      nextStep('You can send a new request from Store profile in your seller panel.'),
    ],
    {
      ...ACTIVITIES,
      reason: 'Please add your food business licence to your documents first.',
    },
  ),
  'sellers.ai-access-enabled': account(
    [
      subject('Write with AI is now available in your seller panel'),
      heading('Write with AI is now available in your seller panel'),
      // "That form" below is the form named here.
      condition(
        paragraph(
          'decision',
          'What was switched on, and where it is',
          'Mondapac has switched on Write with AI for your store. It is a button in the product description form that drafts a description for you.',
        ),
      ),
      {
        ...paragraph(
          'check-text',
          'The seller decides, and checks the text',
          'You stay in control. It only suggests text: you read it, change it and save it yourself, and nothing is published until you submit it. Check the text before you save it, especially any claim about certification, ingredients or allergens.',
        ),
        lock: 'safety',
      },
      condition(
        paragraph(
          'data-used',
          'What Write with AI can see',
          'It works only from the product details you enter in that form. It is not given your sales, orders, customers or payment details.',
        ),
      ),
      condition(
        paragraph(
          'optional',
          'How to have it switched off',
          'Using it is optional. If you would rather not have it, ask the Mondapac team and we will switch it off for your store.',
        ),
      ),
    ],
    {},
  ),
} as const satisfies Readonly<Record<string, MailTexts>>;

/** The mails that say something else in each of their states, by mail and state id. */
export const STATE_PARTS = {
  'sellers.application-receipt': {
    first: receipt({
      subject: 'We have your Mondapac seller application',
      heading: 'We have your application',
      thanks: 'Thank you for submitting your seller application.',
    }),
    again: receipt({
      subject: 'We have your Mondapac seller application again',
      heading: 'We have your application again',
      thanks: 'Thank you for submitting your seller application again.',
    }),
  },
  'sellers.seller-terms': {
    asked: sellerTerms({
      subject: 'Please accept the new Mondapac Seller terms',
      heading: 'Please accept the new Seller terms',
      opening: 'We have published a new version of the Seller terms, and we need you to accept it.',
      effect: 'Please accept by the end of {lastDay}.',
      button: 'Read and accept',
    }),
    'asked-stops': sellerTerms({
      subject: 'Please accept the new Mondapac Seller terms',
      heading: 'Please accept the new Seller terms',
      opening: 'We have published a new version of the Seller terms, and we need you to accept it.',
      effect: `Please accept by the end of {lastDay}. After that, buyers can't buy your products until you accept. ${ORDERS_GO_ON}`,
      button: 'Read and accept',
    }),
    'asked-while-stopped': sellerTerms({
      subject: 'The Mondapac Seller terms have changed again',
      heading: 'The Seller terms have changed again',
      opening:
        'We have published another version of the Seller terms. Your sales are still stopped, because you have not accepted the new terms.',
      effect: `Buyers can buy your products again as soon as you accept the latest version. ${ORDERS_GO_ON}`,
      button: 'Read and accept',
      namesDay: false,
    }),
    reminder: sellerTerms({
      subject: 'Reminder: please accept the new Mondapac Seller terms',
      heading: 'You have not accepted the new Seller terms yet',
      opening: 'There is a new version of the Seller terms, and we still need you to accept it.',
      effect: 'Please accept by the end of {lastDay}.',
      button: 'Read and accept',
    }),
    'reminder-stops': sellerTerms({
      subject: 'Your Mondapac sales will stop soon: accept the new Seller terms',
      heading: 'Accept the new Seller terms to keep selling',
      opening: 'There is a new version of the Seller terms, and you have not accepted it yet.',
      effect: `Please accept by the end of {lastDay}. After that, buyers can't buy your products until you accept. ${ORDERS_GO_ON}`,
      button: 'Read and accept',
    }),
    stopped: sellerTerms({
      subject: 'Your Mondapac sales have stopped',
      heading: 'Your sales have stopped',
      opening:
        "Buyers can't buy your products now, because you did not accept the new Seller terms in time.",
      effect: `Your sales start again as soon as you accept. ${ORDERS_GO_ON}`,
      button: 'Read and accept',
      namesDay: false,
    }),
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, MailTexts>>>>;

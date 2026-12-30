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

/** The words of the notice in the seller panel (`buying.warning`), which say the same. */
const taxDifference = (meanwhile: string): MailTexts =>
  account(
    [
      condition(subject('Please check your GST status')),
      condition(heading('Please check your GST status')),
      condition(
        paragraph(
          'difference',
          'What the check found',
          'The business register shows a different GST status from the one you gave us.',
        ),
      ),
      {
        ...beside(
          condition(
            paragraph(
              'settle-by',
              'By when to settle it',
              'Please settle it by {settleBy}.',
              kept('settleBy'),
            ),
          ),
        ),
        optional: true,
      },
      condition(paragraph('meanwhile', 'What it means for the store', meanwhile)),
      condition(
        nextStep(
          'Sign in to your seller panel to see how to tell us which status is right. Have a document ready that shows it, for example a letter from the tax office.',
        ),
      ),
      ...signInButton('Open your seller panel'),
      ...applicationEnd,
    ],
    { ...SIGN_IN, settleBy: 'Wednesday 30 December (AEST)' },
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
/** The button of a mail to somebody without an account: no sign-in, and never without its page. */
const pageButton = (text: string, value: string): MailPart => ({
  id: 'button',
  type: 'button',
  name: 'Button',
  text,
  value,
  lock: null,
});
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

/**
 * A seller with paid orders and no payout account (lawyer's answer 8): the days it has and what happens
 * after them are what the Seller terms promise, so they are locked. No amount, no bank or Stripe detail.
 */
const payoutAccount = (words: {
  readonly subject: string;
  readonly heading: string;
  readonly opening: string;
  readonly effect: string;
  readonly namesDay?: false;
}): MailTexts => {
  const day = words.namesDay === false ? undefined : kept('lastDay');
  return account(
    [
      condition(subject(words.subject)),
      condition(heading(words.heading)),
      condition(paragraph('decision', 'Where the payout account stands', words.opening)),
      condition(paragraph('effect', 'What happens without a payout account', words.effect, day)),
      condition(
        paragraph(
          'money',
          'What happens to the money',
          'We hold your money for you until we can pay it.',
        ),
      ),
      condition(
        paragraph(
          'bank-details',
          'What we never ask for',
          'We never ask for your bank details by email.',
        ),
      ),
      ...signInButton('Open your payout account'),
      ...applicationEnd,
    ],
    {
      ...SIGN_IN,
      ...(day === undefined ? {} : { lastDay: 'Tuesday 26 January (AEST)' }),
    },
  );
};
const PAYOUT_ORDERS_GO_ON = 'The orders you already have go on.';

/**
 * The reminder of an unfinished application (seller sign-up journey PR 4.1). How many we send is a promise
 * and the way to stop them is a duty, so both are locked. The second button is quieter: the layout shows
 * the first one as the main action.
 */
const applicationReminder = (
  words: {
    readonly subject: string;
    readonly heading: string;
    readonly standing: string;
    readonly next: string;
    readonly button: string;
  },
  samples: Readonly<Record<string, string>> = {},
): MailTexts => ({
  ...account(
    [
      subject(words.subject),
      heading(words.heading),
      paragraph(
        'standing',
        'Where the application stands',
        words.standing,
        ...(Object.keys(samples).length === 0 ? [] : [kept(...Object.keys(samples))]),
      ),
      nextStep(words.next),
      { ...pageButton(words.button, 'signInPage') },
      {
        ...pageButton('Stop these reminders', 'stopPage'),
        id: 'stop',
        name: 'Stop the reminders',
        lock: 'condition',
      },
      condition(
        paragraph(
          'limit',
          'How often we write',
          'We send at most 3 reminders about this application.',
        ),
      ),
      ...applicationEnd,
    ],
    {
      ...SIGN_IN,
      stopPage: 'https://seller.mondapac.com.au/stop-reminders#r1.sample',
      ...samples,
    },
  ),
});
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
  // The two mails of the waiting list (seller sign-up journey PR 1.4) go to people without an account.
  // Locked: what they are asked, and what happens to their address.
  'sellers.area-waiting-confirm': account(
    [
      subject('Confirm your email for the Mondapac seller waiting list'),
      heading('Confirm your email'),
      condition(
        paragraph(
          'request',
          'What was asked for',
          'Someone, hopefully you, asked us to email this address when Mondapac opens to sellers in postcode {postcode}.',
          kept('postcode'),
        ),
      ),
      condition(
        paragraph(
          'promise',
          'What confirming means',
          "Confirm your email and we'll send you one email when your area opens. We use your address only for that.",
        ),
      ),
      pageButton('Confirm your email', 'link'),
      condition(
        paragraph(
          'not-confirmed',
          'What happens without it',
          "The link confirms your email for 48 hours. If you don't confirm it, we delete your address and don't email you about this again.",
        ),
      ),
      condition(
        paragraph(
          'leave',
          'How to leave the list',
          'Changed your mind later? Open the same link to take your address off the list.',
        ),
      ),
      footerLine,
    ],
    {
      postcode: '4119',
      link: 'https://www.mondapac.com.au/sell/waiting-list#w1.sample',
    },
  ),
  'sellers.area-open': account(
    [
      subject('Mondapac is open to sellers in postcode {postcode}', kept('postcode')),
      heading("We're open in your area"),
      condition(
        paragraph(
          'open',
          'What has changed',
          'Mondapac now takes sellers in postcode {postcode}. You can sign up and set up your store.',
          kept('postcode'),
        ),
      ),
      pageButton('Sign up to sell', 'signUpPage'),
      condition(
        paragraph(
          'one-email',
          'Why they got it, and what happens to the address',
          "You asked us for this email. We won't email you about the waiting list again. Your address is no longer on it.",
        ),
      ),
      footerLine,
    ],
    { postcode: '4119', signUpPage: 'https://www.mondapac.com.au/sell' },
  ),
} as const satisfies Readonly<Record<string, MailTexts>>;

/** The mails that say something else in each of their states, by mail and state id. */
export const STATE_PARTS = {
  'sellers.application-reminder': {
    unfinished: applicationReminder(
      {
        subject: 'Finish your Mondapac seller application',
        heading: "Your application isn't finished yet",
        standing:
          "You started an application to sell on Mondapac. You're on step {step} of {steps}, and the details you saved are still there.",
        next: 'Sign in to go on from where you stopped.',
        button: 'Continue your application',
      },
      { step: '3', steps: '4' },
    ),
    ready: applicationReminder({
      subject: 'Your Mondapac seller application is ready to submit',
      heading: 'Your application is ready to submit',
      standing:
        "You've filled in all the details of your seller application, but you haven't submitted it yet. We can only review it after you submit it.",
      next: 'Sign in, check your details and submit your application.',
      button: 'Check and submit',
    }),
  },
  'sellers.tax-difference': {
    warns: taxDifference(
      'Buyers can still buy from your store. The GST on your orders follows the status you gave us. If that status is wrong, the GST is wrong too.',
    ),
    'may-close': taxDifference(
      "If it is not settled by that date, buyers can't buy from your store until it is. The GST on your orders follows the status you gave us. If that status is wrong, the GST is wrong too.",
    ),
    closed: taxDifference(
      "Buyers can't buy from your store now. Your seller panel says what is missing. The orders you already have go on as always.",
    ),
  },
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
  'sellers.payout-account': {
    asked: payoutAccount({
      subject: 'Set up your payout account on Mondapac',
      heading: 'Set up your payout account',
      opening:
        "You have paid orders, but your payout account is not ready, so we can't pay you yet.",
      effect: 'Please finish it by the end of {lastDay}.',
    }),
    'asked-stops': payoutAccount({
      subject: 'Set up your payout account on Mondapac',
      heading: 'Set up your payout account',
      opening:
        "You have paid orders, but your payout account is not ready, so we can't pay you yet.",
      effect: `Please finish it by the end of {lastDay}. After that, buyers can't buy your products until your payout account is ready. ${PAYOUT_ORDERS_GO_ON}`,
    }),
    reminder: payoutAccount({
      subject: 'Reminder: set up your payout account on Mondapac',
      heading: 'Your payout account is still not ready',
      opening: "Your payout account is still not ready, so we can't pay you yet.",
      effect: 'Please finish it by the end of {lastDay}.',
    }),
    'reminder-stops': payoutAccount({
      subject: 'Your Mondapac sales will stop soon: set up your payout account',
      heading: 'Set up your payout account to keep selling',
      opening: "Your payout account is still not ready, so we can't pay you yet.",
      effect: `Please finish it by the end of {lastDay}. After that, buyers can't buy your products until your payout account is ready. ${PAYOUT_ORDERS_GO_ON}`,
    }),
    stopped: payoutAccount({
      subject: 'Your Mondapac sales have stopped',
      heading: 'Your sales have stopped',
      opening:
        "Buyers can't buy your products now, because your payout account was not ready in time.",
      effect: `Your sales start again soon after your payout account is ready. ${PAYOUT_ORDERS_GO_ON}`,
      namesDay: false,
    }),
    review: payoutAccount({
      subject: 'We are reviewing your Mondapac payouts',
      heading: 'We are reviewing your payouts',
      opening:
        'Your payout account is still not ready, so a person on our team is reviewing your case.',
      effect:
        'Your payouts stay on hold during the review. Please set up your payout account now. Your sales stay stopped until it is ready.',
      namesDay: false,
    }),
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, MailTexts>>>>;

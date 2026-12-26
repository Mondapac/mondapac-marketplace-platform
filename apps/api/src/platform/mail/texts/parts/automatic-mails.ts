// The automatic emails to customers (marketing plan PR 5.4) as typed parts (email texts plan PR 0.3).
// Data only: this file may import types and nothing else (mail-parts.ts says why). Marketing mails:
// the shared marketing footer is added by the flow that sends them. A discount, a limit and an end are
// always values, and a condition of an offer is locked. A text here changes only with the owner's OK.
import type { MailPart, MailTexts, TextPart, ValuePart } from '../mail-parts';

const SHOP_URL = 'https://www.mondapac.com.au/';
const REWARDS_URL = 'https://www.mondapac.com.au/account/rewards';
const ENDS_AT = 'Sunday 3 January 2027 at 11:59 pm AEST';

const subject = (text: string): TextPart => ({
  id: 'subject',
  type: 'subject',
  name: 'Subject',
  text,
  lock: null,
});
const heading = (text: string): TextPart => ({
  id: 'heading',
  type: 'heading',
  name: 'Heading',
  text,
  lock: null,
});
const opening = (text: string): TextPart => ({
  id: 'opening',
  type: 'paragraph',
  name: 'Opening text',
  text,
  lock: null,
});
const fact = (id: string, text: string, value: string): ValuePart => ({
  id,
  type: 'fact',
  name: text,
  text,
  value,
  lock: 'data',
});
const shopButton: MailPart = {
  id: 'button',
  type: 'button',
  name: 'Button',
  text: 'Start shopping',
  value: 'shopUrl',
  lock: null,
};
const rewardsButton: readonly MailPart[] = [
  {
    id: 'button',
    type: 'button',
    name: 'Button',
    text: 'See your coupons',
    value: 'rewardsUrl',
    lock: null,
  },
  {
    id: 'button-note',
    type: 'button-note',
    name: 'Sign-in note',
    text: 'you will be asked to sign in',
    lock: 'shared',
  },
];
const couponConditions: MailPart = {
  id: 'conditions',
  type: 'paragraph',
  name: 'Conditions of coupons',
  text: 'A coupon can have a minimum spend, or be only for some shops or products. The details are in your account.',
  lock: 'condition',
};

export const MAIL_PARTS = {
  // Once, soon after a customer first agrees to offers and before their first order.
  'notifications.welcome': {
    family: 'marketing',
    parts: [
      subject('Welcome to Mondapac'),
      heading('Welcome to Mondapac'),
      opening(
        'Thank you for choosing to hear from us. On Mondapac you can shop from different local sellers and pay for everything in one order.',
      ),
      {
        id: 'what-to-expect',
        type: 'paragraph',
        name: 'What we send and how to stop',
        text: 'We will email you now and then about offers. You can stop at any time.',
        lock: 'condition',
        gap: 'line',
      },
      shopButton,
    ],
    samples: { shopUrl: SHOP_URL },
  },
  // The same for a customer who gets the Market's first-order discount.
  'notifications.welcome-offer': {
    family: 'marketing',
    parts: [
      subject('Welcome to Mondapac: a discount on your first order'),
      heading('Welcome to Mondapac'),
      opening(
        'Thank you for choosing to hear from us. You can get a discount on your first order.',
      ),
      {
        id: 'how-it-works',
        type: 'paragraph',
        name: 'How the discount works',
        text: 'There is no code to enter: if your order qualifies, we take it off at checkout.',
        lock: 'condition',
        gap: 'space',
      },
      fact('discount', 'First order discount', 'discount'),
      { ...fact('minimum', 'Minimum spend', 'minimum'), gap: 'line', optional: true },
      { ...fact('cap', 'Maximum discount', 'cap'), gap: 'line', optional: true },
      {
        id: 'can-change',
        type: 'paragraph',
        name: 'The offer can change',
        text: 'This offer can change or end at any time. Checkout shows the discount you get.',
        lock: 'condition',
      },
      shopButton,
    ],
    samples: { discount: '10%', minimum: '$30.00', cap: '$15.00', shopUrl: SHOP_URL },
  },
  // Up to three days before a coupon in the customer's account ends; the second one when several
  // do. No code, shop or amount: they are on the Rewards page, after sign-in.
  'notifications.coupon-ending': {
    family: 'marketing',
    parts: [
      subject('A coupon in your account ends soon'),
      heading('A coupon in your account ends soon'),
      opening('You still have time to use it.'),
      fact('ends', 'Ends', 'endsAt'),
      couponConditions,
      ...rewardsButton,
    ],
    samples: { endsAt: ENDS_AT, rewardsUrl: REWARDS_URL },
  },
  'notifications.coupons-ending': {
    family: 'marketing',
    parts: [
      subject('Coupons in your account end soon'),
      heading('Coupons in your account end soon'),
      opening('You still have time to use them.'),
      fact('coupons', 'Coupons ending soon', 'count'),
      { ...fact('ends', 'First one ends', 'endsAt'), gap: 'line' },
      couponConditions,
      ...rewardsButton,
    ],
    samples: { count: '3', endsAt: ENDS_AT, rewardsUrl: REWARDS_URL },
  },
  // Once, 60 days after the last order. It names no order and no product.
  'notifications.win-back': {
    family: 'marketing',
    parts: [
      subject('It has been a while'),
      heading('It has been a while'),
      opening(
        'It has been some time since your last order on Mondapac. Have a look at what our sellers offer now.',
      ),
      {
        id: 'tell-us',
        type: 'info',
        name: 'If something was not right',
        text: 'If something was not right last time, please tell us. Our contact address is at the end of this email.',
        lock: null,
        gap: 'line',
      },
      shopButton,
    ],
    samples: { shopUrl: SHOP_URL },
  },
} as const satisfies Readonly<Record<string, MailTexts>>;

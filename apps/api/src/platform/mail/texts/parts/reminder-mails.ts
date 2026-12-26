// The cart reminders and the review requests as typed parts (email texts plan PR 0.1). Data only:
// this file may import types and nothing else (mail-parts.ts says why). Marketing mails: the shared
// marketing footer is added by the flow that sends them. A text here changes only with the owner's OK.
import type { MailPart, MailTexts } from '../mail-parts';

const CART_URL = 'https://www.mondapac.com.au/cart';
const REVIEWS_URL = 'https://www.mondapac.com.au/account/reviews';

const subject = (text: string): MailPart => ({
  id: 'subject',
  type: 'subject',
  name: 'Subject',
  text,
  lock: null,
});
const heading = (text: string): MailPart => ({
  id: 'heading',
  type: 'heading',
  name: 'Heading',
  text,
  lock: null,
});
const opening = (text: string): MailPart => ({
  id: 'opening',
  type: 'paragraph',
  name: 'Opening text',
  text,
  lock: null,
});
const button = (text: string, value: string): readonly MailPart[] => [
  { id: 'button', type: 'button', name: 'Button', text, value, lock: null },
  {
    id: 'button-note',
    type: 'button-note',
    name: 'Sign-in note',
    text: 'you will be asked to sign in',
    lock: 'shared',
  },
];

/** Only a count and the cart page link: no product, price or name. */
const cartReminder = (
  first: readonly MailPart[],
  note: Pick<MailPart, 'text' | 'lock'>,
): MailTexts => ({
  family: 'marketing',
  parts: [
    ...first,
    {
      id: 'count',
      type: 'count',
      name: 'Items in the cart',
      text: 'Items in your cart',
      value: 'lineCount',
      lock: 'data',
    },
    {
      id: 'count-note',
      type: 'count-note',
      name: 'Text beside the count',
      ...note,
      gap: 'line',
    },
    ...button('View your cart', 'cartUrl'),
  ],
  samples: { lineCount: '3', cartUrl: CART_URL },
});

/** Only the link to the buyer's reviews page: no product, seller, price or name. */
const reviewRequest = (texts: {
  readonly subject: string;
  readonly heading: string;
  readonly opening: string;
  readonly second: MailPart;
}): MailTexts => ({
  family: 'marketing',
  parts: [
    subject(texts.subject),
    heading(texts.heading),
    opening(texts.opening),
    { ...texts.second, gap: 'line' },
    ...button('Review your order', 'reviewsUrl'),
  ],
  samples: { reviewsUrl: REVIEWS_URL },
});

export const MAIL_PARTS = {
  'notifications.cart-reminder-first': cartReminder(
    [subject('You left something in your cart'), heading('Your cart is waiting')],
    { text: 'They are not reserved, and prices and stock may change.', lock: 'condition' },
  ),
  // No heading of its own: the layout then shows the subject as the heading.
  'notifications.cart-reminder-second': cartReminder(
    [subject('Your cart is still waiting'), opening('Still thinking it over?')],
    { text: 'This is our last reminder about this cart.', lock: null },
  ),
  'notifications.review-request-first': reviewRequest({
    subject: 'How was your order?',
    heading: 'Tell us how it went',
    opening: 'Your order was delivered a couple of days ago. We hope everything arrived well.',
    second: {
      id: 'request',
      type: 'paragraph',
      name: 'What we ask for',
      text: 'Rate the seller and review what you bought. It takes a minute and helps other shoppers choose.',
      lock: null,
    },
  }),
  'notifications.review-request-second': reviewRequest({
    subject: 'A quick review of your order?',
    heading: 'Still time to review your order',
    opening:
      'Your order was delivered last week. Your rating and review help other shoppers and the seller.',
    second: {
      id: 'last-reminder',
      type: 'paragraph',
      name: 'Last reminder',
      text: 'This is our last reminder about this order.',
      lock: null,
    },
  }),
} as const satisfies Readonly<Record<string, MailTexts>>;

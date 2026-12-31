// The mails of `notifications` to sellers, admins and support as typed parts (email texts plan PR 2.2). Data
// only, as `parts/`. Locked are the values and their labels, what happens to money and to an approved
// product, how to answer a shopper, what we will send and when, why an admin gets an alert, and the shopper's own words.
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
  SIGN_IN,
  signInButton,
  subject,
} from './common';

/** What happened: may be reworded, but the mail never goes out without it. */
const opening = (text: string): TextPart => ({
  ...paragraph('opening', 'Opening text', text),
  keep: true,
});
const fact = (id: string, label: string, value: string, gap?: 'line'): MailPart => ({
  id,
  type: 'fact',
  name: label,
  text: label,
  value,
  lock: 'data',
  ...(gap === undefined ? {} : { gap }),
});
/** What happened, in the words of the platform: they go with the numbers and the setting. */
const summary: TextPart = {
  ...paragraph('summary', 'What happened', '{summary}', kept('summary')),
  lock: 'data',
};
const adminStep = (text: string): TextPart =>
  paragraph('next-step', 'Where the admin can look', text);
const whyYou = (text: string): TextPart => condition(paragraph('why-you', 'Why you get it', text));
const safety = (part: TextPart): TextPart => ({ ...part, lock: 'safety' });
const nextLine = (part: TextPart): TextPart => ({ ...part, gap: 'line' });

export const MAIL_PARTS = {
  // No customer data in the mails about an order.
  'notifications.seller-new-order': account(
    [
      subject('New order'),
      heading('New order'),
      // The seller ships on the word "paid".
      condition(paragraph('opening', 'What happened', 'You have a new paid order to prepare.')),
      fact('reference', 'Order reference', 'reference'),
      { id: 'items', type: 'items', name: 'Items', text: 'Items', value: 'items', lock: 'data' },
      nextStep('Open your seller panel to see the order and record the shipment.'),
      footerLine,
    ],
    {
      reference: 'MP-7K3D-9QXA-2',
      items: '- Saffron threads, 4 g x 1\n- Loose black tea, 500 g x 2',
    },
  ),
  // Nothing of the dispute is in it: no reason, amount, card or buyer data. Its paragraphs are fixed
  // (mail-registry.ts), so nothing beside the hold can contradict it.
  'notifications.seller-order-disputed': account(
    [
      condition(subject('Payment dispute on an order')),
      condition(heading('Payment dispute')),
      condition(
        paragraph(
          'dispute',
          'What was disputed, and what is on hold',
          'A payment on order {reference} was disputed. Your share of this order is on hold until the dispute is closed.',
          kept('reference'),
        ),
      ),
      nextStep('Open your seller panel to see the order.'),
    ],
    { reference: 'MP-7K3D-9QXA-2' },
  ),
  'notifications.seller-first-product-live': account(
    [
      subject('Your first product is live on Mondapac'),
      heading('Your first product is live'),
      { ...opening('Customers can now find it on Mondapac.'), holdsNext: true },
      { ...fact('product', 'Product', 'product'), optional: true },
      condition(
        nextStep(
          'Keep your stock up to date, because customers can only order what you have in stock.',
        ),
      ),
      beside(
        condition(
          paragraph(
            'order-emails',
            'When we email the seller',
            "We'll email you when you get an order.",
          ),
        ),
      ),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    { ...SIGN_IN, product: 'Loose black tea, 500 g' },
  ),
  // A security mail (condition HP-2): it names no bank detail and not what changed, and nobody rewords what
  // to do when it was somebody else. The help address stands in the layout, from Market config.
  'notifications.seller-payout-account-changed': account(
    [
      condition(subject('Your payout account on Mondapac was changed')),
      condition(heading('Your payout account was changed')),
      condition(
        paragraph(
          'opening',
          'What happened',
          'A bank account was added, changed or removed on your payout account, or the payout account was closed.',
        ),
      ),
      condition(
        paragraph(
          'was-you',
          'When it was the seller',
          "If this was you, you don't need to do anything. We wait a short time before we pay into a new bank account.",
        ),
      ),
      condition(
        paragraph(
          'not-you',
          'When it was somebody else',
          'If this wasn\'t you, open Payout account in your seller panel now and choose "This wasn\'t me" next to the change. We then hold your payouts until we have looked into it.',
        ),
      ),
      condition(
        paragraph(
          'no-access',
          'When the seller cannot report it',
          'If you can\'t sign in, or you don\'t see "This wasn\'t me", contact Mondapac support right away. The address is at the end of this email.',
        ),
      ),
      condition(
        paragraph(
          'bank-details',
          'What we never ask for',
          'We never ask for your bank details, password or sign-in codes by email.',
        ),
      ),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    SIGN_IN,
  ),
  // An admin asked for it. It names no amount, no bank or Stripe detail and no missing document.
  'notifications.seller-payout-account-reminder': account(
    [
      subject('Finish your payout account on Mondapac'),
      heading('Your payout account needs attention'),
      opening('Your payout account is not finished yet, so we cannot pay you.'),
      nextStep('Open Payout account in your seller panel and follow the steps.'),
      condition(
        paragraph(
          'bank-details',
          'What we never ask for',
          'We never ask for your bank details by email.',
        ),
      ),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    SIGN_IN,
  ),
  'notifications.seller-no-product-yet': account(
    [
      subject('Add your first product on Mondapac'),
      heading('Add your first product'),
      condition(
        paragraph(
          'opening',
          'Where the store stands',
          "Your store is approved, but it has no products yet. Customers can't buy from you until your first product is live.",
        ),
      ),
      // "After we approve it" below is about the product named here.
      {
        ...nextStep('Add a product in your seller panel and submit it for review.'),
        keep: true,
      },
      beside(
        condition(
          paragraph(
            'after-approval',
            'What happens after our review',
            "After we approve it, you'll see a notification in your panel, not an email. Come back then and submit its offer, so it can go on sale.",
          ),
        ),
      ),
      condition(
        paragraph(
          'only-reminder',
          'How often we write',
          'This is the only reminder we send about this.',
        ),
      ),
      ...signInButton('Open your seller panel'),
      accountLine,
    ],
    SIGN_IN,
  ),
  // A change of the Market's commission (ADR-0077). The promise of when it starts and which orders it
  // touches is locked; the reason of the admin is never in it.
  'notifications.seller-commission-rate-change': account(
    [
      subject("Mondapac's commission changes on {day}", kept('day')),
      heading('Commission change'),
      condition(
        paragraph(
          'opening',
          'What changes, and when',
          'From {start}, the commission on your sales goes from {before} to {after}.',
          kept('start', 'before', 'after'),
        ),
      ),
      condition(
        paragraph(
          'orders',
          'Which orders it is for',
          'The new rate is for orders placed from that moment. Orders placed before it keep the rate they were placed with.',
        ),
      ),
      fact('before', 'Commission now', 'before'),
      fact('after', 'New commission', 'after', 'line'),
      fact('start', 'Starts', 'start', 'line'),
      nextStep('Nothing to do. You can see the commission of each order on the Earnings page.'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      day: '1 March 2027',
      start: '1 March 2027, 00:00 Brisbane time',
      before: '15%',
      after: '16%',
    },
  ),
  'notifications.seller-commission-rate-kept': account(
    [
      subject('The commission change on {day} is cancelled', kept('day')),
      heading('Your commission stays the same'),
      condition(
        paragraph(
          'opening',
          'What was cancelled',
          "We told you that the commission on your sales would change on {day}. That change won't happen: the commission stays {before}.",
          kept('day', 'before'),
        ),
      ),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    { ...SIGN_IN, day: '1 March 2027', before: '15%' },
  ),
  // The commission in one category (ADR-0077, PR 8). Its names come from our own category tree.
  // Products that were moved to a category with a higher commission (ADR-0077).
  'notifications.seller-moved-products-commission-change': account(
    [
      subject('Commission for some of your products changes on {day}', kept('day')),
      heading('Commission change'),
      condition(
        paragraph(
          'opening',
          'What changes, and when',
          'We moved {count} of your products from {from} to {to}. From {start}, the commission on their sales goes from {before} to {after}.',
          kept('count', 'from', 'to', 'start', 'before', 'after'),
        ),
      ),
      condition(
        paragraph(
          'orders',
          'Which orders it is for',
          'The new rate is for orders placed from that moment. Orders placed before it keep the rate they were placed with.',
        ),
      ),
      fact('from', 'Moved from', 'from'),
      fact('to', 'Now in', 'to', 'line'),
      fact('before', 'Commission now', 'before', 'line'),
      fact('after', 'New commission', 'after', 'line'),
      fact('start', 'Starts', 'start', 'line'),
      nextStep('Nothing to do. You can see the commission of each order on the Earnings page.'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      count: '3',
      from: 'Pantry > Dates',
      to: 'Pantry > Sweets',
      day: '1 March 2027',
      start: '1 March 2027, 00:00 Brisbane time',
      before: '12%',
      after: '14%',
    },
  ),
  'notifications.seller-moved-products-commission-kept': account(
    [
      subject('The commission change for some of your products on {day} is cancelled', kept('day')),
      heading('Your commission stays the same'),
      condition(
        paragraph(
          'opening',
          'What was cancelled',
          'The commission on {count} of your products in {category} does not change on {day}. It stays {before}.',
          kept('count', 'category', 'day', 'before'),
        ),
      ),
      nextStep('Nothing to do.'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    { ...SIGN_IN, count: '3', category: 'Pantry > Dates', day: '1 March 2027', before: '12%' },
  ),
  'notifications.seller-category-commission-change': account(
    [
      subject('Commission for {category} changes on {day}', kept('category', 'day')),
      heading('Commission change'),
      condition(
        paragraph(
          'opening',
          'What changes, and when',
          'From {start}, the commission on your sales in {category} goes from {before} to {after}. This is also for the categories inside it, unless one has a commission of its own.',
          kept('start', 'category', 'before', 'after'),
        ),
      ),
      condition(
        paragraph(
          'orders',
          'Which orders it is for',
          'The new rate is for orders placed from that moment. Orders placed before it keep the rate they were placed with.',
        ),
      ),
      fact('category', 'Category', 'category'),
      fact('before', 'Commission now', 'before', 'line'),
      fact('after', 'New commission', 'after', 'line'),
      fact('start', 'Starts', 'start', 'line'),
      nextStep('Nothing to do. You can see the commission of each order on the Earnings page.'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      category: 'Pantry > Dates',
      day: '1 March 2027',
      start: '1 March 2027, 00:00 Brisbane time',
      before: '12%',
      after: '14%',
    },
  ),
  'notifications.seller-category-commission-kept': account(
    [
      subject(
        'The commission change for {category} on {day} is cancelled',
        kept('category', 'day'),
      ),
      heading('Your commission stays the same'),
      condition(
        paragraph(
          'opening',
          'What was cancelled',
          "We told you that the commission on your sales in {category} would change on {day}. That change won't happen: the commission there stays {before}.",
          kept('category', 'day', 'before'),
        ),
      ),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    { ...SIGN_IN, category: 'Pantry > Dates', day: '1 March 2027', before: '12%' },
  ),
  'notifications.seller-exclusive-commission-change': account(
    [
      subject('Commission for exclusive customers changes on {day}', kept('day')),
      heading('Commission for your exclusive customers'),
      condition(
        paragraph(
          'opening',
          'What changes, and when',
          'From {start}, the lower commission on orders of your exclusive customers changes.',
          kept('start'),
        ),
      ),
      condition(
        paragraph(
          'customers',
          'Which customers it is for',
          'The new terms are for customers who become your exclusive customers from that moment. Customers you already have keep the terms they joined with.',
        ),
      ),
      fact('before', 'Now', 'before'),
      fact('after', 'New', 'after', 'line'),
      fact('start', 'Starts', 'start', 'line'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      day: '1 March 2027',
      start: '1 March 2027, 00:00 Brisbane time',
      before: '50% off the rate, not below 3%, for 12 months',
      after: '40% off the rate, not below 3%, for 12 months',
    },
  ),
  'notifications.seller-exclusive-commission-kept': account(
    [
      subject('The exclusive customer change on {day} is cancelled', kept('day')),
      heading('Nothing changes for your exclusive customers'),
      condition(
        paragraph(
          'opening',
          'What was cancelled',
          "We told you that the commission for your exclusive customers would change on {day}. That change won't happen.",
          kept('day'),
        ),
      ),
      fact('before', 'The terms stay', 'before'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      day: '1 March 2027',
      before: '50% off the rate, not below 3%, for 12 months',
    },
  ),
  // A change of the payout terms, of the Market or of this seller (ADR-0077). What it is for is locked: the
  // money of orders already placed keeps its date.
  'notifications.seller-payout-terms-change': account(
    [
      subject('Your payout terms change on {day}', kept('day')),
      heading('Payout terms change'),
      condition(
        paragraph(
          'opening',
          'What changes, and when',
          'From {start}, one of the terms of your payouts changes.',
          kept('start'),
        ),
      ),
      fact('what', 'What changes', 'what'),
      fact('before', 'Now', 'before', 'line'),
      fact('after', 'New', 'after', 'line'),
      { ...fact('later', 'After that', 'later', 'line'), optional: true },
      fact('start', 'Starts', 'start', 'line'),
      fact('applies', 'Applies to', 'applies', 'line'),
      nextStep('Nothing to do. You can see your payouts and their dates on the Earnings page.'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      day: '1 March 2027',
      start: '1 March 2027, 00:00 Brisbane time',
      what: 'Days we hold your money after a courier delivery',
      before: '7 days',
      after: '14 days',
      later: '10 days from 1 May 2027',
      applies: 'Orders placed from that moment. Earlier orders keep their terms.',
    },
  ),
  'notifications.seller-payout-terms-kept': account(
    [
      subject('The payout change on {day} is cancelled', kept('day')),
      heading('Your payout terms stay the same'),
      condition(
        paragraph(
          'opening',
          'What was cancelled',
          "We told you that one of the terms of your payouts would change on {day}. That change won't happen.",
          kept('day'),
        ),
      ),
      fact('what', 'What stays', 'what'),
      fact('before', 'It stays', 'before', 'line'),
      ...signInButton('Open your seller panel'),
      accountLine,
      footerLine,
    ],
    {
      ...SIGN_IN,
      day: '1 March 2027',
      what: 'Days we hold your money after a courier delivery',
      before: '7 days',
    },
  ),
  // Counts only: no seller, Offer or product data, and no link.
  'notifications.offer-queue-backlog-alert': account(
    [
      subject(
        'Offer review queue is behind ({marketId}): {headline}',
        kept('marketId', 'headline'),
      ),
      heading('Offer review queue is behind'),
      summary,
      fact('market', 'Market', 'marketId'),
      fact('count', 'Offers waiting', 'count', 'line'),
      fact('oldest', 'Oldest Offer has waited', 'hours', 'line'),
      adminStep('In the admin panel, open Catalogue requests and choose the Offers tab.'),
      whyYou('You get this email because you can approve Offers in this Market.'),
      nextLine(
        condition(
          paragraph(
            'how-often',
            'How often we write',
            'You get one email each time the queue goes past a limit. The next one comes only after the queue is back within both limits in Settings > Catalogue > Offer review > Queue alert.',
          ),
        ),
      ),
      nextLine(
        condition(
          paragraph(
            'business-hours',
            'What business hours are',
            'Business hours are Monday to Friday, Market time.',
          ),
        ),
      ),
    ],
    {
      marketId: 'MARKET',
      headline: '51 Offers waiting, oldest 30 business hours',
      summary:
        'More than 50 Offers are waiting, and the oldest has waited more than 24 business hours (the limits in Settings).',
      count: '51',
      hours: 'at least 30 business hours',
    },
  ),
  'notifications.seo-indexing-changed': account(
    [
      subject('Search engine listing turned {state} ({marketId})', kept('state', 'marketId')),
      heading('Search engine listing turned {state}', kept('state')),
      summary,
      fact('market', 'Market', 'marketId'),
      fact('version', 'SEO settings version', 'version', 'line'),
      adminStep(
        'In the admin panel, open Settings > Storefront > SEO. Its history shows who made the change.',
      ),
      whyYou(
        'You get this email because you can change the search engine settings in this Market.',
      ),
      {
        id: 'not-expected',
        type: 'info',
        name: 'When nobody expected the change',
        text: 'If you did not expect this change, check it with your team now.',
        lock: 'safety',
        gap: 'line',
      },
    ],
    {
      state: 'off',
      summary:
        'An admin asked search engines to stop listing the buyer site. Pages already listed drop out over the next days or weeks.',
      marketId: 'MARKET',
      version: '12',
    },
  ),
  // View-only, and every part is locked: whoever takes over an admin's account cannot disarm it.
  'notifications.mail-text-changed': {
    family: 'security',
    parts: [
      safety(subject('The text of an email changed ({marketId})', kept('marketId'))),
      safety(heading('The text of an email changed')),
      summary,
      fact('email', 'Email', 'emails'),
      fact('changed-by', 'Changed by', 'changedBy', 'line'),
      fact('at', 'When', 'at', 'line'),
      fact('market', 'Market', 'marketId', 'line'),
      safety(
        adminStep('In the admin panel, the history of the email shows the words before and after.'),
      ),
      {
        id: 'not-expected',
        type: 'info',
        name: 'When nobody meant the change',
        text: 'If nobody in your team meant this change, put the email back on its default text now, and check who can publish email texts. If it was made with your account and not by you, change your password and sign out your other devices at once.',
        lock: 'safety',
      },
      whyYou('You get this email because you can publish email texts in this Market.'),
    ],
    samples: {
      summary: 'An admin published a new text for an email. It is sent from now on.',
      emails: 'Shipped',
      changedBy: 'Alex',
      at: '2027-01-10 12:00 (UTC)',
      marketId: 'MARKET',
    },
  },
  'notifications.email-sending-test': account(
    [
      safety(subject('[Test] Email through Amazon SES')),
      safety(heading('Email through Amazon SES works')),
      safety(
        paragraph(
          'opening',
          'What happened',
          'An admin asked for this test in Settings, Email sending. It was sent through Amazon SES.',
        ),
      ),
      fact('market', 'Market', 'marketId'),
      whyYou('You get this email because the test was sent with your admin account.'),
    ],
    { marketId: 'MARKET' },
  ),
  'notifications.support-message': account(
    [
      subject('Contact form: {about}', kept('about')),
      heading('New message from the contact form'),
      {
        ...opening('A shopper sent this message from the Contact support page.'),
        holdsNext: true,
      },
      // The mail comes from our own address, so an answer to it never reaches the shopper.
      beside(
        condition(paragraph('reply', 'How to answer', 'Reply to them at the email address below.')),
      ),
      fact('name', 'Name', 'name'),
      fact('email', 'Email', 'email', 'line'),
      fact('order-number', 'Order number', 'orderNumber', 'line'),
      fact('topic', 'Topic', 'topic', 'line'),
      {
        ...paragraph('message-label', 'Label of the message', 'Message:'),
        lock: 'data',
      },
      // The shopper's words, a paragraph for each line. No text of ours may stand after them.
      {
        ...paragraph('message', 'What the shopper wrote', '{message}', kept('message')),
        lock: 'data',
        gap: 'line',
        holdsNext: true,
      },
      footerLine,
    ],
    {
      about: 'Order problem, order MP-7K3D-9QXA',
      name: 'Sara Ahmadi',
      email: 'sara@example.com',
      orderNumber: 'MP-7K3D-9QXA',
      topic: 'Order problem',
      message: 'One jar arrived broken.',
    },
  ),
} as const satisfies Readonly<Record<string, MailTexts>>;

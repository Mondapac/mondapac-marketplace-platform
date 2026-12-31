import { checkEditedText, defaultEdit } from '../../../platform/mail/texts/edited-text';
import {
  mailDefinition,
  MAILS_WITH_PARTS,
  mailTextsOf,
} from '../../../platform/mail/texts/mail-registry';
import { NO_EDITED_TEXTS as NONE } from '../../../platform/mail/texts/mail-texts-in-force';
import { firstProductLiveMail, sellerNewOrderMail } from './seller-mails';

// What the values of each mail are, and what nobody may reword, also in the mails to admins and support
// (admin-mails.ts). That the words and the layout did not change is pinned in
// test/notification-mail-parts.spec.ts.

const panelUrl = 'https://seller.au.mondapac.test/sign-in';

it('locks the values, what happens to money and products, what we send, and why an admin gets it', () => {
  const mails = MAILS_WITH_PARTS.filter(
    (id) => id.startsWith('notifications.') && mailDefinition(id).recipient !== 'customer',
  );
  const locked = mails.map((id) => [
    id.replace('notifications.', ''),
    mailTextsOf(id, null)!
      .parts.filter(({ lock }) => lock !== null)
      .map((part) => part.id),
  ]);
  expect(Object.fromEntries(locked)).toEqual({
    'seller-new-order': ['opening', 'reference', 'items', 'footer'],
    'seller-order-disputed': ['subject', 'heading', 'dispute'],
    'seller-first-product-live': [
      'product',
      'next-step',
      'order-emails',
      'button-note',
      'account-line',
      'footer',
    ],
    // A security mail: nobody rewords any of it.
    'seller-payout-account-changed': [
      'subject',
      'heading',
      'opening',
      'was-you',
      'not-you',
      'no-access',
      'bank-details',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-payout-account-reminder': ['bank-details', 'button-note', 'account-line', 'footer'],
    'seller-no-product-yet': [
      'opening',
      'after-approval',
      'only-reminder',
      'button-note',
      'account-line',
    ],
    'seller-commission-rate-change': [
      'opening',
      'orders',
      'before',
      'after',
      'start',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-commission-rate-kept': ['opening', 'button-note', 'account-line', 'footer'],
    'seller-moved-products-commission-change': [
      'opening',
      'orders',
      'from',
      'to',
      'before',
      'after',
      'start',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-moved-products-commission-kept': ['opening', 'button-note', 'account-line', 'footer'],
    'seller-category-commission-change': [
      'opening',
      'orders',
      'category',
      'before',
      'after',
      'start',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-category-commission-kept': ['opening', 'button-note', 'account-line', 'footer'],
    'seller-exclusive-commission-change': [
      'opening',
      'customers',
      'before',
      'after',
      'start',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-exclusive-commission-kept': [
      'opening',
      'before',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-payout-terms-change': [
      'opening',
      'what',
      'before',
      'after',
      'later',
      'start',
      'applies',
      'button-note',
      'account-line',
      'footer',
    ],
    'seller-payout-terms-kept': [
      'opening',
      'what',
      'before',
      'button-note',
      'account-line',
      'footer',
    ],
    'offer-queue-backlog-alert': [
      'summary',
      'market',
      'count',
      'oldest',
      'why-you',
      'how-often',
      'business-hours',
    ],
    'seo-indexing-changed': ['summary', 'market', 'version', 'why-you', 'not-expected'],
    'email-sending-test': ['subject', 'heading', 'opening', 'market', 'why-you'],
    'mail-text-changed': [
      'subject',
      'heading',
      'summary',
      'email',
      'changed-by',
      'at',
      'market',
      'next-step',
      'not-expected',
      'why-you',
    ],
    'support-message': [
      'reply',
      'name',
      'email',
      'order-number',
      'topic',
      'message-label',
      'message',
      'footer',
    ],
  });
});

it('leaves no unfilled slot, and keeps a name that looks like one inert', () => {
  const lines = [{ name: '{reference} $&', quantity: 1 }];
  const { subject, text } = sellerNewOrderMail({ reference: 's1', lines }, NONE);
  expect(text).toContain('- {reference} $& x 1');
  expect(`${subject}\n${text}`.replace('{reference}', '')).not.toMatch(/\{\w+\}/u);
});

// A name that ends in a full stop was shown as a sentence, and one that is a link as our button, when the
// layout read the words.
it('shows a product name as a fact, whatever it is', () => {
  for (const productName of ['Dates 1 kg.', 'https://seller.au.mondapac.test/x']) {
    const { document } = firstProductLiveMail({ productName, panelUrl }, NONE);
    expect(document!.blocks[1]).toEqual({
      kind: 'facts',
      rows: [{ label: 'Product', value: productName }],
    });
    expect(document!.actions.map(({ url }) => url)).toEqual([panelUrl]);
  }
});

it('never leaves out what the mail is about, nor parts a sentence from the one it belongs to', () => {
  const problems = (mail: string, edit: object) => {
    const same = defaultEdit(mailTextsOf(mail as 'notifications.seller-new-order', null)!);
    const checked = checkEditedText(mail, null, { ...same, ...edit });
    return checked.fits ? [] : checked.problems.map(({ code, part }) => `${code} ${part}`);
  };
  const without = (mail: string, id: string) => {
    const { texts } = defaultEdit(mailTextsOf(mail as 'notifications.seller-new-order', null)!);
    const kept = Object.fromEntries(Object.entries(texts).filter(([key]) => key !== id));
    return problems(mail, { texts: kept, removed: [id] });
  };
  expect(without('notifications.seller-first-product-live', 'opening')).toEqual([
    'part.not-removable opening',
  ]);
  expect(without('notifications.seller-no-product-yet', 'next-step')).toEqual([
    'part.not-removable next-step',
  ]);
  const added = [{ id: 'added-1', after: 'opening', text: 'Well done.' }];
  expect(problems('notifications.seller-first-product-live', { added })).toEqual([
    'paragraph.misplaced added-1',
  ]);
  // A paragraph of its own could undo the hold, or the call to check an unexpected change.
  for (const [mail, after] of [
    ['notifications.seller-order-disputed', 'next-step'],
    ['notifications.seo-indexing-changed', 'not-expected'],
  ] as const) {
    expect(problems(mail, { added: [{ id: 'added-1', after, text: 'All is well.' }] })).toEqual([
      'paragraph.not-allowed added-1',
    ]);
  }
});

// The Seller terms a seller must agree to before an application can be sent (VER-11). The real text
// comes from the owner and a lawyer; without a published page nobody can submit, so the loaders
// publish a text that says it is a sample. A page that is already published is left alone.
import { stepUp } from '../lib.mjs';
import { ensurePage } from './content.mjs';
import { settle } from './requests.mjs';

const PAGE = 'seller-terms';

const paragraph = (text) => ({ type: 'paragraph', spans: [{ text }] });

/** Not terms anyone is bound by: the page and the seller panel show these words to the reader. */
export const SAMPLE_SELLER_TERMS = [
  { type: 'heading', level: 2, text: 'Sample text for testing' },
  paragraph(
    'This is not the real Seller terms. It is a sample that lets a test seller send an application ' +
      'on this computer. Replace it with the approved text before a real seller signs up.',
  ),
  { type: 'heading', level: 2, text: 'What the real page will cover' },
  {
    type: 'list',
    items: [
      [{ text: 'Who can sell and what may be sold.' }],
      [{ text: 'Fees and payouts.' }],
      [{ text: 'Orders, returns and refunds.' }],
      [{ text: 'How either side ends the agreement.' }],
    ],
  },
];

export const sellerTermsPublished = async (admin) =>
  (await admin.ok('GET', `/storefront/admin/pages/${PAGE}`)).published !== null;

/**
 * Publishes the sample when the Market has no Seller terms: the admin writes it and the reviewer
 * publishes it with a fresh two-step code (`reviewerSecret`), because a legal page needs a second person.
 */
export async function ensureSellerTerms({ admin, reviewer, reviewerSecret, log }) {
  if (await sellerTermsPublished(admin)) return;
  const pending = [];
  const slots = { body: [{ module: 'text-block', config: { blocks: SAMPLE_SELLER_TERMS } }] };
  await ensurePage(admin, reviewer, PAGE, slots, pending, 'the sample Seller terms', () =>
    stepUp(reviewer, reviewerSecret, 'storefront.legal-page.publish'),
  );
  await settle(reviewer, pending, log);
  log('  sample Seller terms published (replace them before a real seller signs up)');
}

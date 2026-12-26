import { Temporal } from '@mondapac/shared-kernel';
import { composeMail } from '../../../platform/mail/texts/compose-mail';
import { checkEditedText } from '../../../platform/mail/texts/edited-text';
import {
  mailDefinition,
  TYPED_MAILS,
  type TypedMailId,
} from '../../../platform/mail/texts/mail-registry';
import {
  NO_EDITED_TEXTS,
  type EditedMailTexts,
} from '../../../platform/mail/texts/mail-texts-in-force';
import {
  attributeSuggestionMail,
  brandProposalMail,
  categoryMoveMail,
  certificateExpiryMail,
  missingDetailsMail,
  topicSuggestionMail,
  variantRequestMail,
} from './seller-mails';

// What the values of each mail are. That its words and its layout did not change is pinned in
// test/seller-mail-parts.spec.ts.

const NONE = NO_EDITED_TEXTS;
const CATALOG = (Object.keys(TYPED_MAILS) as TypedMailId[]).filter((id) =>
  id.startsWith('catalog.'),
);

/** The mail with other words for some of its parts, checked as the store does. */
function editedWith(
  mail: TypedMailId,
  words: Record<string, string>,
  removed: string[] = [],
): EditedMailTexts {
  const texts: Record<string, string> = {};
  for (const { id, lock, text } of TYPED_MAILS[mail].parts) {
    if (lock === null && !removed.includes(id)) texts[id] = words[id] ?? text;
  }
  const checked = checkEditedText(mail, null, { texts, removed, added: [] });
  if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
  return { of: (id, state) => (id === mail && state === null ? checked.texts : null) };
}

describe('the parts of the catalog mails', () => {
  it('are there for all sixteen, to sellers', () => {
    expect(CATALOG).toHaveLength(16);
    for (const id of CATALOG) {
      expect(mailDefinition(id)).toMatchObject({ recipient: 'seller', texts: TYPED_MAILS[id] });
      expect(mailDefinition(id).states).toBeUndefined();
    }
  });

  it('take the reason of an admin only in its own locked line, never in a subject', () => {
    for (const id of CATALOG) {
      for (const part of TYPED_MAILS[id].parts) {
        const allowed: readonly string[] = 'slots' in part ? (part.slots?.allowed ?? []) : [];
        if (part.id === 'reason') expect(part.lock).toBe('data');
        else expect(allowed).not.toContain('reason');
      }
    }
    const own = TYPED_MAILS['catalog.brand-proposal.turned-down'];
    const texts = Object.fromEntries(
      own.parts.filter(({ lock }) => lock === null).map(({ id, text }) => [id, text]),
    );
    const check = (words: Record<string, string>) =>
      checkEditedText('catalog.brand-proposal.turned-down', null, {
        texts: { ...texts, ...words },
        removed: [],
        added: [],
      });
    expect(check({}).fits).toBe(true);
    expect(check({ subject: 'Not accepted: {reason}' })).toEqual({
      fits: false,
      problems: [{ code: 'part.slots', part: 'subject' }],
    });
  });

  it('keep promises, limits, what a certificate counts for and the values locked', () => {
    const locked = (id: TypedMailId) =>
      TYPED_MAILS[id].parts.filter(({ lock }) => lock !== null).map((part) => part.id);
    expect(locked('catalog.certificate-expiry')).toEqual([
      'subject',
      'heading',
      'badge-basis',
      'after-expiry',
      'next-step',
    ]);
    // "Still on sale", and the words about replies that the footer goes by.
    expect(locked('catalog.missing-details')).toEqual([
      'greeting',
      'opening',
      'products',
      'questions',
    ]);
    // "Your product stays on sale", "goes through the normal review", "checked by us".
    for (const id of [
      'catalog.category-move',
      'catalog.variant-request.approved',
      'catalog.topic-suggestion.approved',
      'catalog.topic-suggestion.mapped',
    ] as const) {
      expect(locked(id)).toEqual(['next-step']);
    }
  });
});

describe('a mail about a decision', () => {
  const facts = { outcome: 'turned-down', name: 'Kiri', mergedInto: null } as const;

  it('leaves the reason out when there is none, without a gap', () => {
    const { text, document } = brandProposalMail({ ...facts, reason: null }, NONE);
    expect(text).not.toContain('Reason');
    expect(text).not.toContain('\n\n\n');
    expect(document!.blocks).toHaveLength(2);
    expect(brandProposalMail({ ...facts, reason: 'A product name' }, NONE).text).toContain(
      '\n\nReason: A product name\n\n',
    );
  });

  it('quotes a name or a reason that looks like a slot, and fills nothing in it', () => {
    const { text } = brandProposalMail({ ...facts, name: '{reason}', reason: '{brand} $&' }, NONE);
    expect(text).toContain('the brand "{reason}" you proposed');
    expect(text).toContain('Reason: {brand} $&');
  });

  it('names the suggested value or tag when the listed one has no name', () => {
    const asked = { status: 'approved', label: 'Kashmir', reason: null } as const;
    expect(
      attributeSuggestionMail({ ...asked, attributeName: 'Origin', optionLabel: null }, NONE).text,
    ).toContain('added to the list as "Kashmir"');
    expect(topicSuggestionMail({ ...asked, topicName: null }, NONE).text).toContain(
      'added to the list as "Kashmir"',
    );
  });

  it('is sent with the words in force, and keeps the reason', () => {
    const mail = variantRequestMail(
      { status: 'declined', productCode: 'P-9', described: 'Size: L', reason: 'Not sold' },
      editedWith('catalog.variant-request.declined', { subject: 'No new variant of {product}' }),
    );
    expect(mail.subject).toBe('No new variant of P-9');
    expect(mail.text).toContain('Reason: Not sold');
    expect(mail.document!.heading).toBe('No new variant of P-9');
  });
});

describe('categoryMoveMail', () => {
  it('names the product and both categories, each on one line without hidden characters', () => {
    const mail = categoryMoveMail(
      { productCode: 'P1\n', fromName: 'A\u202eB\r\nC', toName: '\u200bD' },
      NONE,
    );
    expect(mail.subject).toBe('The category of your product P1 changed');
    expect(mail.text).toContain('from the category "A B C" to "D"');
  });
});

describe.each(['Australia/Brisbane', 'Asia/Tokyo'])('certificateExpiryMail in %s', (zone) => {
  const lastDay = Temporal.PlainDate.from('2027-06-30');

  it('names the type, the count, the day and the zone', () => {
    const mail = certificateExpiryMail({ typeCode: 'halal\u202e', offers: 3, lastDay, zone }, NONE);
    expect(mail.subject).toBe('A certificate behind your halal badges expires on 2027-06-30');
    expect(mail.text).toContain('3 of your offers show the halal badge');
    expect(mail.text).toContain(`the end of 2027-06-30 (${zone} time)`);
    expect(mail.text).not.toMatch(/[\u202a-\u202e]/u);
    const one = certificateExpiryMail({ typeCode: 'halal', offers: 1, lastDay, zone }, NONE);
    expect(one.text).toContain('1 of your offers shows the halal badge');
  });
});

// The English text is approved by the owner (11 Nov 2026).
describe('missingDetailsMail', () => {
  const productsPage = 'https://seller.au.mondapac.test/products';
  const rice = { productName: 'Rice', missingLabels: ['Origin', 'Storage'] };
  const facts = { sellerName: 'Fresh Co', products: [rice], productsPage };

  it('names the count in the subject and the singular for one product', () => {
    expect(missingDetailsMail(facts, NONE).subject).toBe('1 of your products needs more details');
    expect(missingDetailsMail({ ...facts, products: [rice, rice] }, NONE).subject).toBe(
      '2 of your products need more details',
    );
  });

  it('lists only the given products and links to the filter; no price, deadline or threat', () => {
    const { text, document } = missingDetailsMail(facts, NONE);
    expect(text).toContain('Hi Fresh Co,');
    expect(text).toContain('- Rice: Origin, Storage');
    expect(text).toContain('still on sale');
    expect(text).not.toMatch(/\$|deadline|removed|removal|suspend/i);
    expect(document!.actions).toEqual([
      { label: 'Open your products', url: `${productsPage}?filter=missing-details` },
    ]);
  });

  it('greets without a name when the seller has none', () => {
    expect(missingDetailsMail({ ...facts, sellerName: null }, NONE).text).toMatch(/^Hi,\n/u);
  });

  it('keeps a name or a label from breaking the layout and shortens a long list', () => {
    const { text } = missingDetailsMail(
      {
        ...facts,
        sellerName: 'Fresh\nCo',
        products: [
          {
            productName: 'Rice\r\nBcc: x',
            missingLabels: Array.from({ length: 10 }, (_, i) => `D${i}`),
          },
        ],
      },
      NONE,
    );
    expect(text).toContain('Hi Fresh Co,');
    expect(text).toContain('- Rice Bcc: x: D0, D1, D2, D3, D4, D5, D6, D7, and 2 more');
  });

  it('shows each product on a line of its own, also in an edited mail without a paragraph', () => {
    const edited = editedWith('catalog.missing-details', {}, ['benefit']);
    const { document, text } = missingDetailsMail({ ...facts, products: [rice, rice] }, edited);
    const line = { kind: 'paragraph', text: '- Rice: Origin, Storage' };
    expect(document!.blocks.slice(2, 4)).toEqual([line, line]);
    expect(text).not.toContain('takes a minute');
  });
});

it('composes every sample without the optional reason', () => {
  for (const id of CATALOG) {
    const samples = { ...TYPED_MAILS[id].samples, reason: '' };
    expect(composeMail(id, TYPED_MAILS[id], samples).text).not.toMatch(/\{\w+\}|Reason/u);
  }
});

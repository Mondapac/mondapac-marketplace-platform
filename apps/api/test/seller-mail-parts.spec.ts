// The mails of `catalog` to sellers as typed parts (email texts plan PR 2.3): what the seller receives is
// pinned byte by byte. The snapshot holds the subject, the plain text and the SHA-256 of the HTML as they
// leave the transport. It was made with the code of before the parts, so a changed snapshot is a
// changed mail or a changed layout of the email standard.
import { createHash } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  attributeSuggestionMail,
  brandProposalMail,
  categoryMoveMail,
  certificateExpiryMail,
  missingDetailsMail,
  topicSuggestionMail,
  variantRequestMail,
  type SellerMail,
} from '../src/modules/catalog/application/seller-mails';
import {
  approvedMail,
  changesRequestedMail as certificateChangesMail,
  declinedMail,
  expiredMail,
  expiryWarningMail,
  issuerAddedMail,
  issuerDerecognisedMail,
  issuerNotAcceptedMail,
  revokedMail,
} from '../src/modules/certification/domain/decision-mail';
import { activityRequestMail } from '../src/modules/sellers/domain/activity-request-mail';
import { aiAccessEnabledMail } from '../src/modules/sellers/domain/ai-access-mail';
import { applicationReceiptMail } from '../src/modules/sellers/domain/application-receipt-mail';
import { changesRequestedMail } from '../src/modules/sellers/domain/changes-requested-mail';
import { LaidOutMailTransport } from '../src/platform/mail/layout/laid-out-mail-transport';
import type { OutgoingMail } from '../src/platform/mail/mail-transport';
import { TYPED_MAILS } from '../src/platform/mail/texts/mail-registry';
import { NO_EDITED_TEXTS } from '../src/platform/mail/texts/mail-texts-in-force';

const { marketId } = testMarketContext('AU', 'default');
const PANEL = 'https://seller.au.mondapac.test';
/** Names with characters that HTML, a slot or a label could trip over. */
const ODD = 'Büyük {reason} <b> & "Sons": No. 5 $&';

function mails(): Readonly<Record<string, SellerMail>> {
  const brand = { name: 'Sunrise Dates', mergedInto: null, reason: null };
  const value = {
    attributeName: 'Origin',
    label: 'Kashmir',
    optionLabel: null,
    reason: null,
  };
  const topic = { label: 'Ramadan', topicName: null, reason: null };
  const variant = { productCode: 'P-7K3D9Q', described: 'Size: 1 kg', reason: null };
  const reason = 'Already covered. Pick "Other", please';
  const expiry = {
    typeCode: 'halal',
    offers: 3,
    lastDay: Temporal.PlainDate.from('2026-12-31'),
    zone: 'Australia/Brisbane',
  };
  const tea = { productName: 'Loose black tea, 500 g', missingLabels: ['Origin', 'Caffeine'] };
  const missing = { sellerName: 'Sam', products: [tea], productsPage: `${PANEL}/products` };
  return {
    'brand-proposal.approved': brandProposalMail(
      { ...brand, outcome: 'approved' },
      NO_EDITED_TEXTS,
    ),
    'brand-proposal.approved:odd': brandProposalMail(
      { ...brand, name: ODD, outcome: 'approved' },
      NO_EDITED_TEXTS,
    ),
    'brand-proposal.merged': brandProposalMail(
      {
        ...brand,
        outcome: 'merged',
        mergedInto: 'Sunrise',
      },
      NO_EDITED_TEXTS,
    ),
    'brand-proposal.turned-down': brandProposalMail(
      { ...brand, outcome: 'turned-down' },
      NO_EDITED_TEXTS,
    ),
    'brand-proposal.turned-down:reason': brandProposalMail(
      {
        ...brand,
        outcome: 'turned-down',
        reason,
      },
      NO_EDITED_TEXTS,
    ),
    'brand-proposal.turned-down:odd': brandProposalMail(
      {
        ...brand,
        name: ODD,
        outcome: 'turned-down',
        reason: ODD,
      },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.approved': attributeSuggestionMail(
      {
        ...value,
        status: 'approved',
        optionLabel: 'Kashmir (India)',
      },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.approved:no-name': attributeSuggestionMail(
      { ...value, status: 'approved' },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.mapped': attributeSuggestionMail(
      {
        ...value,
        status: 'mapped',
        optionLabel: 'India',
      },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.mapped:no-name': attributeSuggestionMail(
      { ...value, status: 'mapped' },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.rejected': attributeSuggestionMail(
      { ...value, status: 'rejected' },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.rejected:reason': attributeSuggestionMail(
      {
        ...value,
        status: 'rejected',
        reason,
      },
      NO_EDITED_TEXTS,
    ),
    'attribute-suggestion.rejected:odd': attributeSuggestionMail(
      {
        ...value,
        attributeName: ODD,
        label: ODD,
        status: 'rejected',
        reason: ODD,
      },
      NO_EDITED_TEXTS,
    ),
    'topic-suggestion.approved': topicSuggestionMail(
      {
        ...topic,
        status: 'approved',
        topicName: 'Ramadan specials',
      },
      NO_EDITED_TEXTS,
    ),
    'topic-suggestion.approved:no-name': topicSuggestionMail(
      {
        ...topic,
        status: 'approved',
      },
      NO_EDITED_TEXTS,
    ),
    'topic-suggestion.mapped': topicSuggestionMail(
      {
        ...topic,
        status: 'mapped',
        topicName: 'Ramadan specials',
      },
      NO_EDITED_TEXTS,
    ),
    'topic-suggestion.mapped:no-name': topicSuggestionMail(
      { ...topic, status: 'mapped' },
      NO_EDITED_TEXTS,
    ),
    'topic-suggestion.rejected': topicSuggestionMail(
      { ...topic, status: 'rejected' },
      NO_EDITED_TEXTS,
    ),
    'topic-suggestion.rejected:reason': topicSuggestionMail(
      {
        ...topic,
        status: 'rejected',
        reason,
      },
      NO_EDITED_TEXTS,
    ),
    'variant-request.approved': variantRequestMail(
      { ...variant, status: 'approved' },
      NO_EDITED_TEXTS,
    ),
    'variant-request.mapped': variantRequestMail({ ...variant, status: 'mapped' }, NO_EDITED_TEXTS),
    'variant-request.declined': variantRequestMail(
      { ...variant, status: 'declined' },
      NO_EDITED_TEXTS,
    ),
    'variant-request.declined:reason': variantRequestMail(
      {
        ...variant,
        status: 'declined',
        reason,
      },
      NO_EDITED_TEXTS,
    ),
    'category-move': categoryMoveMail(
      {
        productCode: 'P-7K3D9Q',
        fromName: 'Tea',
        toName: 'Black tea',
      },
      NO_EDITED_TEXTS,
    ),
    'category-move:odd': categoryMoveMail(
      {
        productCode: 'P-1\n',
        fromName: ODD,
        toName: 'A\u202eB\r\nC',
      },
      NO_EDITED_TEXTS,
    ),
    'certificate-expiry': certificateExpiryMail(expiry, NO_EDITED_TEXTS),
    'certificate-expiry:one': certificateExpiryMail({ ...expiry, offers: 1 }, NO_EDITED_TEXTS),
    'missing-details': missingDetailsMail(missing, NO_EDITED_TEXTS),
    'missing-details:several': missingDetailsMail(
      {
        ...missing,
        products: [
          tea,
          { productName: `${ODD}\r\nBcc: x`, missingLabels: ['Origin'] },
          {
            productName: 'Rice',
            missingLabels: Array.from({ length: 10 }, (_, i) => `Detail ${i}`),
          },
        ],
      },
      NO_EDITED_TEXTS,
    ),
    'missing-details:no-name': missingDetailsMail(
      { ...missing, sellerName: null },
      NO_EDITED_TEXTS,
    ),
  };
}

/** The mails of `certification` and `sellers` (PR 2.4). */
function certificateAndStoreMails(): Readonly<Record<string, SellerMail>> {
  const halal = { typeCode: 'halal' };
  const reasonLabel = 'The scan is not readable';
  const oddType = { typeCode: 'A\u202eB\r\n{reason} <b> & $&' };
  const receipt = {
    resubmission: false,
    submittedAt: '25 December 2026 at 11:00 am AEST',
    signInPage: `${PANEL}/sign-in`,
  };
  const activity = { main: 'Grocery', others: ['Butcher', 'Bakery'], reason: null };
  const O = <T extends { subject: string; text: string }>(mail: T) =>
    ({
      mail: 'x',
      family: 'account',
      subject: mail.subject,
      text: mail.text,
    }) as unknown as SellerMail;
  return {
    'certificate.approved': O(approvedMail(halal)),
    'certificate.approved:odd': O(approvedMail(oddType)),
    'certificate.changes-requested': O(certificateChangesMail({ ...halal, reasonLabel })),
    'certificate.changes-requested:no-reason': O(
      certificateChangesMail({ ...halal, reasonLabel: null }),
    ),
    'certificate.declined': O(declinedMail({ ...halal, reasonLabel })),
    'certificate.declined:no-reason': O(declinedMail({ ...halal, reasonLabel: null })),
    'certificate.revoked': O(revokedMail({ ...halal, reasonLabel })),
    'certificate.revoked:no-reason': O(revokedMail({ ...halal, reasonLabel: null })),
    'certificate.revoked:odd': O(revokedMail({ ...oddType, reasonLabel: ODD })),
    'certificate.issuer-added': O(issuerAddedMail(halal)),
    'certificate.issuer-not-accepted': O(issuerNotAcceptedMail({ ...halal, reasonLabel })),
    'certificate.issuer-not-accepted:no-reason': O(
      issuerNotAcceptedMail({ ...halal, reasonLabel: null }),
    ),
    'certificate.expiry-warning': O(
      expiryWarningMail({ ...halal, expiryDate: '2026-12-31', submitBy: '2026-12-17' }),
    ),
    'certificate.expiry-warning:now': O(
      expiryWarningMail({ ...halal, expiryDate: '2026-12-31', submitBy: null }),
    ),
    'certificate.expired': O(expiredMail({ ...halal, expiryDate: '2026-12-31' })),
    'certificate.issuer-derecognised': O(
      issuerDerecognisedMail({ ...halal, issuerName: 'Example Halal Council' }),
    ),
    'certificate.issuer-derecognised:odd': O(
      issuerDerecognisedMail({ ...oddType, issuerName: `${ODD}\r\nBcc: x` }),
    ),
    'store.application-receipt': O(applicationReceiptMail(receipt)),
    'store.application-receipt:no-page': O(
      applicationReceiptMail({ ...receipt, signInPage: null }),
    ),
    'store.application-receipt:again': O(
      applicationReceiptMail({ ...receipt, resubmission: true }),
    ),
    'store.changes-requested': O(changesRequestedMail({ signInPage: `${PANEL}/sign-in` })),
    'store.changes-requested:no-page': O(changesRequestedMail({ signInPage: null })),
    'store.ai-access-enabled': O(aiAccessEnabledMail()),
    'store.activity-approved': O(activityRequestMail({ ...activity, outcome: 'approved' })),
    'store.activity-approved:none': O(
      activityRequestMail({ outcome: 'approved', main: null, others: [], reason: null }),
    ),
    'store.activity-turned-down': O(
      activityRequestMail({
        ...activity,
        outcome: 'turned-down',
        reason: 'Please add your food business licence to your documents first.',
      }),
    ),
    'store.activity-turned-down:no-reason': O(
      activityRequestMail({ ...activity, outcome: 'turned-down' }),
    ),
    'store.activity-turned-down:lines': O(
      activityRequestMail({
        ...activity,
        main: ODD,
        outcome: 'turned-down',
        reason: `${ODD}\n\nPlease send it again, with the licence`,
      }),
    ),
  };
}

async function layOut(mail: SellerMail): Promise<OutgoingMail> {
  const sent: OutgoingMail[] = [];
  const adapter = {
    send: (outgoing: OutgoingMail) => {
      sent.push(outgoing);
      return Promise.resolve();
    },
  };
  await new LaidOutMailTransport(adapter, () =>
    Promise.resolve({
      locale: 'en-AU',
      html: true,
      assetBaseUrl: 'https://a.test/l',
      supportEmail: 's@x.test',
      companyLine: 'C',
      linkOrigins: [PANEL],
    }),
  ).send({
    ...mail,
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    marketId,
  });
  return sent[0]!;
}

it('covers every mail of catalog', () => {
  const ids = Object.keys(TYPED_MAILS).filter((id) => id.startsWith('catalog.'));
  expect(new Set(Object.values(mails()).map(({ mail }) => mail))).toEqual(new Set(ids));
});

describe.each(Object.entries({ ...mails(), ...certificateAndStoreMails() }))(
  '%s',
  (_name, mail) => {
    it('is what the seller got before, byte by byte', async () => {
      const { subject, text, html } = await layOut(mail);
      expect({
        subject,
        text,
        htmlSha256: createHash('sha256').update(html!).digest('hex'),
      }).toMatchSnapshot();
    });
  },
);

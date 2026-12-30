// The mails of `catalog`, `certification` and `sellers` to sellers as typed parts (email texts plan PRs 2.3
// and 2.4): what the seller receives is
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
  taxCorrectionMail,
  topicSuggestionMail,
  variantRequestMail,
  type SellerMail,
} from '../src/modules/catalog/application/seller-mails';
import {
  certificateDecisionMail,
  expiredMail,
  expiryWarningMail,
  issuerDerecognisedMail,
  issuerRequestMail,
} from '../src/modules/certification/application/seller-mails';
import {
  activityRequestMail,
  aiAccessEnabledMail,
  applicationReceiptMail,
  applicationReminderMail,
  areaOpenMail,
  areaWaitingConfirmMail,
  changesRequestedMail,
  payoutAccountMail,
  sellerTermsMail,
  taxDifferenceMail,
} from '../src/modules/sellers/application/seller-mails';
import { LaidOutMailTransport } from '../src/platform/mail/layout/laid-out-mail-transport';
import type { OutgoingMail } from '../src/platform/mail/mail-transport';
import { MAILS_WITH_PARTS } from '../src/platform/mail/texts/mail-registry';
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
  const corrected = {
    productCode: 'P-7K3D9Q',
    name: 'Loose black tea, 500 g',
    fromTaxCode: 'taxable',
    toTaxCode: 'gst_free',
  };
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
    'tax-correction': taxCorrectionMail({ products: [corrected] }, NO_EDITED_TEXTS),
    'tax-correction:many': taxCorrectionMail(
      {
        products: [
          { ...corrected, name: null },
          { ...corrected, name: ODD },
          ...Array.from({ length: 50 }, () => corrected),
        ],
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
  const NONE = NO_EDITED_TEXTS;
  const halal = { typeCode: 'halal', reasonLabel: null };
  const reasonLabel = 'The scan is not readable';
  const oddType = 'A\u202eB\r\n{reason} <b> & $&';
  const receipt = {
    resubmission: false,
    submittedAt: '25 December 2026 at 11:00 am AEST',
    answerBy: null,
    signInPage: `${PANEL}/sign-in`,
  };
  const activity = { main: 'Grocery', others: ['Butcher', 'Bakery'], reason: null };
  const turnedDown = { ...activity, outcome: 'turned-down' } as const;
  const decision = (
    outcome: Parameters<typeof certificateDecisionMail>[0]['decision'],
    facts: Partial<Parameters<typeof certificateDecisionMail>[0]> = {},
  ) => certificateDecisionMail({ ...halal, ...facts, decision: outcome }, NONE);
  const expiry = { typeCode: 'halal', expiryDate: '2026-12-31' };
  return {
    'certificate.approved': decision('approved'),
    'certificate.approved:odd': decision('approved', { typeCode: oddType }),
    'certificate.changes-requested': decision('changes-requested', { reasonLabel }),
    'certificate.changes-requested:no-reason': decision('changes-requested'),
    'certificate.declined': decision('declined', { reasonLabel }),
    'certificate.declined:no-reason': decision('declined'),
    'certificate.revoked': decision('revoked', { reasonLabel }),
    'certificate.revoked:no-reason': decision('revoked'),
    'certificate.revoked:odd': decision('revoked', { typeCode: oddType, reasonLabel: ODD }),
    'certificate.issuer-added': issuerRequestMail({ ...halal, outcome: 'issuer-added' }, NONE),
    'certificate.issuer-not-accepted': issuerRequestMail(
      { ...halal, outcome: 'not-accepted', reasonLabel },
      NONE,
    ),
    'certificate.issuer-not-accepted:no-reason': issuerRequestMail(
      { ...halal, outcome: 'not-accepted' },
      NONE,
    ),
    'certificate.expiry-warning': expiryWarningMail({ ...expiry, submitBy: '2026-12-17' }, NONE),
    'certificate.expiry-warning:now': expiryWarningMail({ ...expiry, submitBy: null }, NONE),
    'certificate.expired': expiredMail(expiry, NONE),
    'certificate.issuer-derecognised': issuerDerecognisedMail(
      { typeCode: 'halal', issuerName: 'Example Halal Council' },
      NONE,
    ),
    'certificate.issuer-derecognised:odd': issuerDerecognisedMail(
      { typeCode: oddType, issuerName: `${ODD}\r\nBcc: x` },
      NONE,
    ),
    'store.application-receipt': applicationReceiptMail(receipt, NONE),
    'store.application-receipt:no-page': applicationReceiptMail(
      { ...receipt, signInPage: null },
      NONE,
    ),
    'store.application-receipt:answer-by': applicationReceiptMail(
      { ...receipt, answerBy: 'Wednesday 30 December (AEST)' },
      NONE,
    ),
    'store.application-receipt:again': applicationReceiptMail(
      { ...receipt, resubmission: true },
      NONE,
    ),
    'store.changes-requested': changesRequestedMail({ signInPage: `${PANEL}/sign-in` }, NONE),
    'store.changes-requested:no-page': changesRequestedMail({ signInPage: null }, NONE),
    'store.application-reminder:unfinished': applicationReminderMail(
      {
        standing: { kind: 'step', step: 3 },
        signInPage: `${PANEL}/sign-in`,
        stopPage: `${PANEL}/stop-reminders#r1.x`,
      },
      NONE,
    ),
    'store.application-reminder:ready': applicationReminderMail(
      {
        standing: { kind: 'ready' },
        signInPage: `${PANEL}/sign-in`,
        stopPage: `${PANEL}/stop-reminders#r1.x`,
      },
      NONE,
    ),
    'store.area-waiting-confirm': areaWaitingConfirmMail(
      { postcode: '4119', link: 'https://storefront.au.mondapac.test/sell/waiting-list#w1.x' },
      NONE,
    ),
    'store.area-open': areaOpenMail(
      { postcode: '4119', signUpPage: 'https://storefront.au.mondapac.test/sell' },
      NONE,
    ),
    ...Object.fromEntries(
      (
        [
          'asked',
          'asked-stops',
          'asked-while-stopped',
          'reminder',
          'reminder-stops',
          'stopped',
        ] as const
      ).map((state) => [
        `store.seller-terms:${state}`,
        sellerTermsMail(
          { state, lastDay: 'Tuesday 26 January (AEST)', signInPage: `${PANEL}/sign-in` },
          NONE,
        ),
      ]),
    ),
    ...Object.fromEntries(
      (['asked', 'asked-stops', 'reminder', 'reminder-stops', 'stopped', 'review'] as const).map(
        (state) => [
          `store.payout-account:${state}`,
          payoutAccountMail(
            { state, lastDay: 'Tuesday 26 January (AEST)', signInPage: `${PANEL}/sign-in` },
            NONE,
          ),
        ],
      ),
    ),
    'store.tax-difference-warns': taxDifferenceMail(
      { buying: 'warns', settleBy: 'Sunday 10 January (AEST)', signInPage: `${PANEL}/sign-in` },
      NONE,
    ),
    'store.tax-difference-may-close': taxDifferenceMail(
      { buying: 'may-close', settleBy: 'Sunday 10 January (AEST)', signInPage: `${PANEL}/sign-in` },
      NONE,
    ),
    'store.tax-difference-closed:no-day-no-page': taxDifferenceMail(
      { buying: 'closed', settleBy: null, signInPage: null },
      NONE,
    ),
    'store.ai-access-enabled': aiAccessEnabledMail(NONE),
    'store.activity-approved': activityRequestMail({ ...activity, outcome: 'approved' }, NONE),
    'store.activity-approved:none': activityRequestMail(
      { outcome: 'approved', main: null, others: [], reason: null },
      NONE,
    ),
    'store.activity-turned-down': activityRequestMail(
      {
        ...turnedDown,
        reason: 'Please add your food business licence to your documents first.',
      },
      NONE,
    ),
    'store.activity-turned-down:no-reason': activityRequestMail(turnedDown, NONE),
    'store.activity-turned-down:lines': activityRequestMail(
      {
        ...turnedDown,
        main: ODD,
        reason: `${ODD}\n\nPlease send it again, with the licence`,
      },
      NONE,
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
      trackingHosts: [],
    }),
  ).send({
    ...mail,
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    marketId,
  });
  return sent[0]!;
}

it('covers every mail of catalog, certification and sellers', () => {
  const ids = MAILS_WITH_PARTS.filter((id) => /^(catalog|certification|sellers)\./u.test(id));
  const composed = Object.values({ ...mails(), ...certificateAndStoreMails() });
  expect(new Set(composed.map(({ mail }) => mail))).toEqual(new Set(ids));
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

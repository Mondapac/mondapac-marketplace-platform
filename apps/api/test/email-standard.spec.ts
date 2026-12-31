// The Mondapac email standard v1.0 (docs/design/email-standard.md) over EVERY mail the platform
// sends: each text of notifications, identity, catalog and certification is laid out through the
// one transport every module gets, and the result is checked against the standard's skeleton
// (S1 to S9), its copy rules and its technical rules. A new mail template belongs in the list
// below; the definition of done of a new mail (standard section 11) names this spec.
//
// EMAIL_PREVIEW_DIR=<dir> writes each laid-out mail (.html and .txt) there, for review in a
// browser or a mail client.
import { commissionChangeMails } from './support/commission-change-samples';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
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
import { renderMail } from '../src/modules/notifications/application/typed-mail';
import {
  emailSendingTestMail,
  mailTextChangedMail,
  offerQueueBacklogMail,
  seoIndexingChangedMail,
  supportMessageMail,
} from '../src/modules/notifications/application/admin-mails';
import {
  firstProductLiveMail,
  noProductYetMail,
  payoutAccountChangedMail,
  payoutAccountReminderMail,
  sellerNewOrderMail,
  sellerOrderDisputedMail,
} from '../src/modules/notifications/application/seller-mails';
import {
  attributeSuggestionMail,
  brandProposalMail,
  categoryMoveMail,
  certificateExpiryMail,
  missingDetailsMail,
  taxCorrectionMail,
  topicSuggestionMail,
  variantRequestMail,
} from '../src/modules/catalog/application/seller-mails';
import type { IdentityMail } from '../src/modules/identity/application/ports/identity-mails';
import { CatalogueMailComposer } from '../src/modules/identity/infrastructure/mail/mail-catalogue';
import {
  renderTemplate,
  TEMPLATE_FAMILY,
  type TemplateId,
} from '../src/modules/notifications/domain/message-templates';
import { loadLocaleCatalogues } from '../src/platform/i18n/locale-catalogues';
import {
  LaidOutMailTransport,
  mailLayoutSettings,
} from '../src/platform/mail/layout/laid-out-mail-transport';
import {
  EMAIL_COLOR,
  EMAIL_FAMILY,
  EMAIL_NOTICE,
  MAIL_FAMILIES,
  MARKETING_TOPIC_LABEL,
  type MailFamily,
  type MarketingTopic,
} from '../src/platform/mail/layout/email-tokens';
import type { MailDocument } from '../src/platform/mail/layout/mail-document';
import type { OutgoingMail } from '../src/platform/mail/mail-transport';
import { withFooterLines } from '../src/platform/mail/texts/compose-mail';
import { NO_EDITED_TEXTS } from '../src/platform/mail/texts/mail-texts-in-force';
import {
  mailDefinition,
  MAILS,
  MAILS_WITH_PARTS,
  OUTSIDE_MAILS,
  SHARED_MAIL_TEXTS,
  TRANSLATED_MAILS,
  type MailId,
  type RegisteredMailId,
  type TypedMailId,
} from '../src/platform/mail/texts/mail-registry';
import { MAIL_PARTS as AUTOMATIC_MAILS } from '../src/platform/mail/texts/parts/automatic-mails';
import { MAIL_PARTS as CREDIT_MAILS } from '../src/platform/mail/texts/parts/credit-mails';
import { MAIL_PARTS as LEGAL_MAILS } from '../src/platform/mail/texts/parts/legal-mails';
import { MAIL_PARTS as POINTS_MAILS } from '../src/platform/mail/texts/parts/points-mails';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import {
  creditSettledMail,
  creditTakenBackMail,
} from '../src/modules/notifications/application/credit-settled-mail';
import { pointsEndingMail } from '../src/modules/notifications/application/points-ending-mail';
import { termsChangeMail } from '../src/modules/notifications/application/terms-change-mail';
import { pointsChangeMail } from '../src/modules/notifications/application/points-change-mail';
import { composeEmailText } from '../src/modules/marketing/application/campaign-email-text';
import { CAMPAIGN_EMAIL_KINDS } from '../src/modules/marketing/domain/campaign-email';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS } from './support/mail-texts';
import {
  TEST_LOCALE_CONFIG_DIRS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from './support/test-config';

const REPO = join(__dirname, '..', '..', '..');
const AU = testMarketContext('AU', 'default');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const composer = new CatalogueMailComposer(
  markets,
  loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS),
  NO_EDITED_MAIL_TEXTS,
  NO_MAIL_TRANSLATIONS,
);
const ORDER_URL = 'https://www.mondapac.com.au/account/orders/0193a1b2-c3d4';
const LINK_URL = 'https://www.mondapac.com.au/account/confirm-email#ml1_TOKEN';
const AT = Temporal.Instant.from('2026-12-05T10:45:00Z');

interface Sample {
  readonly mail: MailId;
  /** What happened, for a mail that has states in the registry. */
  readonly state?: string;
  readonly name: string;
  readonly family: MailFamily;
  readonly subject: string;
  readonly text: string;
  readonly document?: MailDocument;
  readonly listUnsubscribe?: string;
  readonly marketingTopic?: MarketingTopic;
}

type LaterSample = readonly [name: string, compose: () => Promise<Sample>];

const NOTIFICATION_VALUES: Readonly<Record<string, string>> = {
  reference: 'MP-24F7-K9Q2',
  items: '- Saffron threads, 4 g x 1\n- Loose black tea, 500 g x 2',
  orderUrl: ORDER_URL,
  carrier: 'Australia Post',
  trackingNumber: 'AP1234567890',
  units: '2',
  amount: 'A$24.00',
  reason: 'item damaged in transit',
  lineCount: '3',
  cartUrl: 'https://www.mondapac.com.au/cart',
  reviewsUrl: 'https://www.mondapac.com.au/account/reviews',
  senderName: 'Mondapac',
  unsubscribeUrl: 'https://www.mondapac.com.au/email/unsubscribe?token=u1.abc',
  contactEmail: 'support@mondapac.com.au',
  marketId: 'AU',
  count: '12',
  language: 'en',
  title: 'Fresh dates are here',
  body: 'From shops near you, until Thursday.',
  pageUrl: 'https://www.mondapac.com.au/go/fresh-dates',
};

function notificationSamples(): Sample[] {
  return (Object.keys(TEMPLATE_FAMILY) as TemplateId[])
    .filter((id) => id !== 'marketing-footer')
    .map((id) => {
      const mail = renderTemplate(id, 'en-AU', NOTIFICATION_VALUES);
      return {
        mail: `notifications.${id}` as MailId,
        name: `notifications-${id}`,
        family: mail.family,
        subject: mail.subject,
        text: mail.text,
      };
    });
}

/** The mails of `notifications` to sellers, admins and support (email texts plan PR 2.2). */
function noticeSamples(): Sample[] {
  const panelUrl = 'https://seller.au.mondapac.test/sign-in';
  const reference = 'MP-24F7-K9Q2-1';
  const tea = 'Loose black tea, 500 g';
  return [
    sellerNewOrderMail({ reference, lines: [{ name: tea, quantity: 2 }] }, NO_EDITED_TEXTS),
    sellerOrderDisputedMail({ reference }, NO_EDITED_TEXTS),
    firstProductLiveMail({ productName: tea, panelUrl }, NO_EDITED_TEXTS),
    payoutAccountChangedMail({ panelUrl }, NO_EDITED_TEXTS),
    payoutAccountReminderMail({ panelUrl }, NO_EDITED_TEXTS),
    noProductYetMail({ panelUrl }, NO_EDITED_TEXTS),
    ...Object.values(commissionChangeMails(panelUrl)),
    offerQueueBacklogMail(
      { reason: 'both', limits: { count: 50, hours: 24 }, count: 51, hours: 30, marketId: 'AU' },
      NO_EDITED_TEXTS,
    ),
    seoIndexingChangedMail({ indexing: 'on', version: 7, marketId: 'AU' }, NO_EDITED_TEXTS),
    emailSendingTestMail('AU'),
    mailTextChangedMail({
      action: 'published',
      emails: 'Order confirmation',
      changedByName: 'Ada Admin',
      at: Temporal.Instant.from('2026-12-26T00:30:00Z'),
      timezone: 'Australia/Brisbane',
      marketId: 'AU',
    }),
    supportMessageMail(
      {
        name: 'Sara Ahmadi',
        email: 'sara@example.com',
        orderReference: 'MP-10482',
        topic: 'order-problem',
        message: 'One jar arrived broken.',
      },
      NO_EDITED_TEXTS,
    ),
  ].map((mail) => ({ ...mail, name: mail.mail.replace('notifications.', 'notifications-') }));
}

/** The customer mails with typed parts, every optional part shown; those with values of their own are below. */
function typedSamples(): Sample[] {
  const footer = renderTemplate('marketing-footer', 'en-AU', NOTIFICATION_VALUES).text;
  const own: readonly string[] = [AUTOMATIC_MAILS, CREDIT_MAILS, POINTS_MAILS, LEGAL_MAILS].flatMap(
    Object.keys,
  );
  const ids = (Object.keys(TRANSLATED_MAILS) as TypedMailId[]).filter(
    (id) => id.startsWith('notifications.') && !own.includes(id),
  );
  return ids.map((id) => {
    const mail = renderMail(id, NOTIFICATION_VALUES, undefined, NO_EDITED_TEXTS);
    const marketing = mail.family === 'marketing';
    return {
      mail: id,
      name: id.replace('notifications.', 'notifications-'),
      family: mail.family,
      subject: mail.subject,
      // As marketing-mail-flow appends the footer.
      text: marketing ? `${mail.text.replace(/\s+$/u, '')}\n${footer}\n` : mail.text,
      document: marketing ? withFooterLines(mail.document, footer) : mail.document,
      ...(marketing ? { listUnsubscribe: 'https://api.mondapac.com.au/u?token=u1.abc' } : {}),
      // As send-review-requests names its topic.
      ...(id.includes('.review-request') ? { marketingTopic: 'order' as const } : {}),
    };
  });
}

/** The automatic emails (marketing PR 5.4), with and without the rows that can be left out. */
function automaticSamples(): Sample[] {
  const footer = renderTemplate('marketing-footer', 'en-AU', NOTIFICATION_VALUES).text;
  const shopUrl = 'https://www.mondapac.com.au/';
  const rewardsUrl = 'https://www.mondapac.com.au/account/rewards';
  const day = 'Sunday 3 January 2027 at 11:59 pm AEST';
  const cases = {
    welcome: ['welcome', { shopUrl }],
    'welcome-offer': ['welcome-offer', { shopUrl, discount: '$8.00', minimum: '$30.00' }],
    'welcome-offer-capped': ['welcome-offer', { shopUrl, discount: '10%', cap: '$15.00' }],
    'coupon-ending': ['coupon-ending', { rewardsUrl, endsAt: day }],
    'coupons-ending': ['coupons-ending', { rewardsUrl, count: '3', endsAt: day }],
    'win-back': ['win-back', { shopUrl }],
  } as const;
  return Object.entries(cases).map(([name, [id, values]]) => {
    const mail = renderMail(`notifications.${id}`, values, undefined, NO_EDITED_TEXTS);
    return {
      mail: mail.mail,
      name: `notifications-${name}`,
      family: mail.family,
      subject: mail.subject,
      text: `${mail.text.replace(/\s+$/u, '')}\n${footer}\n`,
      document: withFooterLines(mail.document, footer),
      listUnsubscribe: 'https://api.mondapac.com.au/u?token=u1.abc',
      marketingTopic: 'offers',
    };
  });
}

/** The mail about a change of the points program (marketing PR 6.2), with a row of each kind. */
function pointsChangeSamples(): Sample[] {
  const reward = {
    id: 'r' as Id<'LoyaltyReward'>,
    on: true,
    points: 500,
    perMonth: null,
    perYear: null,
    benefit: { kind: 'COUPON', amountMinor: 500n, minSpendMinor: 4000n, days: 30 },
  } as const;
  const mail = pointsChangeMail({
    notice: {
      version: 2,
      startsAt: Temporal.Instant.from('2027-02-25T13:00:00Z'),
      timeZone: 'Australia/Sydney',
      currency: 'AUD',
      pointsName: 'Mondapoint',
      changes: [
        {
          kind: 'RATE',
          planId: 'gold',
          otherPlanIds: [],
          fromMinor: 0n,
          belowMinor: null,
          before: 200,
          after: 175,
        },
        { kind: 'REWARD_WORSE', before: reward, after: { ...reward, points: 600 } },
        {
          kind: 'REWARD_REMOVED',
          reward: { ...reward, benefit: { kind: 'STORE_CREDIT', amountMinor: 500n } },
        },
        { kind: 'LIFE', before: 12, after: 9 },
      ],
      planNames: new Map([['gold', 'Gold']]),
    },
    pointsUrl: 'https://www.mondapac.com.au/account/rewards',
    edited: NO_EDITED_TEXTS,
    locale: 'en-AU',
  });
  return [{ name: 'notifications-points-change', ...mail }];
}

/** The mail about a new version of the Terms of use (lawyer's answer 24). */
function termsChangeSamples(): Sample[] {
  const mail = termsChangeMail({
    appliesFrom: Temporal.PlainDate.from('2027-02-26'),
    termsUrl: 'https://www.mondapac.com.au/terms',
    locale: 'en-AU',
    edited: NO_EDITED_TEXTS,
  });
  return [{ name: 'notifications-terms-change', ...mail }];
}

/** The reminder that unused points end (marketing PR 6.7). */
function pointsEndingSamples(): Sample[] {
  const mail = pointsEndingMail({
    ending: { points: 1240n, endsAt: Temporal.Instant.from('2027-03-12T13:00:00Z'), months: 12 },
    pointsName: 'Mondapoint',
    timeZone: 'Australia/Sydney',
    pointsUrl: 'https://www.mondapac.com.au/account/rewards',
    edited: NO_EDITED_TEXTS,
    locale: 'en-AU',
  });
  return [{ name: 'notifications-points-ending', ...mail }];
}

/** The mails about store credit: settled before the account is deleted, or taken back by an admin. */
function creditSettledSamples(): Sample[] {
  const mail = creditSettledMail({
    settled: {
      promo: { amount: 500n, currency: 'AUD' },
      refund: { amount: 1200n, currency: 'AUD' },
      refundOutcome: 'paid-back',
    },
    edited: NO_EDITED_TEXTS,
    locale: 'en-AU',
  });
  const takenBack = creditTakenBackMail({
    takenBack: {
      amount: { amount: 500n, currency: 'AUD' },
      available: { amount: 1200n, currency: 'AUD' },
    },
    edited: NO_EDITED_TEXTS,
    locale: 'en-AU',
  });
  return [
    { name: 'notifications-credit-settled', ...mail },
    { name: 'notifications-credit-taken-back', ...takenBack },
  ];
}

/** The mails of identity, by name: the composer reads the edited texts first, so each comes later. */
function identitySamples(): readonly LaterSample[] {
  const pairs = MAILS_WITH_PARTS.filter((id) => id.startsWith('identity.mail.')).map((id) =>
    id.replace(/^identity\.mail\./u, ''),
  );
  const samples: LaterSample[] = [];
  for (const pair of pairs) {
    const [template, population] = pair.split('.') as [string, string];
    const variants: Record<string, unknown>[] =
      template === 'second-factor-changed'
        ? [{ change: 'replaced' }, { change: 'reset' }, { change: 'locked' }]
        : template === 'welcome'
          ? [{ approvalRequired: true }, { approvalRequired: false }]
          : [{}];
    for (const variant of variants) {
      const mail = {
        template,
        population,
        url: LINK_URL,
        lifetimeMinutes: 1440,
        changedAt: AT,
        requestedAt: AT,
        code: '482913',
        maskedEmail: 's***@example.com',
        reason: 'The ABN does not match the business name.',
        ...variant,
      } as unknown as IdentityMail;
      const state =
        variant['change'] ?? (variant['approvalRequired'] === false ? 'no-approval' : 'approval');
      const suffix = Object.values(variant).map(String).join('-');
      const name = `identity-${template}-${population}${suffix === '' ? '' : `-${suffix}`}`;
      samples.push([
        name,
        async () => {
          const composed = await composer.compose(AU, mail);
          return {
            mail: composed.mail,
            ...(Object.keys(variant).length === 0 ? {} : { state: state as string }),
            name,
            family: composed.family,
            subject: composed.subject,
            text: composed.text,
            document: composed.document,
          };
        },
      ]);
    }
  }
  return samples;
}

function sellerNoticeSamples(): Sample[] {
  const account = (
    name: string,
    id: MailId,
    mail: { subject: string; text: string; document?: MailDocument },
    state?: string,
  ): Sample => ({
    mail: id,
    ...(state === undefined ? {} : { state }),
    name,
    family: 'account',
    subject: mail.subject,
    text: mail.text,
    ...(mail.document === undefined ? {} : { document: mail.document }),
  });
  const samples: Sample[] = [];
  for (const outcome of ['approved', 'turned-down', 'merged'] as const) {
    samples.push(
      account(
        `catalog-brand-proposal-${outcome}`,
        `catalog.brand-proposal.${outcome}`,
        brandProposalMail(
          {
            outcome,
            name: 'Sunrise Dates',
            mergedInto: 'Sunrise',
            reason: 'This is a product name, not a brand.',
          },
          NO_EDITED_TEXTS,
        ),
      ),
    );
  }
  for (const status of ['approved', 'mapped', 'rejected'] as const) {
    samples.push(
      account(
        `catalog-attribute-suggestion-${status}`,
        `catalog.attribute-suggestion.${status}`,
        attributeSuggestionMail(
          {
            status,
            attributeName: 'Origin',
            label: 'Kashmir',
            optionLabel: 'Kashmir (India)',
            reason: 'Already covered by another value.',
          },
          NO_EDITED_TEXTS,
        ),
      ),
      account(
        `catalog-topic-suggestion-${status}`,
        `catalog.topic-suggestion.${status}`,
        topicSuggestionMail(
          {
            status,
            label: 'Ramadan',
            topicName: 'Ramadan specials',
            reason: 'Too close to another tag.',
          },
          NO_EDITED_TEXTS,
        ),
      ),
    );
  }
  for (const status of ['approved', 'mapped', 'declined'] as const) {
    samples.push(
      account(
        `catalog-variant-request-${status}`,
        `catalog.variant-request.${status}`,
        variantRequestMail(
          {
            status,
            productCode: 'P-7K3D9Q',
            described: 'Size: 1 kg',
            reason: 'The product is sold by weight only.',
          },
          NO_EDITED_TEXTS,
        ),
      ),
    );
  }
  samples.push(
    account(
      'catalog-category-move',
      'catalog.category-move',
      categoryMoveMail(
        { productCode: 'P-7K3D9Q', fromName: 'Tea', toName: 'Black tea' },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'catalog-tax-correction',
      'catalog.tax-correction',
      taxCorrectionMail(
        {
          products: [
            {
              productCode: 'P-7K3D9Q',
              name: 'Loose black tea, 500 g',
              fromTaxCode: 'taxable',
              toTaxCode: 'gst_free',
            },
          ],
        },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'catalog-certificate-expiry',
      'catalog.certificate-expiry',
      certificateExpiryMail(
        {
          typeCode: 'halal',
          offers: 3,
          lastDay: Temporal.PlainDate.from('2026-12-31'),
          zone: 'Australia/Brisbane',
        },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'catalog-missing-details',
      'catalog.missing-details',
      missingDetailsMail(
        {
          sellerName: 'Sam',
          products: [
            { productName: 'Loose black tea, 500 g', missingLabels: ['Origin', 'Caffeine'] },
          ],
          productsPage: 'https://seller.au.mondapac.test/products',
        },
        NO_EDITED_TEXTS,
      ),
    ),
    ...[false, true].map((resubmission) =>
      account(
        `sellers-application-receipt${resubmission ? '-again' : ''}`,
        'sellers.application-receipt',
        applicationReceiptMail(
          {
            resubmission,
            submittedAt: '25 December 2026 at 11:00 am AEST',
            answerBy: 'Wednesday 30 December (AEST)',
            signInPage: 'https://seller.au.mondapac.test/sign-in',
          },
          NO_EDITED_TEXTS,
        ),
        resubmission ? 'again' : 'first',
      ),
    ),
    account(
      'sellers-changes-requested',
      'sellers.changes-requested',
      changesRequestedMail(
        { signInPage: 'https://seller.au.mondapac.test/sign-in' },
        NO_EDITED_TEXTS,
      ),
    ),
    ...(
      [
        'asked',
        'asked-stops',
        'asked-while-stopped',
        'reminder',
        'reminder-stops',
        'stopped',
      ] as const
    ).map((state) =>
      account(
        `sellers-seller-terms-${state}`,
        'sellers.seller-terms',
        sellerTermsMail(
          {
            state,
            lastDay: 'Tuesday 26 January (AEST)',
            signInPage: 'https://seller.au.mondapac.test/sign-in',
          },
          NO_EDITED_TEXTS,
        ),
        state,
      ),
    ),
    ...(['asked', 'asked-stops', 'reminder', 'reminder-stops', 'stopped', 'review'] as const).map(
      (state) =>
        account(
          `sellers-payout-account-${state}`,
          'sellers.payout-account',
          payoutAccountMail(
            {
              state,
              lastDay: 'Tuesday 26 January (AEST)',
              signInPage: 'https://seller.au.mondapac.test/sign-in',
            },
            NO_EDITED_TEXTS,
          ),
          state,
        ),
    ),
    ...([{ kind: 'step', step: 3 }, { kind: 'ready' }] as const).map((standing) =>
      account(
        `sellers-application-reminder-${standing.kind}`,
        'sellers.application-reminder',
        applicationReminderMail(
          {
            standing,
            signInPage: 'https://seller.au.mondapac.test/sign-in',
            stopPage: 'https://seller.au.mondapac.test/stop-reminders#r1.TOKEN',
          },
          NO_EDITED_TEXTS,
        ),
        standing.kind === 'ready' ? 'ready' : 'unfinished',
      ),
    ),
    account(
      'sellers-area-waiting-confirm',
      'sellers.area-waiting-confirm',
      areaWaitingConfirmMail(
        {
          postcode: '4119',
          link: 'https://www.mondapac.com.au/sell/waiting-list#w1.TOKEN',
        },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'sellers-area-open',
      'sellers.area-open',
      areaOpenMail(
        { postcode: '4119', signUpPage: 'https://www.mondapac.com.au/sell' },
        NO_EDITED_TEXTS,
      ),
    ),
    ...(['warns', 'may-close', 'closed'] as const).map((buying) =>
      account(
        `sellers-tax-difference-${buying}`,
        'sellers.tax-difference',
        taxDifferenceMail(
          {
            buying,
            settleBy: 'Sunday 10 January (AEST)',
            signInPage: 'https://seller.au.mondapac.test/sign-in',
          },
          NO_EDITED_TEXTS,
        ),
        buying,
      ),
    ),
    account(
      'sellers-ai-access-enabled',
      'sellers.ai-access-enabled',
      aiAccessEnabledMail(NO_EDITED_TEXTS),
    ),
    account(
      'sellers-activity-request-approved',
      'sellers.activity-request.approved',
      activityRequestMail(
        { outcome: 'approved', main: 'Grocery', others: ['Butcher'], reason: null },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'sellers-activity-request-turned-down',
      'sellers.activity-request.turned-down',
      activityRequestMail(
        {
          outcome: 'turned-down',
          main: 'Butcher',
          others: [],
          reason: 'Please add your food business licence to your documents first.',
        },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-approved',
      'certification.decision.approved',
      certificateDecisionMail(
        { decision: 'approved', typeCode: 'halal', reasonLabel: null },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-changes-requested',
      'certification.decision.changes-requested',
      certificateDecisionMail(
        {
          decision: 'changes-requested',
          typeCode: 'halal',
          reasonLabel: 'The scan is not readable',
        },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-declined',
      'certification.decision.declined',
      certificateDecisionMail(
        { decision: 'declined', typeCode: 'halal', reasonLabel: null },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-revoked',
      'certification.decision.revoked',
      certificateDecisionMail(
        { decision: 'revoked', typeCode: 'halal', reasonLabel: 'The issuer withdrew it' },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-issuer-added',
      'certification.issuer-request.issuer-added',
      issuerRequestMail(
        { outcome: 'issuer-added', typeCode: 'halal', reasonLabel: null },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-issuer-not-accepted',
      'certification.issuer-request.not-accepted',
      issuerRequestMail(
        { outcome: 'not-accepted', typeCode: 'halal', reasonLabel: null },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-expiry-warning',
      'certification.expiry.warning',
      expiryWarningMail(
        {
          typeCode: 'halal',
          expiryDate: '31 December 2026',
          submitBy: '17 December 2026',
        },
        NO_EDITED_TEXTS,
      ),
    ),
    account(
      'certification-expired',
      'certification.expiry.expired',
      expiredMail({ typeCode: 'halal', expiryDate: '31 December 2026' }, NO_EDITED_TEXTS),
    ),
    account(
      'certification-issuer-derecognised',
      'certification.issuer-derecognised',
      issuerDerecognisedMail(
        { typeCode: 'halal', issuerName: 'Example Halal Council' },
        NO_EDITED_TEXTS,
      ),
    ),
  );
  return samples;
}

/** The emails of campaigns (marketing PR 5.3), with example texts an admin would write. */
function campaignSamples(): Sample[] {
  const texts = {
    subject: 'Your Ramadan table starts here',
    heading: 'Your Ramadan table starts here',
    paragraphs: [
      'Dates, fresh bread and sweets from shops near you are ready for the first evening.',
      'Order before Thursday to have everything at home in time.',
    ],
    button: 'See the Ramadan page',
  };
  const footer = renderTemplate('marketing-footer', 'en-AU', NOTIFICATION_VALUES).text;
  const text = composeEmailText(texts, 'https://www.mondapac.com.au/go/ramadan-email');
  return CAMPAIGN_EMAIL_KINDS.map((kind) => ({
    mail: 'notifications.campaign-email',
    name: `marketing-campaign-${kind}`,
    family: 'marketing',
    subject: texts.subject,
    text: `${text.replace(/\s+$/u, '')}\n${footer}\n`,
    listUnsubscribe: 'https://api.mondapac.com.au/u?token=u1.abc',
    marketingTopic: kind,
  }));
}

const LISTED: readonly LaterSample[] = [
  ...[
    ...notificationSamples(),
    ...noticeSamples(),
    ...typedSamples(),
    ...automaticSamples(),
    ...pointsChangeSamples(),
    ...termsChangeSamples(),
    ...pointsEndingSamples(),
    ...creditSettledSamples(),
    ...campaignSamples(),
    ...sellerNoticeSamples(),
  ].map((sample) => [sample.name, () => Promise.resolve(sample)] as const),
  ...identitySamples(),
];
let SAMPLES: readonly Sample[] = [];
beforeAll(async () => {
  SAMPLES = await Promise.all(LISTED.map(([, compose]) => compose()));
});

async function layOut(sample: Sample & { readonly language?: string }): Promise<OutgoingMail> {
  const sent: OutgoingMail[] = [];
  const transport = new LaidOutMailTransport(
    {
      send: (mail) => {
        sent.push(mail);
        return Promise.resolve();
      },
    },
    async (message) => ({
      ...(await mailLayoutSettings(markets, message)),
      // The footer as it will read once john gives the company details (standard section 7).
      supportEmail: 'support@mondapac.com.au',
      companyLine: '[Business name] · ABN [00 000 000 000] · [Postal address]',
    }),
  );
  await transport.send({
    mail: sample.mail,
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    subject: sample.subject,
    text: sample.text,
    ...(sample.document === undefined ? {} : { document: sample.document }),
    family: sample.family,
    marketId: AU.marketId,
    ...(sample.listUnsubscribe === undefined ? {} : { listUnsubscribe: sample.listUnsubscribe }),
    ...(sample.marketingTopic === undefined ? {} : { marketingTopic: sample.marketingTopic }),
    ...(sample.language === undefined ? {} : { language: sample.language }),
  });
  return sent[0]!;
}

const visibleText = (html: string): string =>
  html
    .replace(/<head>[\s\S]*<\/head>/u, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ');

describe('marketing mail', () => {
  // The second file sends the sample of a campaign email, to the calling admin's own address only
  // (campaign-mail.spec.ts); its mails to customers go through the first one.
  it('is sent to customers from one place only, which asks the consent and keeps the limits (marketing PR 5.3)', () => {
    const root = join(__dirname, '..', 'src', 'modules');
    const senders = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) => /family:\s*'marketing'/u.test(readFileSync(join(root, file), 'utf8')));
    expect(senders.map((file) => file.replaceAll('\\', '/')).sort()).toEqual([
      'notifications/application/campaign-mail-flow.ts',
      'notifications/application/marketing-mail-flow.ts',
    ]);
  });

  it('of a campaign written in Persian is laid out right to left', async () => {
    const [sample] = campaignSamples();
    const { html } = await layOut({ ...sample!, language: 'fa' });
    expect(html).toMatch(/<html lang="fa" dir="rtl">/u);
  });

  it('never leaves without its one-click unsubscribe', async () => {
    const sample = SAMPLES.find((candidate) => candidate.family === 'marketing')!;
    await expect(layOut({ ...sample, listUnsubscribe: undefined })).rejects.toMatchObject({
      code: 'mail.transport-unconfigured',
    });
  });
});

describe('the registry of every mail (email texts plan PR 0.1)', () => {
  // `MailMessage.mail` takes only a registered id, so a mail that is sent and not in the registry
  // does not compile. Here the other way round: every registered mail is composed by its module.
  const ids = Object.keys(MAILS) as RegisteredMailId[];

  it('lists exactly the mails that the modules compose', () => {
    // The alert's text is the event's own (security/domain), so it has no sample here.
    const composed = new Set<string>(SAMPLES.map((sample) => sample.mail));
    const outside = Object.keys(OUTSIDE_MAILS).filter((id) => id !== 'security.alert');
    expect([...composed].sort()).toEqual([...ids, ...outside].sort());
  });

  it('names the family each mail is sent with', () => {
    for (const { mail, family } of SAMPLES) {
      if (Object.hasOwn(MAILS, mail)) {
        expect([mail, mailDefinition(mail as RegisteredMailId).family]).toEqual([mail, family]);
      }
    }
  });

  it('names the states of a mail that says different things', () => {
    const states = new Map<string, string[]>();
    for (const { mail, state } of SAMPLES) {
      if (state !== undefined) states.set(mail, [...(states.get(mail) ?? []), state]);
    }
    const registered = ids.flatMap((id) => {
      const own = mailDefinition(id).states;
      return own === undefined ? [] : [[id, own.map((state) => state.id)]];
    });
    expect(Object.fromEntries(registered)).toEqual(Object.fromEntries(states));
  });

  it('keeps the security mails of admins view only, and no other mail', () => {
    expect(ids.filter((id) => mailDefinition(id).access === 'view-only').sort()).toEqual([
      'identity.mail.enrol-second-factor.admin',
      'identity.mail.invitation.admin',
      'identity.mail.other-sessions-signed-out.admin',
      'identity.mail.password-changed.admin',
      'identity.mail.reset-password.admin',
      'identity.mail.second-factor-changed.admin',
      'notifications.email-sending-test',
      'notifications.mail-text-changed',
    ]);
  });

  it('gives a reason for every mail and text that is not on the page of email texts', () => {
    for (const reason of [...Object.values(OUTSIDE_MAILS), ...Object.values(SHARED_MAIL_TEXTS)]) {
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});

describe('Mondapac email standard v1.0 over every platform mail', () => {
  it('covers every family and the platform mails (about 75)', () => {
    expect(SAMPLES.length).toBeGreaterThanOrEqual(70);
    expect(new Set(SAMPLES.map((sample) => sample.family))).toEqual(new Set(MAIL_FAMILIES));
  });

  it.each(LISTED)('%s follows the skeleton, copy and technical rules', async (_name, compose) => {
    const sample = await compose();
    const mail = await layOut(sample);
    const html = mail.html!;
    const preview = process.env['EMAIL_PREVIEW_DIR'];
    if (preview !== undefined) {
      mkdirSync(preview, { recursive: true });
      writeFileSync(join(preview, `${sample.name}.html`), html);
      writeFileSync(join(preview, `${sample.name}.txt`), mail.text);
    }

    // Section 7: the plain text is the platform text inside the MONDAPAC frame.
    expect(mail.text.startsWith(`MONDAPAC\n${'-'.repeat(44)}\n\n`)).toBe(true);
    expect(mail.text).toContain(sample.text.split('\n')[0]!);
    expect(mail.text).toContain('support@mondapac.com.au');

    // S1 to S4: top bar, header logo, the family's pill, the heading.
    expect(html).toContain('height:6px;background:#FE7002');
    expect(html).toContain(
      'logo-horizontal-fullcolour@2x.png" width="160" height="28" alt="Mondapac"',
    );
    // Section 3: the pill names the family, or a marketing mail's topic.
    const pill =
      sample.marketingTopic === undefined
        ? EMAIL_FAMILY[sample.family].label
        : MARKETING_TOPIC_LABEL[sample.marketingTopic];
    expect(html).toContain(`>${pill}</span>`);
    expect((html.match(/<h1 /gu) ?? []).length).toBe(1);
    // S7: at most one primary button (orange fill, navy label, never white on orange).
    expect((html.match(/bgcolor="#FE7002"/gu) ?? []).length).toBeLessThanOrEqual(1);
    expect(html).not.toMatch(/background:#FE7002[^"]*color:#FFFFFF/u);
    // S9: the navy footer with the reverse logo.
    expect(html).toContain('logo-horizontal-reverse@2x.png" width="120" height="21"');
    // No hero banner, no illustration, no background image, no SVG, no data URI.
    expect(html).not.toMatch(/background-image|<svg|data:image|hero/iu);
    // Section 9: light scheme only, lang and dir, under 100 KB (Gmail clips larger).
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toMatch(/<html lang="en-AU" dir="ltr">/u);
    expect(Buffer.byteLength(html)).toBeLessThan(100 * 1024);
    // Section 5 rule 7: a raw URL is never shown in the HTML, only as a link target.
    expect(visibleText(html)).not.toMatch(/https?:\/\//u);
    // Every link of the text is a working button: its page is on the Market's own origins.
    expect(/https?:\/\//u.test(sample.text)).toBe(/<a href="https?:/u.test(html));
    // Section 8: the brand is "Mondapac"; no slot is left unfilled.
    expect(`${mail.subject}\n${mail.text}\n${html}`).not.toContain('MondaPac');
    expect(visibleText(html)).not.toMatch(/\{[a-zA-Z]+\}/u);
    // Section 10: a marketing mail carries its one-click unsubscribe; no other mail does.
    expect(mail.listUnsubscribe !== undefined).toBe(sample.family === 'marketing');
  });
});

describe('the email standard stays the only way a mail is built', () => {
  const SRC = join(REPO, 'apps', 'api', 'src');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path);
      return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
    });
  const source = files(SRC).map((path) => ({
    path: relative(REPO, path),
    text: readFileSync(path, 'utf8'),
  }));

  it('lets only platform/mail use a provider adapter or build the HTML part', () => {
    const outside = source.filter(
      ({ path, text }) =>
        !path.startsWith('apps/api/src/platform/mail/') &&
        /\b(MailAdapter|OutgoingMail|MailpitHttpTransport|UnconfiguredMailTransport|renderHtml|renderPlainText)\b/u.test(
          text,
        ),
    );
    expect(outside.map(({ path }) => path)).toEqual([]);
  });

  it('keeps markup out of every mail text: the layout builds the HTML', () => {
    const mailTexts = source.filter(
      ({ path }) =>
        /(mail|notice|email)[^/]*\.ts$/u.test(path) &&
        /\/(domain|infrastructure\/mail)\//u.test(path),
    );
    expect(mailTexts.length).toBeGreaterThan(5);
    const withMarkup = mailTexts.filter(({ text }) =>
      /['`"]\s*<(html|table|p|a|div|br|span|h1)\b/iu.test(text),
    );
    expect(withMarkup.map(({ path }) => path)).toEqual([]);
  });

  it('spells the brand "Mondapac" in every mail text and locale file', () => {
    const locales = TEST_LOCALE_CONFIG_DIRS.flatMap((dir) =>
      readdirSync(dir, { recursive: true })
        .map(String)
        .filter((name) => name.endsWith('.json'))
        .map((name) => join(dir, name)),
    );
    const offending = locales.filter((path) => readFileSync(path, 'utf8').includes('MondaPac'));
    expect(offending.map((path) => relative(REPO, path))).toEqual([]);
    for (const sample of SAMPLES) {
      expect([sample.name, sample.subject, sample.text].join('\n')).not.toContain('MondaPac');
    }
  });

  it('keeps the layout tokens equal to docs/design/tokens/email/email-tokens.json', () => {
    const json = JSON.parse(
      readFileSync(join(REPO, 'docs', 'design', 'tokens', 'email', 'email-tokens.json'), 'utf8'),
    ) as {
      color: Record<string, string>;
      family: Record<string, { label: string; pillBg: string; pillText: string }>;
      notice: Record<string, { bg: string; bar: string }>;
    };
    expect(EMAIL_COLOR).toEqual(json.color);
    expect(EMAIL_FAMILY).toEqual(json.family);
    expect(EMAIL_NOTICE).toEqual(json.notice);
  });
});

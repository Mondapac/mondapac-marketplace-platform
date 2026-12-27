// The customer's account and sign-in mails as typed parts (email texts plan PR 1.2): what the customer
// receives is pinned byte by byte.
//
// The snapshot holds the subject, the plain text, the parts the layout shows and the SHA-256 of the
// HTML. It was made against the mails before they had parts, when the layout still read them from
// their text, and did not change. A changed snapshot is a changed customer mail, which needs the
// owner's OK, or a changed layout of the email standard.
import { createHash } from 'node:crypto';
import { Temporal, type MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type {
  ComposedMail,
  IdentityMail,
} from '../src/modules/identity/application/ports/identity-mails';
import { CatalogueMailComposer } from '../src/modules/identity/infrastructure/mail/mail-catalogue';
import { loadLocaleCatalogues } from '../src/platform/i18n/locale-catalogues';
import { LaidOutMailTransport } from '../src/platform/mail/layout/laid-out-mail-transport';
import type { OutgoingMail } from '../src/platform/mail/mail-transport';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS } from './support/mail-texts';
import {
  TEST_LOCALE_CONFIG_DIRS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from './support/test-config';

const AU = testMarketContext('AU', 'default');
const ZZ = testMarketContext('ZZ', 'default');
const SITE = 'https://www.mondapac.com.au';
const AT = Temporal.Instant.from('2026-12-05T10:45:00Z');

/** The composer; with `credit`, store credit can be spent, so two notices speak of its lock. */
function composerOf(credit: boolean): CatalogueMailComposer {
  const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
  const au = configs.get(AU.marketId)!;
  const switched = {
    ...au,
    identity: {
      ...au.identity,
      creditConfirmation: { ...au.identity.creditConfirmation!, enabled: credit },
    },
    wallet: { ...au.wallet!, spendAtCheckout: { ...au.wallet!.spendAtCheckout!, enabled: credit } },
  } as typeof au;
  return new CatalogueMailComposer(
    new MarketRegistry(new Map([...configs, [au.code, switched]])),
    loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS),
    NO_EDITED_MAIL_TEXTS,
    NO_MAIL_TRANSLATIONS,
  );
}

const link = (page: string) => ({
  url: `${SITE}/account/${page}#ml1_TOKEN`,
  lifetimeMinutes: 1440,
});
const customer = { population: 'customer' } as const;
const code = { code: '482913', lifetimeMinutes: 10, requestedAt: AT } as const;
const change = { maskedEmail: 's***@example.com', changedAt: AT } as const;

const MAILS: readonly IdentityMail[] = [
  { template: 'confirm-email', ...customer, ...link('confirm-email') },
  { template: 'existing-account', ...customer, url: `${SITE}/account/sign-in` },
  { template: 'sign-in-code', ...customer, ...code },
  { template: 'credit-confirmation-code', ...customer, ...code },
  { template: 'reset-password', ...customer, ...link('reset-password') },
  { template: 'password-changed', ...customer, changedAt: AT },
  { template: 'confirm-email-change', ...customer, ...link('confirm-email-change') },
  { template: 'email-change-requested', ...customer, ...change },
  { template: 'email-changed', ...customer, ...change },
];
const CREDIT_LOCKED = MAILS.filter(({ template }) =>
  ['password-changed', 'email-changed'].includes(template),
);

async function layOut(mail: ComposedMail, market: MarketContext): Promise<OutgoingMail> {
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
      linkOrigins: [SITE],
      trackingHosts: [],
    }),
  ).send({
    ...mail,
    to: 'someone@example.test',
    from: { address: 'no-reply@mondapac.com.au', name: 'Mondapac' },
    marketId: market.marketId,
  });
  return sent[0]!;
}

const ENGLISH = [
  ...MAILS.map((mail) => [mail.template as string, mail, false] as const),
  ...CREDIT_LOCKED.map((mail) => [`${mail.template}, credit locked`, mail, true] as const),
];

describe.each(ENGLISH)('%s in English', (_name, mail, credit) => {
  it('is what the customer got before, byte by byte', async () => {
    const composed = await composerOf(credit).compose(AU, mail);
    const { subject, text, html } = await layOut(composed, AU);
    const { document } = composed;
    expect({
      subject,
      text,
      document,
      htmlSha256: createHash('sha256').update(html!).digest('hex'),
    }).toMatchSnapshot();
  });
});

it.each(MAILS)('$template says the same in the language of another Market', async (mail) => {
  const { subject, text } = await composerOf(false).compose(ZZ, mail);
  expect({ subject, text }).toMatchSnapshot();
});

// The account mails of sellers, admins and agents as typed parts (email texts plan PR 2.1): what they
// receive is pinned byte by byte, in every state of a mail.
//
// The snapshot holds the subject, the plain text, the parts the layout shows and the SHA-256 of the
// HTML. It was made against the mails before they had parts, when the layout still read them from
// their text, and did not change. A changed snapshot is a changed mail, or a changed layout of the
// email standard.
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
import {
  MAILS as MAIL_REGISTRY,
  stateIdsOf,
  type RegisteredMailId,
} from '../src/platform/mail/texts/mail-registry';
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
const PANEL = 'https://seller.mondapac.com.au';
const AT = Temporal.Instant.from('2026-12-05T10:45:00Z');

const composer = new CatalogueMailComposer(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
  loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS),
  NO_EDITED_MAIL_TEXTS,
  NO_MAIL_TRANSLATIONS,
);

const link = { url: `${PANEL}/page#ml1_TOKEN`, lifetimeMinutes: 1440 } as const;
const signIn = { url: `${PANEL}/sign-in` } as const;
const seller = { population: 'seller' } as const;
const admin = { population: 'admin' } as const;
const REASON = 'The ABN does not match.';
const CHANGES = ['replaced', 'reset', 'locked'] as const;

const MAILS: readonly IdentityMail[] = [
  { template: 'confirm-email', ...seller, ...link },
  {
    template: 'seller-sign-up-code',
    ...seller,
    code: '482913',
    lifetimeMinutes: 10,
    requestedAt: AT,
  },
  { template: 'existing-account', ...seller, ...signIn },
  { template: 'welcome', ...seller, ...signIn, approvalRequired: true },
  { template: 'welcome', ...seller, ...signIn, approvalRequired: false },
  { template: 'reset-password', ...seller, ...link },
  { template: 'password-changed', ...seller, changedAt: AT },
  { template: 'other-sessions-signed-out', ...seller, changedAt: AT },
  ...CHANGES.map(
    (change) => ({ template: 'second-factor-changed', ...seller, change, changedAt: AT }) as const,
  ),
  { template: 'confirm-second-factor-reset', ...seller, ...link },
  { template: 'invitation', ...seller, ...link },
  { template: 'staff-invitation', ...seller, ...link },
  { template: 'seller-approved', ...seller, ...signIn },
  { template: 'seller-rejected', ...seller, ...signIn, reason: REASON },
  { template: 'seller-suspended', ...seller, reason: REASON },
  { template: 'seller-reinstated', ...seller, ...signIn },
  { template: 'seller-reapply-allowed', ...seller, ...signIn },
  { template: 'invitation', population: 'agent', ...link },
  { template: 'reset-password', ...admin, ...link },
  { template: 'password-changed', ...admin, changedAt: AT },
  { template: 'other-sessions-signed-out', ...admin, changedAt: AT },
  { template: 'enrol-second-factor', ...admin, ...link },
  { template: 'invitation', ...admin, ...link },
  ...CHANGES.map(
    (change) => ({ template: 'second-factor-changed', ...admin, change, changedAt: AT }) as const,
  ),
  { template: 'reviewer-notice', ...admin, url: `${PANEL}/sellers/awaiting-review` },
];

function nameOf(mail: IdentityMail): string {
  const state =
    'change' in mail
      ? `, ${mail.change}`
      : 'approvalRequired' in mail
        ? `, approval ${mail.approvalRequired}`
        : '';
  const reader = mail.population === 'seller' ? 'a seller' : `an ${mail.population}`;
  return `${mail.template} to ${reader}${state}`;
}

async function layOut(
  mail: Omit<ComposedMail, 'document'>,
  market: MarketContext,
): Promise<OutgoingMail> {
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
    marketId: market.marketId,
  });
  return sent[0]!;
}

const LISTED = MAILS.map((mail) => [nameOf(mail), mail] as const);

it.each(LISTED)('%s is what was sent before, byte by byte', async (_name, mail) => {
  const composed = await composer.compose(AU, mail);
  const { subject, text, html } = await layOut(composed, AU);
  const { document } = composed;
  expect({
    subject,
    text,
    document,
    htmlSha256: createHash('sha256').update(html!).digest('hex'),
  }).toMatchSnapshot();
});

it.each(LISTED)('%s says the same in the language of another Market', async (_name, mail) => {
  const { subject, text } = await composer.compose(ZZ, mail);
  expect({ subject, text }).toMatchSnapshot();
});

it('covers every account mail of sellers, admins and agents, in every state', async () => {
  const composed = await Promise.all(MAILS.map((mail) => composer.compose(AU, mail)));
  const registered = (Object.keys(MAIL_REGISTRY) as RegisteredMailId[]).filter((id) =>
    /^identity\.mail\..+\.(seller|admin|agent)$/u.test(id),
  );
  expect(new Set(composed.map(({ mail }) => mail))).toEqual(new Set(registered));
  expect(registered).toHaveLength(24);
  expect(MAILS).toHaveLength(registered.flatMap((id) => stateIdsOf(id)).length);
});

// The one thing that changed: the layout read a mail from its words, so what an admin wrote could turn
// the whole paragraph into small print or a warning. The plain text is the same.
it.each(['seller-rejected', 'seller-suspended'] as const)(
  'shows the reason of an admin in %s as plain words, whatever it looks like',
  async (template) => {
    const own = MAILS.find((mail) => mail.template === template)!;
    const odd =
      'ABN: 51 824 753 556 does not match {url}. If this was not you, <b>"write"</b> & requested on Monday.';
    const usual = await composer.compose(AU, own);
    const mail = await composer.compose(AU, { ...own, reason: odd } as IdentityMail);
    expect(mail.subject).toBe(usual.subject);
    expect(mail.text).toBe(usual.text.replace(REASON, () => odd));
    expect(mail.document.blocks).toEqual([
      { kind: 'paragraph', text: expect.stringContaining(odd) as string },
    ]);
    const { html } = await layOut(mail, AU);
    expect(html).not.toContain('<b>"write"');
  },
);

// Pinned against the layout of the mails before they had parts: one paragraph for each line.
it.each([
  ['two lines', 'Please fix the ABN.\nThen send it again.', ['Then send it again.']],
  ['a blank line', 'Please fix the ABN.\n\n  Then send it again.', ['Then send it again.']],
  ['a list', 'Please fix the ABN.\n- ABN\n- Address', ['- ABN', '- Address']],
])('shows a reason with %s line by line, as before', async (_name, reason, rest) => {
  for (const template of ['seller-rejected', 'seller-suspended'] as const) {
    const own = MAILS.find((mail) => mail.template === template)!;
    const mail = await composer.compose(AU, { ...own, reason } as IdentityMail);
    expect(mail.text).toContain(`The reason from Mondapac: ${reason}\n`);
    const { document, ...plain } = mail;
    expect(document.blocks).toEqual([
      {
        kind: 'paragraph',
        text: expect.stringMatching(/The reason from Mondapac: Please fix the ABN\.$/u) as string,
      },
      ...rest.map((text) => ({ kind: 'paragraph', text })),
    ]);
    const { html } = await layOut(mail, AU);
    expect(html).toBe((await layOut(plain, AU)).html);
  }
});

it('never makes a button or a row of a line in a reason', async () => {
  const own = MAILS.find((mail) => mail.template === 'seller-rejected')!;
  const reason = 'See below.\nVerify: https://seller.mondapac.com.au/x\nABN: 51 824 753 556';
  const usual = await composer.compose(AU, own);
  const { document } = await composer.compose(AU, { ...own, reason });
  expect(document.actions).toEqual(usual.document.actions);
  expect(document.blocks.map(({ kind }) => kind)).toEqual(['paragraph', 'paragraph', 'paragraph']);
});

it.each([undefined, ''])('sends no mail whose reason or link is %p', async (nothing) => {
  const rejected = MAILS.find((mail) => mail.template === 'seller-rejected')!;
  const confirm = MAILS.find((mail) => mail.template === 'confirm-email')!;
  await expect(
    composer.compose(AU, { ...rejected, reason: nothing } as IdentityMail),
  ).rejects.toThrow('mail placeholder {reason} has no value');
  await expect(composer.compose(AU, { ...confirm, url: nothing } as IdentityMail)).rejects.toThrow(
    'mail placeholder {url} has no value',
  );
});

it.each(['seller', 'admin'])(
  'refuses an unknown change of the second factor (%s)',
  async (population) => {
    const mail = { template: 'second-factor-changed', population, change: 'other', changedAt: AT };
    await expect(composer.compose(AU, mail as unknown as IdentityMail)).rejects.toThrow('state');
  },
);

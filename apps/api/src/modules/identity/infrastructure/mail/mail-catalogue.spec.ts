import {
  intlLocale,
  Temporal,
  type CallContext,
  type MarketContext,
} from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_LOCALE_CONFIG_DIRS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from '../../../../../test/support/test-config';
import { NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS } from '../../../../../test/support/mail-texts';
import { translatedMails } from '../../../../../test/support/followed-texts';
import type { FollowedTexts } from '../../../../platform/mail/texts/compose-mail';
import {
  LocaleCatalogues,
  loadLocaleCatalogues,
} from '../../../../platform/i18n/locale-catalogues';
import { checkEditedText } from '../../../../platform/mail/texts/edited-text';
import {
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  type MailWithPartsId,
} from '../../../../platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { IdentityMail } from '../../application/ports/identity-mails';
import { RandomLinkTokens } from '../links/random-link-tokens';
import {
  CatalogueMailComposer,
  formatDuration,
  mailKeysOf,
  MailPartSlotsError,
  MissingMailCatalogueError,
  ReasonInSubjectError,
} from './mail-catalogue';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const catalogues = loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS);
const composer = new CatalogueMailComposer(
  markets,
  catalogues,
  NO_EDITED_MAIL_TEXTS,
  NO_MAIL_TRANSLATIONS,
);
const URL_AU = 'https://storefront.au.mondapac.test/account/confirm-email#ml1_TOKEN';

describe('CatalogueMailComposer (identity design 9; ux.md E1, E12)', () => {
  it('finds exactly the mail keys in every identity catalogue, real and synthetic', () => {
    expect(catalogues.locales()).toEqual(['en', 'ja']);
    for (const locale of catalogues.locales()) {
      const messages = catalogues.messages('identity', locale)!;
      expect([locale, Object.keys(messages).sort()]).toEqual([
        locale,
        [...mailKeysOf(locale)].sort(),
      ]);
    }
  });

  it('writes the confirmation mail in the Market locale: AU en (formatted en-AU), 24 hours', async () => {
    const mail = await composer.compose(testMarketContext('AU', 'default'), {
      template: 'confirm-email',
      population: 'customer',
      url: URL_AU,
      lifetimeMinutes: 1440,
    });

    expect(mail.subject).toBe('Confirm your email for your Mondapac customer account');
    expect(mail.text).toContain('The link works for 24 hours and only once.');
    expect(mail.text).toContain(`Confirm email: ${URL_AU}`);
    expect(mail.text).toContain('This email is about your customer account.');
    expect(mail.text).toContain("If you didn't ask for this, you can ignore this email.");
    expect(mail.text).not.toMatch(/\{[a-z]+\}/);
    expect(mail.text).not.toMatch(/<[a-z]/i);
  });

  it('writes the confirmation mail in the Market locale: ZZ ja (formatted ja-ZZ), 12 hours', async () => {
    const mail = await composer.compose(testMarketContext('ZZ', 'default'), {
      template: 'confirm-email',
      population: 'customer',
      url: 'https://storefront.zz.test/konto/bestaetigen?ref=mail#ml1_TOKEN',
      lifetimeMinutes: 720,
    });

    expect(mail.subject).toBe('お客様アカウントのメールアドレスを確認してください');
    expect(mail.text).toContain(formatDuration('ja-ZZ', 720));
    expect(mail.text).toContain('12');
    expect(mail.text).not.toContain('Mondapac customer');
  });

  it('writes the seller sign-up code with no link, and no code in the subject', async () => {
    const mail = await composer.compose(testMarketContext('AU', 'default'), {
      template: 'seller-sign-up-code',
      population: 'seller',
      code: '012345',
      lifetimeMinutes: 5,
      requestedAt: Temporal.Instant.from('2026-12-26T01:00:00Z'),
    });

    expect(mail.subject).toBe('Your Mondapac seller sign-up code');
    expect(mail.text.split('\n\n').slice(0, 3)).toEqual([
      'Confirm your email',
      'Enter this code on the Mondapac page where you are creating your seller account:',
      '012345',
    ]);
    expect(mail.text.split('\n\n')).toHaveLength(7);
    expect(mail.text).toContain('5 minutes');
    expect(mail.text).toContain('Mondapac will never ask you for it.');
    expect(mail.text).not.toMatch(/https?:|\{[a-z]+\}/);
  });

  describe('the store credit lock (marketing 3.1e)', () => {
    /** The Market with both switches as given; no Market may switch them on yet. */
    const composerWith = (spend: boolean, confirmation: boolean) => {
      const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
      const au = configs.get(testMarketContext('AU', 'default').marketId)!;
      const switched = {
        ...au,
        identity: {
          ...au.identity,
          creditConfirmation: { ...au.identity.creditConfirmation!, enabled: confirmation },
        },
        wallet: {
          ...au.wallet!,
          spendAtCheckout: { ...au.wallet!.spendAtCheckout!, enabled: spend },
        },
      } as typeof au;
      return new CatalogueMailComposer(
        new MarketRegistry(new Map([...configs, [au.code, switched]])),
        catalogues,
        NO_EDITED_MAIL_TEXTS,
        NO_MAIL_TRANSLATIONS,
      );
    };
    const changedAt = Temporal.Instant.from('2026-10-14T10:00:00Z');
    const SENTENCE =
      "To keep your store credit safe, you can't pay with it for 48 hours after this change.";
    const passwordChanged = (population: 'customer' | 'seller') =>
      ({ template: 'password-changed', population, changedAt }) as const;
    const emailChanged = {
      template: 'email-changed',
      population: 'customer',
      maskedEmail: 'n***@example.com',
      changedAt,
    } as const;
    const au = testMarketContext('AU', 'default');

    it('is told in both notices of a customer where credit can be spent', async () => {
      const on = composerWith(true, true);
      expect((await on.compose(au, passwordChanged('customer'))).text).toContain(SENTENCE);
      expect((await on.compose(au, emailChanged)).text).toContain(SENTENCE);
      expect((await on.compose(au, passwordChanged('seller'))).text).not.toContain('store credit');
    });

    it.each([
      [false, true],
      [true, false],
    ])('is not told with spending %s and the confirmation %s', async (spend, confirmation) => {
      const off = composerWith(spend, confirmation);
      expect((await off.compose(au, passwordChanged('customer'))).text).not.toContain(
        'store credit',
      );
      expect((await off.compose(au, emailChanged)).text).not.toContain('store credit');
    });
  });

  it('writes the existing-account notice with the sign-in page and no token', async () => {
    const mail = await composer.compose(testMarketContext('AU', 'default'), {
      template: 'existing-account',
      population: 'customer',
      url: 'https://storefront.au.mondapac.test/account/sign-in',
    });

    expect(mail.subject).toBe('You already have a Mondapac customer account');
    expect(mail.text).toContain('Sign in: https://storefront.au.mondapac.test/account/sign-in');
    expect(mail.text).not.toContain('ml1_');
  });

  it('writes the seller confirmation and notice with the seller account line (slice 5)', async () => {
    const confirm = await composer.compose(testMarketContext('AU', 'default'), {
      template: 'confirm-email',
      population: 'seller',
      url: 'https://seller.au.mondapac.test/confirm-email#ml1_TOKEN',
      lifetimeMinutes: 1440,
    });
    const notice = await composer.compose(testMarketContext('ZZ', 'default'), {
      template: 'existing-account',
      population: 'seller',
      url: 'https://seller.zz.test/konto/anmelden',
    });

    expect(confirm.subject).toBe('Confirm your email for your Mondapac seller account');
    expect(confirm.text).toContain('This email is about your seller account.');
    expect(notice.subject).toBe('出品者アカウントはすでにあります');
    expect(notice.text).toContain('このメールは出品者アカウントについてです。');
  });

  it.each([
    [true, 'We start our review after you submit it.', 'Continue your application'],
    [false, 'Sign in to go to your seller panel.', 'View your account'],
  ])('writes the seller welcome (E2) by approval: required %s', async (required, body, action) => {
    const mail = await composer.compose(testMarketContext('AU', 'default'), {
      template: 'welcome',
      population: 'seller',
      url: 'https://seller.au.mondapac.test/sign-in',
      approvalRequired: required,
    });

    expect(mail.subject).toBe('Welcome to Mondapac: your seller account');
    expect(mail.text).toContain(body);
    expect(mail.text).toContain(`${action}: https://seller.au.mondapac.test/sign-in`);
    // Nothing was submitted yet when the welcome goes out, so it never says a review is under way.
    expect(mail.text).not.toMatch(/reviewing/i);
    expect(mail.text).not.toMatch(/\{[a-z]+\}/);
  });

  it.each([
    [true, '審査は申請の送信後に始まります。', '申請を続ける'],
    [false, '出品者パネル', 'アカウントを見る'],
  ])(
    'writes the welcome in the synthetic Market locale too: required %s',
    async (required, body, action) => {
      const mail = await composer.compose(testMarketContext('ZZ', 'default'), {
        template: 'welcome',
        population: 'seller',
        url: 'https://seller.zz.test/konto/anmelden',
        approvalRequired: required,
      });

      expect(mail.subject).toBe('ようこそ：出品者アカウント');
      expect(mail.text).toContain(body);
      expect(mail.text).toContain(`${action}: https://seller.zz.test/konto/anmelden`);
    },
  );

  it.each([
    ['AU', 'Get ready to sell', 'submit its offer'],
    ['ZZ', '販売の準備をする', '出品情報を提出'],
  ])('tells an approved seller (E4) what to do next: market %s', async (code, action, offers) => {
    const url = 'https://seller.example.test/sign-in';
    const mail = await composer.compose(testMarketContext(code, 'default'), {
      template: 'seller-approved',
      population: 'seller',
      url,
    });

    const [, , steps, offerNote, button] = mail.text.split('\n\n');
    expect(steps!.split('\n')).toHaveLength(3);
    expect(offerNote).toContain(offers);
    expect(button).toBe(`${action}: ${url}`);
  });

  it.each([
    [
      'AU',
      'https://admin.au.mondapac.test/sellers/awaiting-review',
      'A seller application is waiting for review',
      'Open the review queue: https://admin.au.mondapac.test/sellers/awaiting-review',
      'This email is about your Mondapac admin account.',
    ],
    [
      'ZZ',
      'https://admin.zz.test/haendler/pruefung?ref=mail',
      '審査待ちの出品者申請があります',
      '審査キューを開く: https://admin.zz.test/haendler/pruefung?ref=mail',
      'このメールは管理者アカウントについてです。',
    ],
  ])(
    'writes the reviewer notice (E3, identity design 8.7) in the %s locale: fixed text, the queue link',
    async (code, url, subject, action, accountLine) => {
      const mail = await composer.compose(testMarketContext(code, 'default'), {
        template: 'reviewer-notice',
        population: 'admin',
        url,
      });

      expect(mail.subject).toBe(subject);
      expect(mail.text).toContain(action);
      expect(mail.text).toContain(accountLine);
      // A notice that answers no request of the reader: no "ignore this" line.
      for (const locale of catalogues.locales()) {
        expect(mail.text).not.toContain(
          catalogues.messages('identity', locale)!['identity.mail.common.ignore'],
        );
      }
      expect(mail.text).not.toMatch(/\{[a-z]+\}/);
      expect(mail.text).not.toMatch(/<[a-z]/i);
      expect(mail.text.split('\n').filter((line) => line.includes('://'))).toEqual([action]);
    },
  );

  it.each(['reset', 'locked', 'replaced'] as const)(
    'writes the seller two-step notice for a %s change, with no placeholder left',
    async (change) => {
      const mail = await composer.compose(testMarketContext('AU', 'default'), {
        template: 'second-factor-changed',
        population: 'seller',
        change,
        changedAt: Temporal.Instant.from('2026-10-14T01:02:03Z'),
      });

      expect(mail.subject).toContain('seller account');
      expect(mail.text).not.toMatch(/\{[a-z]+\}/);
    },
  );

  it('gives the reviewer notice no field for seller data (Jafar: canary seller)', async () => {
    const canary = { sellerName: 'Canary Seller Wombat', sellerEmail: 'canary@seller.test' };
    const mail = await composer.compose(testMarketContext('AU', 'default'), {
      template: 'reviewer-notice',
      population: 'admin',
      url: 'https://admin.au.mondapac.test/sellers/awaiting-review',
      // @ts-expect-error E3 carries no seller data: the mail type has no such field.
      sellerName: canary.sellerName,
    });

    for (const value of Object.values(canary)) {
      expect(mail.subject).not.toContain(value);
      expect(mail.text).not.toContain(value);
    }
  });

  it('refuses a population without a mail', async () => {
    await expect(
      composer.compose(testMarketContext('AU', 'default'), {
        template: 'existing-account',
        population: 'admin',
        url: 'https://x.test/',
      }),
    ).rejects.toThrow(/admin/);
  });

  it('refuses at construction a catalogue that puts the reason in a subject (Hassan L2)', () => {
    const withReason = {
      ...catalogues.messages('identity', 'ja')!,
      'identity.mail.seller-suspended.seller.subject': '停止: {reason}',
    };
    const bad = new LocaleCatalogues(
      new Map([
        ['en', new Map([['identity', catalogues.messages('identity', 'en')!]])],
        ['ja', new Map([['identity', withReason]])],
      ]),
    );

    expect(
      () => new CatalogueMailComposer(markets, bad, NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS),
    ).toThrow(ReasonInSubjectError);
    expect(
      () => new CatalogueMailComposer(markets, bad, NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS),
    ).toThrow(/identity\.mail\.seller-suspended\.seller\.subject/);
  });

  it('refuses at construction a hosted Market whose locale has no catalogue', () => {
    const auOnly = new LocaleCatalogues(
      new Map([['en', new Map([['identity', catalogues.messages('identity', 'en')!]])]]),
    );
    const withoutFooter = Object.fromEntries(
      Object.entries(catalogues.messages('identity', 'en')!).filter(
        ([key]) => key !== 'identity.mail.common.footer',
      ),
    );
    const lacking = new LocaleCatalogues(
      new Map([
        ['en', new Map([['identity', withoutFooter]])],
        ['ja', new Map([['identity', catalogues.messages('identity', 'ja')!]])],
      ]),
    );

    expect(
      () => new CatalogueMailComposer(markets, auOnly, NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS),
    ).toThrow(MissingMailCatalogueError);
    expect(
      () => new CatalogueMailComposer(markets, lacking, NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS),
    ).toThrow(/lacks identity\.mail\.common\.footer/);
  });

  /** The catalogues with one text of ja changed, or left out. */
  const withJapanese = (key: string, text: string | undefined) => {
    const rest = Object.fromEntries(
      Object.entries(catalogues.messages('identity', 'ja')!).filter(([name]) => name !== key),
    );
    return new LocaleCatalogues(
      new Map([
        ['en', new Map([['identity', catalogues.messages('identity', 'en')!]])],
        ['ja', new Map([['identity', text === undefined ? rest : { ...rest, [key]: text }]])],
      ]),
    );
  };

  it.each([
    ['part is missing', 'email-changed.customer.old-address', undefined, MissingMailCatalogueError],
    ['subject holds the code', 'sign-in-code.customer.subject', '{code}', ReasonInSubjectError],
    [
      'part lost its slot',
      'confirm-email-change.customer.expiry',
      '一度だけ。',
      MailPartSlotsError,
    ],
    ['part has a slot too many', 'email-changed.customer.sessions', '{url}', MailPartSlotsError],
    ['state lacks a part', 'welcome.seller.no-approval.help', undefined, MissingMailCatalogueError],
    ['reason is lost', 'seller-rejected.seller.reason', '理由。', MailPartSlotsError],
    ['reason is in another part', 'seller-rejected.seller.help', '{reason}', MailPartSlotsError],
  ])('refuses at construction a language whose %s', (_what, key, text, error) => {
    const bad = withJapanese(`identity.mail.${key}`, text);
    const make = () =>
      new CatalogueMailComposer(markets, bad, NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS);
    expect(make).toThrow(error);
    expect(make).toThrow(key);
  });

  it('says a shared text in the same words in every mail and in the catalogue', () => {
    const english = catalogues.messages('identity', 'en')!;
    const shared = MAILS_WITH_PARTS.flatMap((id) =>
      stateIdsOf(id).flatMap((state) => mailTextsOf(id, state)!.parts),
    ).filter(({ key }) => key !== undefined && english[key] !== undefined);
    expect(new Set(shared.map(({ key }) => key))).toEqual(new Set(Object.keys(english)));
    for (const { key, text } of shared) expect([key, text]).toEqual([key, english[key!]]);
  });

  it('refuses to send a mail without a value it needs, link and code included', async () => {
    const au = testMarketContext('AU', 'default');
    const link = { template: 'confirm-email', population: 'customer', lifetimeMinutes: 60 };
    const code = { template: 'sign-in-code', population: 'customer', code: '482913' };
    await expect(composer.compose(au, link as IdentityMail)).rejects.toThrow('{url} has no value');
    await expect(composer.compose(au, code as IdentityMail)).rejects.toThrow('has no value');
  });

  describe('with words an admin put in force', () => {
    const au = testMarketContext('AU', 'default');
    const editedText = (id: MailWithPartsId, state: string | null, help: string) => {
      const checked = checkEditedText(id, state, { texts: { help }, removed: [], added: [] });
      if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
      return checked.texts;
    };
    const inForce = jest.fn();
    const edited = new CatalogueMailComposer(
      markets,
      catalogues,
      { inForce },
      NO_MAIL_TRANSLATIONS,
    );
    beforeEach(() => inForce.mockReset());

    it.each(['customer', 'seller'] as const)(
      'writes them in the mail of a %s',
      async (population) => {
        const id = `identity.mail.existing-account.${population}` as const;
        const texts = editedText(id, null, 'The sign-in page helps you to get back in.');
        inForce.mockResolvedValue({ of: (mail: string) => (mail === id ? texts : null) });
        const mail = await edited.compose(au, {
          template: 'existing-account',
          population,
          url: 'https://x.test/sign-in',
        });
        expect(inForce).toHaveBeenCalledWith(au);
        expect(mail.text).toContain(
          'nothing was changed. The sign-in page helps you to get back in.',
        );
        expect(mail.document.blocks).toHaveLength(1);
        expect(mail).toMatchObject({ mail: id, family: 'account' });
      },
    );

    it('writes them only in the state they are for', async () => {
      const id = 'identity.mail.welcome.seller';
      const texts = editedText(id, 'approval', 'Tell us about your shop.');
      inForce.mockResolvedValue({
        of: (mail: string, state: string | null) =>
          mail === id && state === 'approval' ? texts : null,
      });
      const welcome = (approvalRequired: boolean) =>
        edited.compose(au, {
          template: 'welcome',
          population: 'seller',
          url: 'https://x.test/sign-in',
          approvalRequired,
        });
      expect((await welcome(true)).text).toContain(
        'account is open. Tell us about your shop. We start our review after you submit it.',
      );
      expect((await welcome(false)).text).toBe(
        (
          await composer.compose(au, {
            template: 'welcome',
            population: 'seller',
            url: 'https://x.test/sign-in',
            approvalRequired: false,
          })
        ).text,
      );
    });

    it('asks for none in a mail without a word to edit, nor in a security mail of an admin', async () => {
      const changedAt = Temporal.Instant.from('2026-10-14T01:02:03Z');
      const link = { url: 'https://x.test/#t', lifetimeMinutes: 60 };
      const code = { code: '482913', lifetimeMinutes: 10, requestedAt: changedAt };
      const mails: readonly IdentityMail[] = [
        { template: 'sign-in-code', population: 'customer', ...code },
        { template: 'seller-sign-up-code', population: 'seller', ...code },
        { template: 'reset-password', population: 'seller', ...link },
        { template: 'invitation', population: 'agent', ...link },
        { template: 'reset-password', population: 'admin', ...link },
        { template: 'password-changed', population: 'admin', changedAt },
        { template: 'other-sessions-signed-out', population: 'admin', changedAt },
        { template: 'enrol-second-factor', population: 'admin', ...link },
        { template: 'invitation', population: 'admin', ...link },
        { template: 'second-factor-changed', population: 'admin', change: 'reset', changedAt },
      ];
      for (const mail of mails) await edited.compose(au, mail);
      expect(inForce).not.toHaveBeenCalled();
    });
  });

  describe("in the reader's language (email texts plan PR 1.4)", () => {
    const au = testMarketContext('AU', 'default');
    const zz = testMarketContext('ZZ', 'default');
    const textsIn = jest.fn<Promise<FollowedTexts | null>, [CallContext, string]>();
    const translating = new CatalogueMailComposer(markets, catalogues, NO_EDITED_MAIL_TEXTS, {
      textsIn,
    });
    const reader = (market: MarketContext, language: string | null) => ({
      context: testCallContext(market, 'system', 'mail-language-0001'),
      language,
    });
    const changed = (population: 'customer' | 'seller' | 'admin') =>
      ({
        template: 'password-changed',
        population,
        changedAt: Temporal.Instant.from('2026-10-14T10:00:00Z'),
      }) as const;
    const code: IdentityMail = {
      template: 'sign-in-code',
      population: 'customer',
      code: '482913',
      lifetimeMinutes: 5,
      requestedAt: Temporal.Instant.from('2026-10-14T10:00:00Z'),
    };
    beforeEach(() => {
      textsIn.mockReset();
      textsIn.mockImplementation((_context, language) =>
        Promise.resolve(translatedMails(language)),
      );
    });

    it.each([
      ['AU', au],
      ['ZZ', zz],
    ] as const)(
      'writes the whole mail in it, its dates and durations too: %s',
      async (_, market) => {
        const notice = await translating.compose(market, changed('customer'), reader(market, 'fa'));
        expect(notice).toMatchObject({ language: 'fa', family: 'security' });
        expect(notice.subject).toMatch(/^\[fa\]/);
        expect(notice.text).toContain('اکتبر');
        const mail = await translating.compose(market, code, reader(market, 'fa'));
        const country = market.marketId === 'AU' ? 'AU' : 'ZZ';
        expect(mail.text).toContain(formatDuration(intlLocale('fa', country), 5));
        expect(mail.text).toContain('482913');
        expect(mail.subject).not.toContain('482913');
      },
    );

    it('is as before without a reader, without a language and in the default language', async () => {
      for (const [market, own] of [
        [au, 'en'],
        [zz, 'ja'],
      ] as const) {
        const before = await composer.compose(market, changed('customer'));
        expect(before).not.toHaveProperty('language');
        for (const language of [null, own]) {
          await expect(
            translating.compose(market, changed('customer'), reader(market, language)),
          ).resolves.toEqual(before);
        }
      }
      expect(textsIn).not.toHaveBeenCalled();
    });

    it("falls back as a whole to the Market's language: not published, or a text missing or older", async () => {
      const whole = translatedMails('fa');
      const key = 'identity.mail.password-changed.customer.sessions';
      expect(whole.messages).toHaveProperty([key]);
      const without = Object.fromEntries(
        Object.entries(whole.messages).filter(([name]) => name !== key),
      );
      for (const texts of [
        null,
        { ...whole, messages: without },
        { ...whole, follows: { ...whole.follows, [key]: 'other-english' } },
      ]) {
        textsIn.mockResolvedValue(texts);
        for (const market of [au, zz]) {
          await expect(
            translating.compose(market, changed('customer'), reader(market, 'fa')),
          ).resolves.toEqual(await composer.compose(market, changed('customer')));
        }
      }
    });

    it('writes English as English for a reader of it in a Market with another language', async () => {
      textsIn.mockResolvedValue(null);
      const mail = await translating.compose(zz, changed('customer'), reader(zz, 'en'));
      expect(mail).toEqual(await composer.compose(zz, changed('customer')));
    });

    it('never asks for a panel user: those mails keep the Market language', async () => {
      for (const population of ['seller', 'admin'] as const) {
        const mail = await translating.compose(au, changed(population), reader(au, 'fa'));
        expect(mail).toEqual(await composer.compose(au, changed(population)));
      }
      expect(textsIn).not.toHaveBeenCalled();
    });

    it('says so when edited words leave a mail English in a Market with another language', async () => {
      const id = 'identity.mail.existing-account.customer';
      const checked = checkEditedText(id, null, {
        texts: { help: 'The sign-in page helps you to get back in.' },
        removed: [],
        added: [],
      });
      if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
      const edited = new CatalogueMailComposer(
        markets,
        catalogues,
        { inForce: () => Promise.resolve({ of: () => checked.texts }) },
        NO_MAIL_TRANSLATIONS,
      );
      const mail = await edited.compose(zz, {
        template: 'existing-account',
        population: 'customer',
        url: 'https://x.test/sign-in',
      });
      expect(mail.language).toBe('en');
      expect(mail.text).toContain('helps you to get back in.');
    });
  });

  it('formats a lifetime as hours when whole, else minutes', () => {
    expect(formatDuration('en-AU', 60)).toBe('1 hour');
    expect(formatDuration('en-AU', 90)).toBe('90 minutes');
    expect(formatDuration('fa-AU', 1440)).toContain('24');
  });
});

describe('RandomLinkTokens (identity design 6.6)', () => {
  const tokens = new RandomLinkTokens();

  it('issues a prefixed 256-bit token and its SHA-256, a new one each time', () => {
    const first = tokens.issue();
    const second = tokens.issue();

    expect(first.token).toMatch(/^ml1_[A-Za-z0-9_-]{43}$/);
    expect(first.tokenHash).toHaveLength(32);
    expect(second.token).not.toBe(first.token);
    expect(tokens.hashOf(first.token)).toEqual(first.tokenHash);
  });

  it('refuses a token of another shape, a session token included', () => {
    expect(tokens.hashOf('ms1_' + 'A'.repeat(43))).toBeNull();
    expect(tokens.hashOf('ml1_short')).toBeNull();
    expect(tokens.hashOf('')).toBeNull();
  });
});

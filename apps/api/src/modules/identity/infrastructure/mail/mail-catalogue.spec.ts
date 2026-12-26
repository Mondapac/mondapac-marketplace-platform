import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_LOCALE_CONFIG_DIRS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from '../../../../../test/support/test-config';
import {
  LocaleCatalogues,
  loadLocaleCatalogues,
} from '../../../../platform/i18n/locale-catalogues';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { RandomLinkTokens } from '../links/random-link-tokens';
import {
  CatalogueMailComposer,
  formatDuration,
  MAIL_KEYS,
  MissingMailCatalogueError,
  ReasonInSubjectError,
} from './mail-catalogue';

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const catalogues = loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS);
const composer = new CatalogueMailComposer(markets, catalogues);
const URL_AU = 'https://storefront.au.mondapac.test/account/confirm-email#ml1_TOKEN';

describe('CatalogueMailComposer (identity design 9; ux.md E1, E12)', () => {
  it('finds exactly the mail keys in every identity catalogue, real and synthetic', () => {
    expect(catalogues.locales()).toEqual(['en', 'ja']);
    for (const locale of catalogues.locales()) {
      const messages = catalogues.messages('identity', locale)!;
      expect([locale, Object.keys(messages).sort()]).toEqual([locale, [...MAIL_KEYS].sort()]);
    }
  });

  it('writes the confirmation mail in the Market locale: AU en (formatted en-AU), 24 hours', () => {
    const mail = composer.compose(testMarketContext('AU', 'default'), {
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

  it('writes the confirmation mail in the Market locale: ZZ ja (formatted ja-ZZ), 12 hours', () => {
    const mail = composer.compose(testMarketContext('ZZ', 'default'), {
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

  it('writes the seller sign-up code with no link, and no code in the subject', () => {
    const mail = composer.compose(testMarketContext('AU', 'default'), {
      template: 'seller-sign-up-code',
      population: 'seller',
      code: '012345',
      lifetimeMinutes: 5,
      requestedAt: Temporal.Instant.from('2026-12-26T01:00:00Z'),
    });

    expect(mail.subject).toBe('Your Mondapac seller sign-up code');
    expect(mail.text).toMatch(/\n012345\n/);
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

    it('is told in both notices of a customer where credit can be spent', () => {
      const on = composerWith(true, true);
      expect(on.compose(au, passwordChanged('customer')).text).toContain(SENTENCE);
      expect(on.compose(au, emailChanged).text).toContain(SENTENCE);
      expect(on.compose(au, passwordChanged('seller')).text).not.toContain('store credit');
    });

    it.each([
      [false, true],
      [true, false],
    ])('is not told with spending %s and the confirmation %s', (spend, confirmation) => {
      const off = composerWith(spend, confirmation);
      expect(off.compose(au, passwordChanged('customer')).text).not.toContain('store credit');
      expect(off.compose(au, emailChanged).text).not.toContain('store credit');
    });
  });

  it('writes the existing-account notice with the sign-in page and no token', () => {
    const mail = composer.compose(testMarketContext('AU', 'default'), {
      template: 'existing-account',
      population: 'customer',
      url: 'https://storefront.au.mondapac.test/account/sign-in',
    });

    expect(mail.subject).toBe('You already have a Mondapac customer account');
    expect(mail.text).toContain('Sign in: https://storefront.au.mondapac.test/account/sign-in');
    expect(mail.text).not.toContain('ml1_');
  });

  it('writes the seller confirmation and notice with the seller account line (slice 5)', () => {
    const confirm = composer.compose(testMarketContext('AU', 'default'), {
      template: 'confirm-email',
      population: 'seller',
      url: 'https://seller.au.mondapac.test/confirm-email#ml1_TOKEN',
      lifetimeMinutes: 1440,
    });
    const notice = composer.compose(testMarketContext('ZZ', 'default'), {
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
  ])('writes the seller welcome (E2) by approval: required %s', (required, body, action) => {
    const mail = composer.compose(testMarketContext('AU', 'default'), {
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
    (required, body, action) => {
      const mail = composer.compose(testMarketContext('ZZ', 'default'), {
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
  ])('tells an approved seller (E4) what to do next: market %s', (code, action, offers) => {
    const url = 'https://seller.example.test/sign-in';
    const mail = composer.compose(testMarketContext(code, 'default'), {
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
    (code, url, subject, action, accountLine) => {
      const mail = composer.compose(testMarketContext(code, 'default'), {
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
    (change) => {
      const mail = composer.compose(testMarketContext('AU', 'default'), {
        template: 'second-factor-changed',
        population: 'seller',
        change,
        changedAt: Temporal.Instant.from('2026-10-14T01:02:03Z'),
      });

      expect(mail.subject).toContain('seller account');
      expect(mail.text).not.toMatch(/\{[a-z]+\}/);
    },
  );

  it('gives the reviewer notice no field for seller data (Jafar: canary seller)', () => {
    const canary = { sellerName: 'Canary Seller Wombat', sellerEmail: 'canary@seller.test' };
    const mail = composer.compose(testMarketContext('AU', 'default'), {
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

  it('refuses a population without a mail', () => {
    expect(() =>
      composer.compose(testMarketContext('AU', 'default'), {
        template: 'existing-account',
        population: 'admin',
        url: 'https://x.test/',
      }),
    ).toThrow(/admin/);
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

    expect(() => new CatalogueMailComposer(markets, bad)).toThrow(ReasonInSubjectError);
    expect(() => new CatalogueMailComposer(markets, bad)).toThrow(
      /identity\.mail\.seller-suspended\.seller\.subject/,
    );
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

    expect(() => new CatalogueMailComposer(markets, auOnly)).toThrow(MissingMailCatalogueError);
    expect(() => new CatalogueMailComposer(markets, lacking)).toThrow(
      /lacks identity\.mail\.common\.footer/,
    );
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

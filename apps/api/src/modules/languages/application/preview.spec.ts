import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { panelOfKey } from '@mondapac/translation-kit';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import type { PreviewSurface } from '../domain/preview';
import { SUPPORTED_LANGUAGE_CODES } from '../domain/supported-languages';
import type { LanguageSurface } from '../domain/surfaces';
import { accessOf } from '../domain/translator-scope';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { ConfigPreviewSite } from '../infrastructure/config-preview-site';
import { RandomPreviewSecrets } from '../infrastructure/random-preview-secrets';
import type { PreviewDependencies } from './preview-flow';
import type { PreviewHolder } from './ports/preview-staff-check';
import type { TranslationKeyRecord } from './ports/translation.repository';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryPreviewSessions } from './testing/in-memory-preview-sessions';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import { EndLanguagePreview } from './use-cases/end-language-preview.use-case';
import { ReadLanguagePreview } from './use-cases/read-language-preview.use-case';
import { RedeemLanguagePreview } from './use-cases/redeem-language-preview.use-case';
import { StartLanguagePreview } from './use-cases/start-language-preview.use-case';

// The staff preview of a Draft language on both Market fixtures (ADR-0057 decision 10; language
// module build phase 8): the one-time link, its single redeem, the one-hour lifetime, the binding to
// the Market, the admin's live session and permission, the saved texts it shows, Exit, and that no
// secret reaches an audit row or a log line.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-06T08:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SESSION = id<'Session'>(0x61);

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = LANGUAGES_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (definition.after !== null) {
      const checked = encodeAuditFields(definition.after, entry.after, {
        isKnownPermissionKey: () => false,
      });
      if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    }
    this.rows.push(entry);
    return Promise.resolve();
  }
}

describe.each([['AU'], ['ZZ']] as const)('staff language preview in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const origin = markets.get(market.marketId).allowedOrigins.customer[0];
  const admin = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: SESSION,
        sellerId: null,
      }),
      'preview-abcdefgh',
    );
  const anonymous = (on = market) => testCallContext(on, 'anonymous');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let languages: InMemoryMarketLanguages;
  let translations: InMemoryTranslations;
  let previews: InMemoryPreviewSessions;
  let audit: RecordingAudit;
  let holds: boolean;
  let asked: PreviewHolder[];
  let deps: PreviewDependencies;
  let logs: string[];

  const addLanguage = (language: string, state: 'draft' | 'published' | 'turned-off') => {
    languages.rows.set(market.marketId, [
      ...(languages.rows.get(market.marketId) ?? []).filter((r) => r.language !== language),
      {
        id: id<'MarketLanguage'>(0x700 + language.charCodeAt(0)),
        language,
        state,
        version: 1,
        firstPublishedAt: null,
        addedAt: T0,
        updatedAt: T0,
      },
    ]);
  };
  const start = (language: unknown, context: CallContext = admin(), surface?: unknown) =>
    new StartLanguagePreview(gate, deps).execute(context, { language, surface });
  const redeem = (token: unknown, on = market, surface: PreviewSurface = 'site') =>
    new RedeemLanguagePreview(gate, deps).execute(anonymous(on), { token, surface });
  const read = (cookie: unknown, on = market, surface: PreviewSurface = 'site') =>
    new ReadLanguagePreview(gate, deps).execute(anonymous(on), { cookie, surface });
  const end = (cookie: unknown, surface: PreviewSurface = 'site') =>
    new EndLanguagePreview(gate, deps).execute(anonymous(), { cookie, surface });
  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): E => {
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };
  const tokenOf = (url: string): string => new URL(url).searchParams.get('token') ?? '';
  const started = async (language = 'fa') => tokenOf(ok(await start(language)).url);
  const cookie = async (language = 'fa') => ok(await redeem(await started(language))).cookie;

  /** Saved Persian texts of every status, of the site and of both panels. */
  function seedTexts() {
    const base = {
      language: 'fa',
      englishFingerprint: '000000000000',
      sensitive: false,
      version: 1,
      authorAccountId: ADMIN,
      approvedByAccountId: null,
      createdAt: T0,
      updatedAt: T0,
    };
    const rows = translations as unknown as {
      rowsOf: (m: typeof market) => Map<string, Record<string, unknown>>;
    };
    const kept = rows.rowsOf(market);
    kept.set('fa\u0000header.search', {
      ...base,
      id: id(1),
      key: 'header.search',
      text: 'جستجو',
      status: 'draft',
    });
    kept.set('fa\u0000header.cart', {
      ...base,
      id: id(2),
      key: 'header.cart',
      text: 'سبد',
      status: 'reviewed',
    });
    kept.set('fa\u0000footer.old', {
      ...base,
      id: id(3),
      key: 'footer.old',
      text: 'کهنه',
      status: 'obsolete',
    });
    kept.set('fa\u0000labels.halal', {
      ...base,
      id: id(4),
      key: 'labels.halal',
      text: 'حلال',
      status: 'needs-approval',
    });
    // The texts of the panels are private: a preview of the site holds none of them.
    for (const [index, key] of ['admin-panel.nav.home', 'seller-panel.nav.home'].entries()) {
      kept.set(`fa\u0000${key}`, {
        ...base,
        id: id(5 + index),
        key,
        text: 'متن پنل',
        status: 'reviewed',
      });
    }
    const keyRows = new Map<string, TranslationKeyRecord>();
    for (const { key } of kept.values() as Iterable<{ key: string }>) {
      const kind = panelOfKey(key) ?? 'site';
      keyRows.set(key, { key, kind, english: 'x', fingerprint: '000000000000', state: 'active' });
    }
    translations.keyRows.set(market.marketId, keyRows);
  }

  beforeEach(() => {
    clock = new FixedClock(T0);
    languages = new InMemoryMarketLanguages();
    translations = new InMemoryTranslations();
    previews = new InMemoryPreviewSessions();
    audit = new RecordingAudit();
    holds = true;
    asked = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      previews,
      languages,
      defaults: new ConfigMarketDefaultLanguage(markets),
      translations,
      secrets: new RandomPreviewSecrets(),
      staff: {
        stillHolds: (_request, holder) => {
          asked.push(holder);
          return Promise.resolve(holds);
        },
      },
      site: new ConfigPreviewSite(markets),
      translators: fullTranslatorAccess,
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    addLanguage('fa', 'draft');
    addLanguage('ar', 'published');
    logs = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    jest.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      logs.push(String(chunk));
      return true;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('starts a preview of a Draft: a one-time link on the buyer site, an audit row without it', async () => {
    const value = ok(await start('fa'));
    const url = new URL(value.url);
    expect(url.origin).toBe(new URL(origin ?? '').origin);
    expect(url.pathname).toBe('/language-preview');
    expect(tokenOf(value.url)).toMatch(/^mlp1_[A-Za-z0-9_-]{43}$/u);
    expect(Temporal.Instant.compare(value.expiresAt, T0.add({ hours: 1 }))).toBe(0);
    const row = previews.rows[0];
    expect(row?.record).toMatchObject({
      language: 'fa',
      adminAccountId: ADMIN,
      adminSessionId: SESSION,
      redeemedAt: null,
    });
    // Only the hash is kept.
    expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(JSON.stringify(previews.rows)).not.toContain(tokenOf(value.url));
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]?.action).toBe('languages.preview.started');
    expect(JSON.stringify(audit.rows)).not.toContain(tokenOf(value.url));
    expect(logs.join('\n')).not.toContain(tokenOf(value.url));
  });

  it('starts a preview of a Published language, never of the default, a turned-off or unknown one', async () => {
    expect(ok(await start('ar')).url).toContain('token=');
    expect(failure(await start(markets.get(market.marketId).defaultLocale))).toMatchObject({
      code: expect.stringMatching(/^(languages\.not-found|validation\.failed)$/u) as unknown,
    });
    addLanguage('fa', 'turned-off');
    expect(failure(await start('fa'))).toEqual({ code: 'languages.not-found' });
    expect(failure(await start('xx'))).toMatchObject({ code: 'validation.failed' });
    expect(failure(await start(42))).toMatchObject({ code: 'validation.failed' });
  });

  it('previews every language of the registry but the default one', async () => {
    const defaultLanguage = markets.get(market.marketId).defaultLocale;
    for (const language of SUPPORTED_LANGUAGE_CODES.filter((code) => code !== defaultLanguage)) {
      addLanguage(language, 'draft');
      expect(ok(await read(await cookie(language)))).toMatchObject({ language });
    }
  });

  it('refuses a non-admin actor', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: ADMIN,
        sessionId: SESSION,
        sellerId: null,
      }),
      'preview-customer',
    );
    expect(failure(await start('fa', customer))).toEqual({ code: 'access.denied' });
  });

  it('redeems a link once: a second redeem is refused', async () => {
    const token = await started();
    const first = ok(await redeem(token));
    expect(first.cookie).toMatch(/^mlc1_[A-Za-z0-9_-]{43}$/u);
    expect(first.language).toBe('fa');
    expect(failure(await redeem(token))).toEqual({ code: 'languages.preview-invalid' });
    expect(JSON.stringify(previews.rows)).not.toContain(first.cookie);
    expect(logs.join('\n')).not.toContain(first.cookie);
  });

  it('refuses a link after one hour, in another Market, or malformed', async () => {
    const token = await started();
    expect(failure(await redeem(token, other))).toEqual({ code: 'languages.preview-invalid' });
    clock.set(T0.add({ hours: 1 }));
    expect(failure(await redeem(token))).toEqual({ code: 'languages.preview-invalid' });
    expect(failure(await redeem('not-a-token'))).toEqual({ code: 'languages.preview-invalid' });
    expect(failure(await redeem(undefined))).toEqual({ code: 'languages.preview-invalid' });
  });

  it("reads the language's saved texts of every status but Obsolete", async () => {
    seedTexts();
    const value = ok(await read(await cookie()));
    expect(value).toMatchObject({ language: 'fa', startedBy: ADMIN });
    expect(value.messages).toEqual({
      'header.cart': 'سبد',
      'header.search': 'جستجو',
      'labels.halal': 'حلال',
    });
    expect(asked).toEqual([{ accountId: ADMIN, sessionId: SESSION }]);
  });

  it('refuses a read once the admin lost the session or the permission', async () => {
    const value = await cookie();
    holds = false;
    expect(failure(await read(value))).toEqual({ code: 'languages.preview-invalid' });
    holds = true;
    expect(ok(await read(value)).language).toBe('fa');
  });

  it('fails closed when the staff check throws', async () => {
    const value = await cookie();
    deps = { ...deps, staff: { stillHolds: () => Promise.reject(new Error('down')) } };
    expect(failure(await read(value))).toEqual({ code: 'languages.preview-invalid' });
  });

  it('refuses a read after one hour, in another Market, after the language was turned off, or after Exit', async () => {
    const value = await cookie();
    expect(failure(await read(value, other))).toEqual({ code: 'languages.preview-invalid' });
    addLanguage('fa', 'turned-off');
    expect(failure(await read(value))).toEqual({ code: 'languages.preview-invalid' });
    addLanguage('fa', 'draft');
    expect(ok(await read(value)).language).toBe('fa');
    expect(ok(await end(value))).toEqual({ ended: true });
    expect(ok(await end(value))).toEqual({ ended: false });
    expect(failure(await read(value))).toEqual({ code: 'languages.preview-invalid' });
    const later = await cookie();
    clock.set(T0.add({ hours: 1 }));
    expect(failure(await read(later))).toEqual({ code: 'languages.preview-invalid' });
  });

  it('refuses a link token used as a cookie and a cookie used as a link', async () => {
    const token = await started();
    expect(failure(await read(token))).toEqual({ code: 'languages.preview-invalid' });
    const value = ok(await redeem(token)).cookie;
    expect(failure(await redeem(value))).toEqual({ code: 'languages.preview-invalid' });
    expect(ok(await end('garbage'))).toEqual({ ended: false });
  });

  describe.each([
    ['seller-panel', 'admin-panel'],
    ['admin-panel', 'seller-panel'],
  ] as const)('of the %s (translation plan 1.3 and 1.4)', (PANEL, OTHER) => {
    const origin = `https://${PANEL}.preview.test`;
    const panelToken = async (language = 'fa') =>
      tokenOf(ok(await start(language, admin(), PANEL)).url);
    const panelCookie = async (language = 'fa') =>
      ok(await redeem(await panelToken(language), market, PANEL)).cookie;

    beforeEach(() => {
      deps = {
        ...deps,
        site: { originOf: (_market, surface) => (surface === PANEL ? origin : null) },
      };
    });

    it('opens the panel, and says so in the audit row', async () => {
      const url = new URL(ok(await start('fa', admin(), PANEL)).url);
      expect(url.origin + url.pathname).toBe(`${origin}/language-preview`);
      expect(audit.rows[0]).toMatchObject({ after: { language: 'fa', surface: PANEL } });
    });

    it('shows the saved texts of that panel, and nothing of the site or the other panel', async () => {
      seedTexts();
      expect(ok(await read(await panelCookie(), market, PANEL)).messages).toEqual({
        [`${PANEL}.nav.home`]: 'متن پنل',
      });
    });

    it('is worth nothing on the site, nor a preview of the site in the panel', async () => {
      const token = await panelToken();
      expect(failure(await redeem(token))).toEqual({ code: 'languages.preview-invalid' });
      // The refused redeem did not spend the link.
      const value = ok(await redeem(token, market, PANEL)).cookie;
      expect(failure(await read(value))).toEqual({ code: 'languages.preview-invalid' });
      expect(ok(await end(value))).toEqual({ ended: false });
      expect(ok(await read(value, market, PANEL)).language).toBe('fa');
      expect(ok(await end(value, PANEL))).toEqual({ ended: true });
      expect(failure(await read(value, market, PANEL))).toEqual({
        code: 'languages.preview-invalid',
      });
      const panelCookieValue = await panelCookie();
      expect(failure(await read(panelCookieValue, market, OTHER))).toEqual({
        code: 'languages.preview-invalid',
      });
      deps = { ...deps, site: new ConfigPreviewSite(markets) };
      const siteToken = await started();
      expect(failure(await redeem(siteToken, market, PANEL))).toEqual({
        code: 'languages.preview-invalid',
      });
    });

    it('needs the language in the Market, whatever its state on the site', async () => {
      addLanguage('fa', 'turned-off');
      expect(ok(await read(await panelCookie(), market, PANEL)).language).toBe('fa');
      expect(failure(await start('de', admin(), PANEL))).toEqual({ code: 'languages.not-found' });
      const value = await panelCookie();
      languages.rows.set(market.marketId, []);
      expect(failure(await read(value, market, PANEL))).toEqual({
        code: 'languages.preview-invalid',
      });
    });

    it('asks the admin again on every read', async () => {
      const value = await panelCookie();
      holds = false;
      expect(failure(await read(value, market, PANEL))).toEqual({
        code: 'languages.preview-invalid',
      });
    });

    it('keeps a scoped translator to the surfaces of their scope', async () => {
      const scoped = (surfaces: readonly LanguageSurface[]) => ({
        ...fullTranslatorAccess,
        limitOf: () => Promise.resolve(accessOf({ languages: ['fa'], surfaces }, false)),
      });
      deps = { ...deps, translators: scoped(['site']) };
      expect(failure(await start('fa', admin(), PANEL))).toEqual({ code: 'access.denied' });
      deps = { ...deps, translators: scoped([PANEL]) };
      expect(ok(await start('fa', admin(), PANEL)).url).toContain('token=');
      expect(failure(await start('fa'))).toEqual({ code: 'access.denied' });
    });

    it('refuses a surface that has no preview, and a Market without an address for it', async () => {
      for (const surface of ['shop', 7, null]) {
        expect(failure(await start('fa', admin(), surface))).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'surface', code: 'value' }],
        });
      }
      deps = { ...deps, site: { originOf: () => null } };
      expect(failure(await start('fa', admin(), PANEL))).toEqual({
        code: 'languages.preview-unavailable',
      });
    });
  });
});

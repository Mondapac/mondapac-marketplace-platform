import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { InMemoryAuditTrail } from '../../../../test/support/change-trail-fakes';
import { followingDefaults, followingTexts } from '../../../../test/support/followed-texts';
import { MemoryMailTexts } from '../../../../test/support/mail-text-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import {
  LaidOutMailTransport,
  mailLayoutSettings,
  mailPreviewer,
} from '../../../platform/mail/layout/laid-out-mail-transport';
import {
  MailSendError,
  type MailMessage,
  type OutgoingMail,
} from '../../../platform/mail/mail-transport';
import type { FollowedTexts } from '../../../platform/mail/texts/compose-mail';
import {
  defaultEdit,
  mailTextsWithDraft,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import type { MailTexts } from '../../../platform/mail/texts/mail-parts';
import {
  MAILS,
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  TYPED_MAILS,
  type RegisteredMailId,
  type TypedMailId,
} from '../../../platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { StoredMailText } from '../domain/mail-text';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import { HmacUnsubscribeTokens } from '../infrastructure/hmac-unsubscribe-tokens';
import { SAMPLE_UNSUBSCRIBE_TOKEN } from './marketing-mail-flow';
import {
  TEST_LINE,
  type MailTextPreviewDependencies,
  type PreviewInput,
} from './mail-text-preview-flow';
import { PreviewMailText } from './use-cases/preview-mail-text.use-case';
import { TestMailTexts } from './use-cases/test-mail-texts.use-case';

// The preview and the test of the emails' texts on both Market fixtures (email texts plan PR 1.5): a preview
// sends and stores nothing; a test goes to the calling admin's own address only, is marked, counted and
// audited; both show samples, never a value of an order or a customer.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const SHIPPED = 'notifications.order-shipped';
const CART = 'notifications.cart-reminder-first';
const ADMIN_EMAIL = 'admin.private@staff.example';
/** A mail without typed parts, made up in this file's own registry: one day every real mail has parts. */
const untyped = 'notifications.made-up' as RegisteredMailId;
Object.assign(MAILS, { [untyped]: { ...MAILS[SHIPPED], states: undefined, texts: null } });
/** Every mail that is composed from its parts, in each of its states. */
const typed = MAILS_WITH_PARTS.flatMap((mail) =>
  stateIdsOf(mail).map((state) => ({ mail, state, texts: mailTextsOf(mail, state)! })),
);

const words = (mail: TypedMailId, texts: Record<string, string> = {}): EditedMailText => {
  const same = defaultEdit(TYPED_MAILS[mail]);
  return { ...same, texts: { ...same.texts, ...texts } };
};
const stored = (text: unknown): StoredMailText => ({ text, baseFingerprint: 'base' });
/** Every text of a mail in a language, as `languages` serves them. */
const catalogueOf = (mail: TypedMailId): Record<string, string> => {
  const { parts }: MailTexts = TYPED_MAILS[mail];
  return {
    [`${mail}.subject`]: 'FA subject',
    ...Object.fromEntries(
      parts.map(({ id: part, slots }) => [
        `${mail}.${part}`,
        `FA ${part} ${(slots?.required ?? []).map((slot) => `{${slot}}`).join(' ')}`.trim(),
      ]),
    ),
  };
};

describe.each(['AU', 'ZZ'] as const)('looking at the emails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const by = (population: 'admin' | 'customer' = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const admin = by();
  const standard = new ConfigNotificationsPolicy(markets).defaultLocale(market);

  let texts: MemoryMailTexts;
  let audit: InMemoryAuditTrail;
  let sent: MailMessage[];
  let order: string[];
  let ownEmail: unknown;
  let identified: boolean;
  let contact: { email: string } | null;
  let left: number;
  let failure: (message: MailMessage) => Error | null;
  let catalogue: Record<string, string>;
  /** Translations of an edited text; null: those of the code's English. */
  let followed: FollowedTexts | null;
  let allowed: (declaration: string) => boolean;
  let deps: MailTextPreviewDependencies;

  let logged: string[];
  afterEach(() => jest.restoreAllMocks());
  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...entry: unknown[]) => {
        logged.push(JSON.stringify(entry));
      });
    }
    const clock = new FixedClock(T0);
    texts = new MemoryMailTexts();
    audit = new InMemoryAuditTrail(clock);
    sent = [];
    order = [];
    ownEmail = ok(ADMIN_EMAIL);
    identified = true;
    contact = { email: 'help@market.example' };
    left = Infinity;
    failure = () => null;
    catalogue = {};
    followed = null;
    allowed = () => true;
    const base = new ConfigNotificationsPolicy(markets);
    let next = 0x1000;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      texts,
      contacts: { latest: () => Promise.resolve(contact) },
      ids: { next: () => id(next++) },
      audit: {
        record: (...entry: Parameters<InMemoryAuditTrail['record']>) => {
          order.push('audit');
          return audit.record(...entry);
        },
      },
      policy: Object.assign(Object.create(base) as ConfigNotificationsPolicy, {
        unsubscribeUrls: (_market: unknown, token: string) => ({
          page: `https://shop.example/unsubscribe?token=${token}`,
          oneClick: `https://api.example/unsubscribe?token=${token}`,
        }),
        defaultSupportEmail: () => null,
      }),
      clock,
      identity: { ownAdminEmail: () => Promise.resolve(ownEmail) },
      languages: {
        publishedLanguages: () => Promise.resolve([standard, 'fa']),
        translationCatalogue: () => Promise.resolve(followed ?? followingDefaults(catalogue)),
      },
      previewer: mailPreviewer(markets, null),
      transport: {
        send: (message: MailMessage) => {
          order.push('send');
          const error = failure(message);
          if (error !== null) return Promise.reject(error);
          sent.push(message);
          return Promise.resolve();
        },
      },
      sender: { isIdentified: () => Promise.resolve(identified) },
      testLimit: { take: () => Promise.resolve(left-- > 0 ? null : 1800) },
    } as unknown as MailTextPreviewDependencies;
  });

  const gate = () =>
    createUseCaseGate(markets, {
      check: (_context: unknown, declaration: unknown) =>
        Promise.resolve(
          allowed(JSON.stringify(declaration))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    } as never);
  const show = (input: Partial<PreviewInput> = {}, context: CallContext = admin) =>
    new PreviewMailText(gate(), deps).execute(context, {
      mailId: SHIPPED,
      stateId: null,
      source: 'saved',
      text: null,
      language: null,
      ...input,
    });
  const shown = async (input: Partial<PreviewInput> = {}) => {
    const result = await show(input);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const test = (mails: unknown, context: CallContext = admin) =>
    new TestMailTexts(gate(), deps).execute(context, { mails });
  const tested = async (...mails: { mail: string; state?: string | null }[]) => {
    const result = await test(mails);
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? 'ok' : result.error!.code;
  let rows = 0;
  const keep = async (
    mailId: TypedMailId,
    { draft = null, published = null }: { draft?: unknown; published?: unknown },
  ) => {
    const write = { at: T0, by: id<'Account'>(0xad) } as never;
    const row = { id: id<'MailText'>(0x9000 + (rows += 1)), mailId, stateId: null };
    await texts.create(
      market,
      { ...row, draft: draft === null ? null : stored(draft) } as never,
      write,
    );
    if (published !== null) {
      await texts.setPublished(market, { id: row.id, version: 1 }, stored(published), true, write);
    }
    return row.id;
  };

  describe('a preview', () => {
    it('shows the written words, the draft, the words in force and the default', async () => {
      expect(await shown()).toMatchObject({ from: 'default', language: standard, problems: [] });
      await keep(SHIPPED, {
        draft: words(SHIPPED, { heading: 'Draft heading' }),
        published: words(SHIPPED, { heading: 'Heading in force' }),
      });
      const written = words(SHIPPED, { heading: 'On the screen' });
      for (const [source, from, heading] of [
        ['written', 'written', 'On the screen'],
        ['saved', 'draft', 'Draft heading'],
        ['in-force', 'published', 'Heading in force'],
        ['default', 'default', words(SHIPPED).texts.heading!],
      ] as const) {
        const view = await shown({ source, text: source === 'written' ? written : null });
        expect(view.from).toBe(from);
        expect(view.text).toContain(heading);
        if (view.html !== null) expect(view.html).toContain('<html');
      }
      // Nothing is stored, sent or audited.
      expect((await texts.all(market))[0]!.version).toBe(2);
      expect([sent, audit.entries]).toEqual([[], []]);
    });

    it('shows the default when the words in force do not fit the email any more', async () => {
      await keep(SHIPPED, { published: { texts: {}, removed: [], added: [] } });
      expect(await shown({ source: 'in-force' })).toMatchObject({ from: 'default' });
    });

    it('shows words with problems and says them, with the locked parts of the code', async () => {
      const locked = TYPED_MAILS[SHIPPED].parts.find((part) => part.lock !== null)!;
      const text = {
        ...words(SHIPPED, { heading: 'See evil.com <script>x</script>', [locked.id]: 'Mine' }),
        removed: [locked.id],
      };
      const view = await shown({ source: 'written', text });
      expect(view.problems).toContainEqual({ code: 'content.address', part: 'heading' });
      expect(view.text).not.toContain('Mine');
      const standardText = (await shown({ source: 'default' })).text;
      const label = locked.text.split('{')[0]!.trim();
      if (standardText.includes(label)) expect(view.text).toContain(label);
      // Written markup is words, not markup.
      expect(view.html ?? '').not.toContain('<script');
    });

    it('is in the asked language only when every part is translated', async () => {
      expect((await shown({ language: 'fa' })).language).toBe(standard);
      catalogue = catalogueOf(SHIPPED);
      const view = await shown({ language: 'fa' });
      expect(view).toMatchObject({ language: 'fa', languages: [standard, 'fa'] });
      expect(view.text).toContain('FA ');
      if (view.html !== null) expect(view.html).toContain('dir="rtl"');
      // Edited words are sent in the default language until their translations follow.
      const text = words(SHIPPED, { heading: 'Mine' });
      expect((await shown({ source: 'written', text, language: 'fa' })).language).toBe(standard);
      const edited = mailTextsWithDraft(TYPED_MAILS[SHIPPED], text);
      followed = followingTexts(SHIPPED, edited, catalogue);
      expect((await shown({ source: 'written', text, language: 'fa' })).language).toBe('fa');
      expect((await shown({ source: 'default', language: 'fa' })).language).toBe(standard);
    });

    it('translates a marketing email with its footer, or not at all', async () => {
      catalogue = catalogueOf(CART);
      expect((await shown({ mailId: CART, language: 'fa' })).language).toBe(standard);
      catalogue['notifications.marketing-footer.body'] = [
        '--',
        'FA footer {senderName}',
        'FA stop: {unsubscribeUrl}',
        'FA ask: {contactEmail}',
      ].join('\n');
      const view = await shown({ mailId: CART, language: 'fa' });
      expect(view.language).toBe('fa');
      expect(view.text).toContain('FA footer');
    });

    it('shows the footer of a marketing email also while the Market is not set up', async () => {
      expect((await shown({ mailId: CART })).text).toContain('unsubscribe?token=sample');
      contact = null;
      identified = false;
      deps = {
        ...deps,
        policy: Object.assign(Object.create(deps.policy) as typeof deps.policy, {
          unsubscribeUrls: () => null,
        }),
      };
      const { text } = await shown({ mailId: CART });
      expect(text).toContain('{unsubscribeUrl}');
      expect(text).toContain('{contactEmail}');
    });

    it('shows every typed email in every state, with no slot left open', async () => {
      for (const { mail, state } of typed) {
        const view = await shown({ mailId: mail, stateId: state });
        expect([mail, `${view.subject} ${view.text}`.match(/\{\w+\}/u)]).toEqual([mail, null]);
      }
    });

    it('shows the words of every open part in the laid out email', async () => {
      for (const { mail, state, texts: each } of typed) {
        const open = each.parts.filter(({ lock }) => lock === null);
        if (open.length === 0) continue;
        const marks = new Map(open.map((part, at) => [part.id, `Marked${'abcdefghijklm'[at]}`]));
        const text = {
          texts: Object.fromEntries(open.map((p) => [p.id, `${p.text} ${marks.get(p.id)}`])),
          removed: [],
          added: [],
        };
        const { html, subject } = await shown({
          mailId: mail,
          stateId: state,
          source: 'written',
          text,
        });
        if (html === null) continue;
        const missing = open.filter(({ id: part, type }) =>
          type === 'subject'
            ? !subject.includes(marks.get(part)!)
            : !html.includes(marks.get(part)!),
        );
        expect([mail, missing.map(({ id: part }) => part)]).toEqual([mail, []]);
      }
    });

    it('shows a view-only email, and says that no other words can come in force', async () => {
      const mailId = 'notifications.mail-text-changed';
      expect(await shown({ mailId, source: 'default' })).toMatchObject({
        from: 'default',
        problems: [],
      });
      const added = [{ id: 'added-1', after: 'not-expected', text: 'All is well.' }];
      const text = { texts: {}, removed: [], added };
      expect(await shown({ mailId, source: 'written', text })).toMatchObject({
        from: 'written',
        problems: [{ code: 'mail.view-only' }],
      });
    });

    it('refuses what it does not know', async () => {
      const text = words(SHIPPED);
      for (const [input, refusal] of [
        [{ mailId: 'notifications.gone' }, 'notifications.mail-text-not-found'],
        [{ mailId: 'toString' }, 'notifications.mail-text-not-found'],
        [{ stateId: 'late' }, 'notifications.mail-text-not-found'],
        [{ mailId: untyped, stateId: stateIdsOf(untyped)[0] }, 'notifications.mail-text-not-ready'],
        [{ source: 'other' }, 'validation.failed'],
        [{ source: 'written' }, 'validation.failed'],
        [{ source: 'written', text: 'words' }, 'validation.failed'],
        [{ source: 'saved', text }, 'validation.failed'],
        [{ language: 'xx' }, 'validation.failed'],
        [{ language: 7 }, 'validation.failed'],
      ] as const) {
        expect(codeOf(await show(input))).toBe(refusal);
      }
    });
  });

  describe('a test', () => {
    it('goes to the own address only, marked, with samples, and is audited first', async () => {
      const heading = 'Draft heading';
      const row = await keep(SHIPPED, { draft: words(SHIPPED, { heading }) });
      const view = await tested({ mail: SHIPPED }, { mail: CART, state: null });
      expect(view).toEqual({
        mails: [
          { mailId: SHIPPED, stateId: null, from: 'draft', outcome: 'sent', problems: [] },
          { mailId: CART, stateId: null, from: 'default', outcome: 'sent', problems: [] },
        ],
        retryAt: null,
      });
      expect(order).toEqual(['audit', 'send', 'send']);
      expect(sent.map(({ to }) => to)).toEqual([ADMIN_EMAIL, ADMIN_EMAIL]);
      for (const mail of sent) {
        expect(mail.subject.startsWith('[Test] ')).toBe(true);
        expect(mail.text.startsWith(`${TEST_LINE}\n`)).toBe(true);
        expect(mail.document!.blocks[0]).toEqual({ kind: 'notice', tone: 'info', text: TEST_LINE });
        expect(mail.language).toBeUndefined();
      }
      expect(sent[0]!.text).toContain(heading);
      expect(sent[0]!.listUnsubscribe).toBeUndefined();
      expect(sent[1]).toMatchObject({
        family: 'marketing',
        marketingTopic: 'cart',
        listUnsubscribe: 'https://api.example/unsubscribe?token=sample',
      });
      expect(audit.entries).toHaveLength(1);
      const entry = JSON.stringify(audit.entries);
      expect(entry).toContain('notifications.mail-texts.tested');
      expect(entry).toContain(row);
      expect(entry).not.toContain(ADMIN_EMAIL);
      expect(entry).not.toContain(heading);
      expect(JSON.stringify(view)).not.toContain(ADMIN_EMAIL);
    });

    it('sends the words in force when there is no draft', async () => {
      await keep(SHIPPED, { published: words(SHIPPED, { heading: 'Heading in force' }) });
      expect((await tested({ mail: SHIPPED })).mails[0]!.from).toBe('published');
      expect(sent[0]!.text).toContain('Heading in force');
    });

    it('sends no words with problems, but the other emails', async () => {
      await keep(SHIPPED, { draft: words(SHIPPED, { heading: 'See evil.com' }) });
      const mails = [{ mail: SHIPPED }, { mail: CART }];
      expect((await tested(...mails)).mails).toMatchObject([
        { outcome: 'problems', problems: [{ code: 'content.address', part: 'heading' }] },
        { outcome: 'sent' },
      ]);
      expect(sent.map(({ mail }) => mail)).toEqual([CART]);
    });

    it('says which email is not ready or has no sender, and counts and audits neither', async () => {
      identified = false;
      left = 0;
      const mails = [{ mail: untyped, state: stateIdsOf(untyped)[0]! }, { mail: CART }];
      expect(await tested(...mails)).toMatchObject({
        mails: [{ outcome: 'not-ready', from: null }, { outcome: 'sender-unconfigured' }],
        retryAt: null,
      });
      expect([order, left]).toEqual([[], 0]);
    });

    it('stops at the limit of the hour, and says when it is over', async () => {
      left = 1;
      const view = await tested({ mail: SHIPPED }, { mail: CART });
      expect(view.mails.map(({ outcome }) => outcome)).toEqual(['sent', 'limit']);
      expect(view.retryAt!.toString()).toBe('2027-01-10T02:30:00Z');
      expect(sent).toHaveLength(1);
      expect((await tested({ mail: SHIPPED })).mails[0]!.outcome).toBe('limit');
      expect([sent.length, audit.entries.length]).toEqual([1, 1]);
      expect(logged.at(-1)).toContain('"outcome":"limit"');
    });

    it('says for each email whether it left, and logs no address', async () => {
      failure = ({ mail, to }) =>
        mail === CART
          ? new MailSendError('mail.transport-timeout')
          : mail === SHIPPED
            ? new MailSendError('mail.transport-refused')
            : new Error(`cannot send to ${to}`);
      const { mail: other } = typed.find(
        ({ mail, state, texts: { family } }) =>
          ![SHIPPED, CART].includes(mail) && state === null && family !== 'marketing',
      )!;
      const view = await tested({ mail: SHIPPED }, { mail: CART }, { mail: other });
      expect(view.mails.map(({ outcome }) => outcome)).toEqual(['not-sent', 'unknown', 'unknown']);
      expect(logged.join()).toContain('notifications.mail-text-test.failed');
      expect(logged.join()).not.toContain(ADMIN_EMAIL);
    });

    it('sends nothing without a confirmed address of its own or a session of an admin', async () => {
      ownEmail = ok(null);
      expect(codeOf(await test([{ mail: SHIPPED }]))).toBe(
        'notifications.mail-text-test-no-address',
      );
      ownEmail = err({ code: 'access.denied' });
      expect(codeOf(await test([{ mail: SHIPPED }]))).toBe('access.denied');
      ownEmail = ok(ADMIN_EMAIL);
      expect(codeOf(await test([{ mail: SHIPPED }], by('customer')))).toBe('access.denied');
      expect(codeOf(await show({}, by('customer')))).toBe('access.denied');
      expect(order).toEqual([]);
    });

    it('is refused in a session that acts as a seller, and so is a preview', async () => {
      const acting = {
        ...admin,
        actor: { ...admin.actor, actingAs: { adminAccountId: id<'Account'>(0xad) } },
      } as unknown as CallContext;
      expect(codeOf(await test([{ mail: SHIPPED }], acting))).toBe('access.denied');
      expect(codeOf(await show({}, acting))).toBe('access.denied');
      expect(order).toEqual([]);
    });

    it('is marked in both parts of every typed email that leaves', async () => {
      const left: OutgoingMail[] = [];
      const transport = new LaidOutMailTransport(
        { send: (mail) => Promise.resolve(void left.push(mail)) },
        (message) => mailLayoutSettings(markets, message),
      );
      deps = { ...deps, transport };
      for (const { mail, state } of typed) await tested({ mail, state });
      expect(left).toHaveLength(typed.length);
      for (const { subject, text, html } of left) {
        expect(subject.startsWith('[Test] ')).toBe(true);
        expect(text).toContain(TEST_LINE);
        if (code === 'AU') expect(html).toBeDefined();
        if (html !== undefined) expect(html).toContain(TEST_LINE);
      }
    });

    it('has an unsubscribe link of nobody', () => {
      const tokens = new HmacUnsubscribeTokens(new Uint8Array(32).fill(3));
      expect(tokens.verify(market, SAMPLE_UNSUBSCRIBE_TOKEN)).toBeNull();
    });

    it('needs the key to edit, a preview only the key to view', async () => {
      allowed = (declaration) => !declaration.includes('mail-text.edit');
      expect(codeOf(await test([{ mail: SHIPPED }]))).toBe('access.denied');
      expect(codeOf(await show())).toBe('ok');
      expect(sent).toEqual([]);
    });

    it('takes one to ten different emails and nothing else, also no address', async () => {
      const one = { mail: SHIPPED };
      const eleven = Array.from({ length: 11 }, (_, n) => ({ mail: SHIPPED, state: String(n) }));
      for (const mails of [
        undefined,
        [],
        eleven,
        [one, { ...one, state: null }],
        [{ ...one, to: 'x@example.test' }],
        [SHIPPED],
        [null],
        [{ mail: JSON.parse(`${'['.repeat(30_000)}${']'.repeat(30_000)}`) as unknown }],
        [{ mail: SHIPPED, state: {} }],
      ]) {
        expect(codeOf(await test(mails))).toBe('validation.failed');
      }
      expect(codeOf(await test([one, { mail: 'notifications.gone' }]))).toBe(
        'notifications.mail-text-not-found',
      );
      expect(order).toEqual([]);
    });

    it('names the kind of every typed marketing email, as a real one does', async () => {
      const marketing = typed.filter(({ texts: { family } }) => family === 'marketing');
      expect(marketing.length).toBeGreaterThan(0);
      for (const { mail, state } of marketing) await tested({ mail, state });
      expect(sent).toHaveLength(marketing.length);
      expect(sent.filter(({ marketingTopic }) => marketingTopic === undefined)).toEqual([]);
    });
  });
});

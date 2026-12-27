import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeChangeActors } from '../../../../test/support/change-trail-fakes';
import { MemoryMailTexts } from '../../../../test/support/mail-text-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import {
  defaultEdit,
  defaultFingerprint,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import {
  MAILS,
  TRANSLATED_MAILS,
  TYPED_MAILS,
  type TypedMailId,
} from '../../../platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LISTS_AUDIT_LIST_KEYS } from '../../lists/domain/audit';
import {
  NOTIFICATIONS_MAIL_TEXT_EDIT,
  NOTIFICATIONS_MAIL_TEXT_VIEW,
} from '../contracts/permissions';
import { MAIL_TEXT_TOPICS, type MailTextListDependencies } from './mail-text-list-flow';
import { NOTIFICATIONS_LISTS } from './saved-filters/list-definitions';
import { CountMailTexts } from './use-cases/count-mail-texts.use-case';
import { ExportMailTexts } from './use-cases/export-mail-texts.use-case';
import { ListMailTexts } from './use-cases/list-mail-texts.use-case';

// The Emails super list on both Market fixtures (email texts plan PR 1.6): the views and their counts, the
// search, every filter, the sorts, the pages, the export and the saved filters.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const SHIPPED = 'notifications.order-shipped';
const CART = 'notifications.cart-reminder-first';
const DECLINED = 'certification.decision.declined';
const [ADA, BEN, GONE] = [id<'Account'>(0xad), id<'Account'>(0xbe), id<'Account'>(0xcc)];
const LIST = NOTIFICATIONS_LISTS[0]!;

type Query = Readonly<Record<string, unknown>>;

describe.each(['AU', 'ZZ'] as const)('the list of the emails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const by = (population: 'admin' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADA,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const admin = by('admin');

  let texts: MemoryMailTexts;
  let outdated: ReadonlyMap<string, readonly string[]> | null;
  let deps: MailTextListDependencies;
  let isAllowed: boolean;
  const gate = createUseCaseGate(markets, {
    check: () =>
      Promise.resolve(
        isAllowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      ),
  } as never);

  const stored = (mail: TypedMailId, words: Record<string, string> = {}) => {
    const same = defaultEdit(TYPED_MAILS[mail]);
    const text: EditedMailText = { ...same, texts: { ...same.texts, ...words } };
    return { text, baseFingerprint: defaultFingerprint(TYPED_MAILS[mail]) };
  };
  const put = (
    n: number,
    mailId: TypedMailId,
    changedBy: Id<'Account'>,
    row: { published?: unknown; draft?: unknown },
  ) =>
    texts.rows.set(`${market.marketId}|${id(n)}`, {
      id: id(n),
      mailId,
      stateId: null,
      version: n,
      revision: 1,
      published: null,
      draft: null,
      ...row,
      changedAt: T0.add({ hours: n }),
      changedBy,
    } as never);

  beforeEach(() => {
    isAllowed = true;
    outdated = new Map([[`${CART}.heading`, ['ar', 'fa']]]);
    texts = new MemoryMailTexts();
    put(1, SHIPPED, ADA, { published: stored(SHIPPED, { subject: 'It left the shop' }) });
    put(2, CART, BEN, { draft: stored(CART, { heading: 'Drafted words' }) });
    put(3, DECLINED, GONE, {
      published: { ...stored(DECLINED), baseFingerprint: 'a'.repeat(64) },
    });
    const actors = new FakeChangeActors();
    actors.labels.set(ADA, { displayName: 'Ada', kind: 'member' } as never);
    actors.labels.set(BEN, { displayName: 'Ben', kind: 'member' } as never);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      texts,
      actors,
      languages: { outdatedMailKeys: () => Promise.resolve(outdated) },
      policy: { isMailTextEditingOn: () => false },
      clock: new FixedClock(T0),
      sheetWriter: new ExceljsSheetWriter(),
    } as unknown as MailTextListDependencies;
  });

  const list = async (query: Query = {}, context: CallContext = admin) => {
    const result = await new ListMailTexts(gate, deps).execute(context, {
      pageSize: '100',
      ...query,
    });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  /** The rows of every page: there are more emails than fit on the longest one. */
  const rowsOf = async (query: Query) => {
    const first = await list(query);
    const rows = [...first.items];
    for (let page = 2; rows.length < first.total!; page += 1) {
      const { items } = await list({ ...query, page: String(page) });
      if (items.length === 0) break;
      rows.push(...items);
    }
    return rows;
  };
  const ids = async (query: Query) => (await rowsOf(query)).map((row) => row.id);
  const counts = async (query: Query = {}) => {
    const result = await new CountMailTexts(gate, deps).execute(admin, query);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const file = async (query: Query) => {
    const result = await new ExportMailTexts(gate, deps).execute(admin, query);
    if (!result.ok) return result.error;
    let content = '';
    for await (const chunk of result.value.chunks) content += String(chunk);
    return { filename: result.value.filename, rows: content.trim().split('\r\n') };
  };

  it('shows every row once, under a name of its own, by who gets the email', async () => {
    const all = await ids({});
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThanOrEqual(Object.keys(MAILS).length);
    const { isEditingOn, editors } = await list();
    const items = await rowsOf({});
    expect(isEditingOn).toBe(false);
    // Whoever cannot be named any more is no choice of the filter.
    expect(editors).toEqual([
      { id: ADA, name: 'Ada' },
      { id: BEN, name: 'Ben' },
    ]);
    const order = [...new Set(items.map(({ mail }) => mail.recipient))];
    expect(order).toEqual(['customer', 'seller', 'agent', 'admin', 'support']);
    for (const { mail } of items) expect(MAIL_TEXT_TOPICS).toContain(mail.topic);
  });

  it('counts the views under the search and the filters, as the list shows them', async () => {
    const all = await counts();
    expect(all.customers + all.sellers + all.admins + all.agents).toBe(all.all);
    expect([all.edited, all.attention]).toEqual([2, 2]);
    for (const query of [{}, { q: 'order' }, { topic: 'security' }]) {
      const found = await counts(query);
      for (const view of ['all', 'customers', 'sellers', 'admins', 'agents', 'edited'] as const) {
        expect([view, (await ids({ ...query, view })).length]).toEqual([view, found[view]]);
      }
    }
  });

  it('says what needs somebody: another default, or a translation that is behind', async () => {
    const rows = new Map((await list({ view: 'attention' })).items.map((row) => [row.id, row]));
    expect(rows.get(DECLINED)?.attention).toEqual(['default-changed']);
    expect(rows.get(CART)).toMatchObject({
      attention: ['translation-outdated'],
      outdatedLanguages: ['ar', 'fa'],
    });
    outdated = null;
    expect(await ids({ view: 'attention' })).toEqual([DECLINED]);
    expect((await list({ q: 'cart' })).items[0]?.outdatedLanguages).toBeNull();
  });

  it('refuses a file that would leave emails out while the translations cannot be read', async () => {
    outdated = null;
    expect((await list()).isTranslationStateKnown).toBe(false);
    for (const query of [{ view: 'attention' }, { translation: 'up-to-date' }]) {
      expect(await file(query)).toEqual({ code: 'notifications.mail-text-translations-unknown' });
    }
    const whole = await file({ columns: 'attention' });
    expect(JSON.stringify(whole)).toContain('Translation not checked');
  });

  it('counts the footer of marketing emails: with it behind, they go out in English', async () => {
    outdated = new Map([['notifications.marketing-footer.body', ['fa']]]);
    const shown = (await list({ translation: 'out-of-date' })).items;
    expect(shown.length).toBeGreaterThan(0);
    expect([...new Set(shown.map(({ mail }) => mail.family))]).toEqual(['marketing']);
    expect(shown.map((row) => row.id)).toContain(CART);
  });

  it('opens without names when nobody can say who the admins are', async () => {
    deps = {
      ...deps,
      actors: { labelsOf: () => Promise.reject(new Error('identity is away')) },
    };
    const { items, editors } = await list({ q: 'It left the shop' });
    expect(items).toMatchObject([{ id: SHIPPED, changedByName: null }]);
    expect(editors).toEqual([]);
    expect((await counts()).edited).toBe(2);
    expect(await file({})).toHaveProperty('rows');
  });

  // Mails to sellers and admins share the words too, but are sent in English only.
  it('counts a translation that several emails share for each of them', async () => {
    outdated = new Map([['identity.mail.common.ignore', ['fa']]]);
    const shown = await ids({ translation: 'out-of-date' });
    const sharing = Object.entries(TRANSLATED_MAILS)
      .filter(([, { parts }]) =>
        parts.some((part) => 'key' in part && part.key === 'identity.mail.common.ignore'),
      )
      .map(([mail]) => mail);
    expect([...shown].sort()).toEqual(sharing.sort());
  });

  it('searches the name, the subject and the words that are sent', async () => {
    expect(await ids({ q: 'it LEFT the shop' })).toEqual([SHIPPED]);
    // A draft is not sent.
    expect(await ids({ q: 'Drafted words' })).toEqual([]);
    expect(await ids({ q: TYPED_MAILS[CART].parts[0]!.text.slice(0, 20) })).toContain(CART);
    expect(await ids({ q: MAILS[CART].name })).toContain(CART);
  });

  it.each<[Query, readonly string[]]>([
    [{ text: 'edited' }, [SHIPPED, DECLINED]],
    [{ text: 'draft' }, [CART]],
    [{ translation: 'out-of-date' }, [CART]],
    [{ editor: ADA }, [SHIPPED]],
    [{ changedFrom: '2027-01-10T04:00:00Z', changedTo: '2027-01-10T05:00:00Z' }, [CART]],
    [{ changedFrom: '2027-01-10T04:00:00Z' }, [CART, DECLINED]],
    [{ recipient: 'seller', text: 'edited' }, [DECLINED]],
    [{ view: 'edited', sort: 'changed' }, [DECLINED, SHIPPED]],
    [{ view: 'edited', sort: 'changed', direction: 'asc' }, [SHIPPED, DECLINED]],
  ])('keeps the rows of %j', async (query, expected) => {
    expect(await ids(query)).toEqual(expected);
  });

  it('puts the emails nobody changed last, whatever the direction', async () => {
    for (const direction of ['asc', 'desc']) {
      const rows = (await list({ sort: 'changed', direction })).items;
      expect(rows.slice(0, 3).every(({ changedAt }) => changedAt !== null)).toBe(true);
      expect(rows[3]!.changedAt).toBeNull();
    }
  });

  it('turns the pages with a total, or with Previous and Next', async () => {
    const first = await list({ pageSize: '40' });
    expect(first).toMatchObject({ page: 1, pageSize: 40, hasNext: true });
    const pages = Math.ceil(first.total! / 40);
    const last = await list({ pageSize: '40', page: String(pages), paging: 'prev-next' });
    const left = first.total! - (pages - 1) * 40;
    expect([last.total, last.hasNext, last.items.length]).toEqual([null, false, left]);
  });

  it('writes the list, or the chosen rows, in a file', async () => {
    const columns = 'recipient,text,attention,changed';
    expect(await file({ view: 'edited', columns })).toEqual({
      filename: 'emails-2027-01-10.csv',
      rows: [
        'Email ID,Email,Sent,Sent to,Text,Has draft,Needs attention,Last change (UTC),Changed by',
        `${SHIPPED},${MAILS[SHIPPED].name},${MAILS[SHIPPED].sentWhen},Customer,Edited,No,,2027-01-10T03:00:00Z,Ada`,
        expect.stringMatching(
          /^certification\.decision\.declined,.*,Seller,Edited,No,Default text changed,2027-01-10T05:00:00Z,$/,
        ),
      ],
    });
    const chosen = await file({ ids: `${CART},${SHIPPED}` });
    expect(chosen).toHaveProperty('rows.length', 3);
    expect(await file({ ids: `${CART},nothing` })).toEqual({
      code: 'notifications.mail-text-not-found',
    });
    expect(await file({ ids: Array(201).fill('x').join() })).toEqual({
      code: 'batch.too-large',
      max: 200,
    });
  });

  it.each<[Query, string]>([
    [{ view: 'mine' }, 'view'],
    [{ q: 'x'.repeat(121) }, 'q'],
    [{ q: 'a\u0000' }, 'q'],
    [{ recipient: 'everyone' }, 'recipient'],
    [{ topic: ['order', 'cart'] }, 'topic'],
    [{ editor: 'Ada' }, 'editor'],
    [{ changedFrom: 'yesterday' }, 'changedFrom'],
    [{ page: '1x' }, 'page'],
    [{ secret: 'x' }, 'secret'],
  ])('refuses %j', async (query, path) => {
    const result = await new ListMailTexts(gate, deps).execute(admin, query);
    expect(result).toMatchObject({
      error: {
        code: 'validation.failed',
        fields: expect.arrayContaining([expect.objectContaining({ path })]) as unknown,
      },
    });
  });

  it('is for an admin with the key to see the texts', async () => {
    const run = (context: CallContext) =>
      Promise.all(
        [ListMailTexts, CountMailTexts, ExportMailTexts].map((type) =>
          new type(gate, deps).execute(context, {}),
        ),
      );
    expect((await run(by('customer'))).some((result) => result.ok)).toBe(false);
    isAllowed = false;
    expect((await run(admin)).some((result) => result.ok)).toBe(false);
    for (const type of [ListMailTexts, CountMailTexts, ExportMailTexts]) {
      expect(type.access.rule).toEqual({
        kind: 'permissions',
        allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key],
      });
    }
  });
});

describe('the saved filters of the Emails list', () => {
  const SAVED = { v: 1, view: 'all', sort: 'recipient', direction: 'asc' };

  it('are read with the key of the list and shared with the key that edits', () => {
    expect(LIST).toMatchObject({
      population: 'admin',
      viewKey: NOTIFICATIONS_MAIL_TEXT_VIEW.key,
      shareKey: NOTIFICATIONS_MAIL_TEXT_EDIT.key,
    });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(LIST.listKey);
  });

  it('keep what the list accepts, and nothing else', () => {
    const saved = {
      ...SAVED,
      view: 'attention',
      q: 'order',
      filters: {
        recipient: 'seller',
        topic: 'order',
        text: 'edited',
        translation: 'out-of-date',
        editor: ADA,
        changedFrom: '2027-01-10T04:00:00Z',
        changedTo: '2027-01-10T05:00:00Z',
      },
    };
    expect(LIST.parsePayload(saved)).toEqual({ ok: true, value: saved });
    for (const filters of [{ recipient: 'x' }, { state: 'late' }]) {
      expect(LIST.parsePayload({ ...SAVED, filters }).ok).toBe(false);
    }
  });
});

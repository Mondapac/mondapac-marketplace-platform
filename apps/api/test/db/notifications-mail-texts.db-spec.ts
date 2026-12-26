import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { NotificationsMailTextStore } from '../../src/modules/notifications/application/mail-text-store';
import { PrismaMailTextRepository } from '../../src/modules/notifications/infrastructure/prisma-mail-text.repository';
import { defaultFingerprint } from '../../src/platform/mail/texts/edited-text';
import { TYPED_MAILS } from '../../src/platform/mail/texts/mail-registry';
import { mailTextsReader } from '../../src/platform/mail/texts/mail-texts-in-force';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl, ownerTestDatabaseUrl } from './test-database';

// The edited mail texts (notifications.mail_texts and mail_text_revisions, ADR-0075) as the application
// role, in both Market fixtures: what the port reads, what the database refuses, and the history that
// nobody can change. Every test rolls its rows back, or uses a mail of its own.

const CHECK = '23514';
const UNIQUE = '23505';
const FORBIDDEN = '42501';
const FINGERPRINT = 'a'.repeat(64);
const AT = Temporal.Instant.from('2026-12-26T00:00:00Z').toString();
const MAIL = 'notifications.cart-reminder-first';

describe.each(TEST_MARKETS)('edited mail texts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let store: NotificationsMailTextStore;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    store = new NotificationsMailTextStore({
      unitOfWork: db.unitOfWork,
      mailTexts: new PrismaMailTextRepository(db.service),
    });
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
    await owner.end();
  });
  beforeEach(() => sql.query('BEGIN'));
  afterEach(() => sql.query('ROLLBACK'));

  const insert = (table: string, row: Readonly<Record<string, unknown>>, as = sql) => {
    const names = Object.keys(row);
    return as.query(
      `INSERT INTO notifications.${table} (${names.join(', ')})
       VALUES (${names.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(row),
    );
  };
  const textRow = (change: Readonly<Record<string, unknown>> = {}) => ({
    market_id: code,
    id: randomUUID(),
    tenant_id: PLATFORM_TENANT_ID,
    mail_id: MAIL,
    state_id: null,
    version: 1,
    published_parts: '{}',
    published_base_fingerprint: FINGERPRINT,
    revision: 1,
    draft_parts: null,
    draft_base_fingerprint: null,
    created_at: AT,
    changed_at: AT,
    changed_by_account_id: randomUUID(),
    ...change,
  });
  const revisionRow = (textId: string, change: Readonly<Record<string, unknown>> = {}) => ({
    market_id: code,
    mail_text_id: textId,
    revision: 1,
    tenant_id: PLATFORM_TENANT_ID,
    action: 'published',
    parts: '{}',
    base_fingerprint: FINGERPRINT,
    change_kind: 'small-fix',
    note: null,
    changed_at: AT,
    changed_by_account_id: randomUUID(),
    ...change,
  });
  /** The SQLSTATE of a refused statement; the transaction goes on. */
  async function refusal(work: () => Promise<unknown>): Promise<string | undefined> {
    await sql.query('SAVEPOINT s');
    try {
      await work();
      return undefined;
    } catch (error) {
      return (error as { code?: string }).code;
    } finally {
      await sql.query('ROLLBACK TO SAVEPOINT s');
    }
  }

  it('reads the published texts of its own Market, and the port sends them', async () => {
    // Committed, because the store reads on a connection of its own.
    await sql.query('ROLLBACK');
    const own = TYPED_MAILS[MAIL];
    const texts: Record<string, string> = {};
    for (const { id, lock, text } of own.parts) if (lock === null) texts[id] = text;
    const parts = { texts: { ...texts, subject: 'Ours' }, removed: [], added: [] };
    const row = textRow({
      published_parts: JSON.stringify(parts),
      published_base_fingerprint: defaultFingerprint(own),
    });
    const draft = textRow({
      mail_id: 'notifications.cart-reminder-second',
      published_parts: null,
      published_base_fingerprint: null,
      revision: 0,
      draft_parts: '{}',
      draft_base_fingerprint: FINGERPRINT,
    });
    // A mail the code does not have is not even loaded.
    const gone = textRow({ mail_id: 'notifications.gone' });
    try {
      await insert('mail_texts', row);
      await insert('mail_texts', draft);
      await insert('mail_texts', gone);
      expect(await store.published(market)).toEqual([
        { mailId: MAIL, stateId: null, text: parts, baseFingerprint: defaultFingerprint(own) },
      ]);
      expect(await store.published(other)).toEqual([]);

      const reader = mailTextsReader(
        store,
        { rememberMs: 0, deadlineMs: 10_000, retryAfterMs: 0 },
        () => 0,
      );
      const edited = await reader.inForce(market);
      expect(edited.of(MAIL, null)?.parts[0]).toMatchObject({ id: 'subject', text: 'Ours' });
      // A draft is never sent.
      expect(edited.of('notifications.cart-reminder-second', null)).toBeNull();
      expect((await reader.inForce(other)).of(MAIL, null)).toBeNull();
      // Inside a unit of work the read is refused, and the mail is the default one.
      const nested = await db.unitOfWork.run(market, async () => ok(await reader.inForce(market)));
      expect(nested.ok && nested.value.of(MAIL, null)).toBeNull();
    } finally {
      await owner.query(`DELETE FROM notifications.mail_texts WHERE id = ANY($1::uuid[])`, [
        [row.id, draft.id, gone.id],
      ]);
      await sql.query('BEGIN');
    }
  });

  it('keeps one row per mail and state, also for a mail without states', async () => {
    await insert('mail_texts', textRow());
    expect(await refusal(() => insert('mail_texts', textRow()))).toBe(UNIQUE);
    expect(await refusal(() => insert('mail_texts', textRow({ state_id: 'late' })))).toBe(
      undefined,
    );
    expect(await refusal(() => insert('mail_texts', textRow({ market_id: other.marketId })))).toBe(
      undefined,
    );
  });

  it.each([
    ['a text without its fingerprint', { published_base_fingerprint: null }],
    ['a fingerprint that is none', { published_base_fingerprint: 'z'.repeat(64) }],
    ['a text that is not an object', { published_parts: '[]' }],
    ['a text above the limit', { published_parts: JSON.stringify({ a: 'x'.repeat(65_536) }) }],
    ['a published text without a revision', { revision: 0 }],
    ['a revision above the version', { revision: 2 }],
    ['a draft without its fingerprint', { draft_parts: '{}' }],
    ['a mail id that is none', { mail_id: 'Not an id' }],
    ['a state id that is none', { state_id: '' }],
    ['a change before the start', { changed_at: '2026-12-25T00:00:00Z' }],
  ])('refuses %s', async (_, change) => {
    expect(await refusal(() => insert('mail_texts', textRow(change)))).toBe(CHECK);
  });

  it('keeps a history that holds what was published, and refuses anything else', async () => {
    const text = textRow();
    await insert('mail_texts', text);
    const refused = async (change: Readonly<Record<string, unknown>>) =>
      refusal(() => insert('mail_text_revisions', revisionRow(text.id, change)));
    expect(await refused({})).toBeUndefined();
    const nothing = { parts: null, base_fingerprint: null };
    expect(await refused({ action: 'reset', ...nothing })).toBeUndefined();
    expect(await refused({ action: 'all-reset', ...nothing })).toBeUndefined();
    expect(await refused({ action: 'reset' })).toBe(CHECK);
    expect(await refused(nothing)).toBe(CHECK);
    expect(await refused({ action: 'edited' })).toBe(CHECK);
    expect(await refused({ change_kind: 'other' })).toBe(CHECK);
    expect(await refused({ note: '' })).toBe(CHECK);
    // A revision belongs to a text of the same Market.
    expect(await refused({ market_id: other.marketId })).toBe('23503');
  });

  it('never changes or deletes a revision, nor the mail a text belongs to', async () => {
    const text = textRow();
    await insert('mail_texts', text);
    await insert('mail_text_revisions', revisionRow(text.id));
    for (const statement of [
      `UPDATE notifications.mail_text_revisions SET note = 'x'`,
      `DELETE FROM notifications.mail_text_revisions`,
      `TRUNCATE notifications.mail_text_revisions`,
      `DELETE FROM notifications.mail_texts`,
      `UPDATE notifications.mail_texts SET mail_id = 'other'`,
    ]) {
      expect(await refusal(() => sql.query(statement))).toBe(FORBIDDEN);
    }
  });

  it('refuses a changed revision for the owner of the tables too', async () => {
    for (const statement of [
      `UPDATE notifications.mail_text_revisions SET note = 'x'`,
      `DELETE FROM notifications.mail_text_revisions`,
      `TRUNCATE notifications.mail_text_revisions`,
    ]) {
      await owner.query('BEGIN');
      const text = textRow();
      await insert('mail_texts', text, owner);
      await insert('mail_text_revisions', revisionRow(text.id), owner);
      await expect(owner.query(statement)).rejects.toMatchObject({ code: '23001' });
      await owner.query('ROLLBACK');
    }
  });
});

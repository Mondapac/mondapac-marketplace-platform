import { randomUUID } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { MailTextRow } from '../../src/modules/notifications/domain/mail-text';
import { PrismaMailTextAdminRepository } from '../../src/modules/notifications/infrastructure/prisma-mail-text-admin.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The editing of the emails' texts on PostgreSQL (email texts plan PR 1.1), in both Market fixtures: every
// write is bound to the version it read, two writers never both win, and the emergency return also takes
// out a text that is being published. Mails of its own, because a history is never deleted.

const AT = Temporal.Instant.from('2026-12-26T00:00:00Z');
const words = (heading: string) => ({
  text: { texts: { heading }, removed: [], added: [] },
  baseFingerprint: 'a'.repeat(64),
});

describe.each(TEST_MARKETS)('editing mail texts in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const by = randomUUID() as Id<'Account'>;
  const write = { at: AT, by };
  let db: Persistence;
  let texts: PrismaMailTextAdminRepository;

  beforeAll(() => {
    db = createPersistence();
    texts = new PrismaMailTextAdminRepository(db.service);
  });
  afterAll(() => db.close());

  /** Work in one committed unit. */
  async function unit<T>(work: () => Promise<T>, where = market): Promise<T> {
    const done = await db.unitOfWork.run<T, never>(where, async () => ok(await work()));
    if (!done.ok) throw new Error('refused');
    return done.value;
  }
  /** Work in a unit that is rolled back. */
  async function trial<T>(work: () => Promise<T>): Promise<T> {
    let value: T | undefined;
    await db.unitOfWork.run(market, async () => {
      value = await work();
      return err({ code: 'rolled-back' as const });
    });
    return value as T;
  }
  async function drafted(stateId: string | null = null): Promise<MailTextRow> {
    const id = randomUUID() as Id<'MailText'>;
    const mailId = `test.mail-${id}`;
    return unit(async () => {
      expect(await texts.create(market, { id, mailId, stateId, draft: words('One') }, write)).toBe(
        true,
      );
      return (await texts.findById(market, id))!;
    });
  }
  const read = (row: MailTextRow) => unit(() => texts.findById(market, row.id));

  it('keeps the first draft of a mail only, also without a state, per Market', async () => {
    const row = await drafted();
    expect(row).toMatchObject({ version: 1, revision: 0, published: null, draft: words('One') });
    const again = { ...row, id: randomUUID() as Id<'MailText'>, draft: words('Two') };
    expect(await unit(() => texts.create(market, again, write))).toBe(false);
    expect(await trial(() => texts.create(market, { ...again, stateId: 'late' }, write))).toBe(
      true,
    );
    expect(await unit(() => texts.find(market, row.mailId, null))).toEqual(row);
    expect(await unit(() => texts.find(market, row.mailId, 'late'))).toBeNull();
    expect(await unit(() => texts.find(other, row.mailId, null), other)).toBeNull();
    expect(await unit(() => texts.findById(other, row.id), other)).toBeNull();
  });

  it('writes only from the version that was read, and one of two writers wins', async () => {
    const row = await drafted();
    expect(await unit(() => texts.setDraft(other, row, null, write), other)).toBe(false);
    const both = await Promise.all([
      unit(() => texts.setDraft(market, row, words('Two'), write)),
      unit(() => texts.setPublished(market, row, words('Three'), false, write)),
    ]);
    expect([...both].sort()).toEqual([false, true]);
    expect((await read(row))!.version).toBe(2);
  });

  it('puts a text in force and out again, with its history', async () => {
    const row = await drafted();
    const add = (
      revision: number,
      action: 'published' | 'reset' | 'all-reset',
      at: Temporal.Instant,
    ) =>
      texts.addRevision(
        market,
        row.id,
        {
          revision,
          action,
          text: action === 'published' ? words('One') : null,
          changeKind: revision === 2 ? 'meaning-changed' : 'small-fix',
          note: null,
        },
        { at, by },
      );
    await unit(async () => {
      expect(await texts.setPublished(market, row, words('One'), true, write)).toBe(true);
      await add(1, 'published', AT);
    });
    const inForce = await read(row);
    expect(inForce).toMatchObject({ version: 2, revision: 1, draft: words('One') });
    expect(inForce!.published).toEqual(words('One'));
    await unit(async () => {
      expect(await texts.setPublished(market, inForce!, null, false, write)).toBe(true);
      await add(2, 'reset', AT.add({ minutes: 1 }));
      await add(3, 'all-reset', AT.add({ minutes: 2 }));
    });
    expect(await read(row)).toMatchObject({ revision: 2, published: null, draft: null });

    const page = { before: 3, limit: 1 };
    const [reset] = await unit(() => texts.revisions(market, row.id, page));
    expect(reset).toMatchObject({ revision: 2, action: 'reset', text: null, changedBy: by });
    expect(await unit(() => texts.revision(market, row.id, 1))).toMatchObject({
      text: words('One'),
    });
    expect(await unit(() => texts.revision(other, row.id, 1), other)).toBeNull();
    const base = words('One').baseFingerprint;
    const changedUpTo = (revision: number, from = market, own = base) =>
      unit(() => texts.lastMeaningChange(from, row.id, revision, own), from);
    expect(await changedUpTo(1, market, '0123456789ff')).toBe(1);
    expect([await changedUpTo(3), await changedUpTo(1), await changedUpTo(3, other)]).toEqual([
      2, 0, 0,
    ]);
    // Counted for the hourly limit: the admin's own, after the time, never the emergency return.
    const since = (from: Temporal.Instant, account = by) =>
      unit(async () => (await texts.publishedSince(market, account, from, 10)).map(String));
    expect(await since(AT.subtract({ hours: 1 }))).toEqual([
      AT.add({ minutes: 1 }).toString(),
      AT.toString(),
    ]);
    expect(await since(AT)).toEqual([AT.add({ minutes: 1 }).toString()]);
    expect(await since(AT.subtract({ hours: 1 }), randomUUID() as Id<'Account'>)).toEqual([]);
  });

  it('takes every text of the Market out of force, and leaves the drafts', async () => {
    const [first, second, untouched] = [await drafted(), await drafted('late'), await drafted()];
    const emptied = await trial(async () => {
      for (const row of [first, second]) {
        await texts.setPublished(market, row, words('In force'), true, write);
      }
      const gone = await texts.emptyPublished(market, write);
      expect(await texts.findById(market, first.id)).toMatchObject({
        version: 3,
        revision: 2,
        published: null,
        draft: words('One'),
      });
      expect((await texts.all(market)).every(({ published }) => published === null)).toBe(true);
      return gone.map(({ id }) => id);
    });
    expect(emptied).toEqual(expect.arrayContaining([first.id, second.id]));
    expect(emptied).not.toContain(untouched.id);
  });

  it.each([
    ['a text in force', 1],
    ['the first text of a mail', 0],
  ])('waits for a publish of %s under way and takes it out too', async (_, before) => {
    const row = await drafted();
    if (before === 1) {
      await unit(() => texts.setPublished(market, row, words('One'), true, write));
    }
    const version = row.version + before;
    let commit!: () => void;
    let locked!: () => void;
    const held = new Promise<void>((resolve) => (commit = resolve));
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const publishing = unit(async () => {
      await texts.setPublished(market, { ...row, version }, words('Two'), true, write);
      locked();
      await held;
    });
    await isLocked;
    const returning = trial(async () => {
      const gone = await texts.emptyPublished(market, write);
      return gone.find(({ id }) => id === row.id);
    });
    setTimeout(commit, 200);
    await publishing;
    expect(await returning).toMatchObject({
      version: version + 2,
      revision: before + 2,
    });
    // The unit of the return was rolled back; leave nothing in force for the other suites.
    await unit(() =>
      texts.setPublished(market, { ...row, version: version + 1 }, null, false, write),
    );
  });
});

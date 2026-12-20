import { err, ok, Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  changeHistoryBody,
  changeHistoryInputOf,
  changedFields,
  changeValueOf,
  sideChanges,
  ChangeTrail,
  conflictDetails,
  lastChangedBody,
  type ChangeScope,
} from './change-trail';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../test/support/change-trail-fakes';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';

// The platform "last changed" and history machinery (every settings page of every module uses it).
// Two Markets: the audit rows and the names of one never show in the other.

const START = Temporal.Instant.from('2026-10-15T10:00:00Z');
const MARKETS = ['AU', 'ZZ'] as const;
const SCOPE: ChangeScope = { actions: ['x.settings.changed'], targetId: null };
const unitOfWork: UnitOfWork = {
  run: (_market, work) => work(),
  runOnce: () => {
    throw new Error('unused');
  },
};

const contextOf = (code: string, accountId: string) =>
  testCallContext(
    testMarketContext(code, 'default'),
    testAuthenticatedActor(testMarketContext(code, 'default'), {
      population: 'admin',
      accountId: accountId as never,
      sessionId: '0199aaaa-0000-7000-8000-0000000000ff' as never,
      sellerId: null,
    }),
  );

const ADMIN = '0199aaaa-0000-7000-8000-000000000001';

describe('changedFields', () => {
  it('names the keys that differ, sorted, without version, and never a value', () => {
    expect(changedFields({ a: 1, b: 2, version: 1 }, { a: 1, b: 3, c: [1], version: 2 })).toEqual([
      'b',
      'c',
    ]);
  });

  it('treats a missing side as empty and skips ignored keys and non-field names', () => {
    expect(changedFields(null, { reason: 'x', proof: 'y', 'bad key': 1 }, ['proof'])).toEqual([
      'reason',
    ]);
  });
});

describe('change values', () => {
  it('shows plain values, short lists and empties, and nothing else', () => {
    expect(changeValueOf(3)).toBe(3);
    expect(changeValueOf(true)).toBe(true);
    expect(changeValueOf('on')).toBe('on');
    expect(changeValueOf(undefined)).toBeNull();
    expect(changeValueOf(['a', 1])).toEqual(['a', 1]);
    expect(changeValueOf({ a: 1 })).toBeUndefined();
    expect(changeValueOf([{ a: 1 }])).toBeUndefined();
    expect(changeValueOf('x'.repeat(301))).toBeUndefined();
    expect(changeValueOf(Array.from({ length: 51 }, () => 'a'))).toBeUndefined();
    expect(changeValueOf(Number.NaN)).toBeUndefined();
  });

  it('gives the before and after of the named fields whose values can be shown', () => {
    expect(
      sideChanges(
        { percent: 20, show: false, address: { line: 'x' } },
        { percent: 30, show: true, address: { line: 'y' }, extra: 1 },
        ['percent', 'show', 'address', 'missing'],
      ),
    ).toEqual([
      { field: 'percent', before: 20, after: 30 },
      { field: 'show', before: false, after: true },
    ]);
    expect(sideChanges(null, { reason: 'x' }, ['reason'])).toEqual([
      { field: 'reason', before: null, after: 'x' },
    ]);
  });
});

describe('request helpers', () => {
  it('turns a digits-only limit into a number and passes anything else on to be refused', () => {
    expect(changeHistoryInputOf({ limit: '5', after: 'abc' })).toEqual({ limit: 5, after: 'abc' });
    expect(changeHistoryInputOf({}).limit).toBeUndefined();
    expect(changeHistoryInputOf({ limit: '5x' }).limit).toBe('invalid');
    expect(changeHistoryInputOf({ limit: ['5'] }).limit).toBe('invalid');
  });

  it('adds details only to a refusal that carries the winning save', () => {
    expect(conflictDetails({ code: 'conflict.stale' })).toBeUndefined();
    expect(conflictDetails({ code: 'conflict.stale', lastChanged: null })).toEqual({
      lastChanged: null,
    });
    expect(
      conflictDetails({
        lastChanged: { at: START, byDisplayName: 'Sara K.', byKind: 'member' },
      }),
    ).toEqual({
      lastChanged: { at: '2026-10-15T10:00:00Z', byDisplayName: 'Sara K.', byKind: 'member' },
    });
    expect(lastChangedBody(null)).toBeNull();
  });
});

describe.each(MARKETS)('ChangeTrail in %s', (code) => {
  function setUp() {
    const clock = new FixedClock(START);
    const audit = new InMemoryAuditTrail(clock);
    const actors = new FakeChangeActors();
    const trail = changeTrailOf(unitOfWork, audit, actors);
    const context = contextOf(code, ADMIN);
    const save = async (after: Record<string, unknown>, before: Record<string, unknown> = {}) => {
      await audit.record(context, {
        action: 'x.settings.changed',
        targetType: 'x.settings',
        targetId: 'page',
        before,
        after,
      });
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
    };
    return { clock, audit, actors, trail, context, save };
  }

  it('answers null for a page never changed', async () => {
    const t = setUp();
    expect(await t.trail.lastChanged(t.context, SCOPE)).toBeNull();
  });

  it('names the newest change by display name, never the account id', async () => {
    const t = setUp();
    t.actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
    await t.save({ reason: 'a' });
    await t.save({ reason: 'b' }, { reason: 'a' });

    const last = await t.trail.lastChanged(t.context, SCOPE);

    expect(last).toEqual({
      at: START.add({ minutes: 1 }),
      byDisplayName: 'Sara K.',
      byKind: 'member',
    });
    expect(JSON.stringify(last)).not.toContain(ADMIN);
  });

  it('says platform with no name for Mondapac staff and member with no name for an unnamed account', async () => {
    const t = setUp();
    await t.save({ reason: 'a' });
    t.actors.labels.set(ADMIN, { kind: 'platform', displayName: null });
    expect(await t.trail.lastChanged(t.context, SCOPE)).toMatchObject({
      byDisplayName: null,
      byKind: 'platform',
    });
    t.actors.labels.clear();
    expect(await t.trail.lastChanged(t.context, SCOPE)).toMatchObject({
      byDisplayName: null,
      byKind: 'member',
    });
  });

  it('still opens the page when identity cannot answer: last changed is null, not an error', async () => {
    const t = setUp();
    await t.save({ reason: 'a' });
    t.actors.failure = new Error('identity down');
    expect(await t.trail.lastChanged(t.context, SCOPE)).toBeNull();
  });

  it('adds the winning save to a conflict and leaves other results alone', async () => {
    const t = setUp();
    t.actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
    await t.save({ reason: 'a' });

    const named = await t.trail.namingTheWinner(t.context, SCOPE, err({ code: 'conflict.stale' }), [
      'conflict.stale',
    ]);
    const other = await t.trail.namingTheWinner(t.context, SCOPE, err({ code: 'other' }), [
      'conflict.stale',
    ]);
    const fine = await t.trail.namingTheWinner(t.context, SCOPE, ok(1), ['conflict.stale']);

    expect(named).toEqual({
      ok: false,
      error: {
        code: 'conflict.stale',
        lastChanged: { at: START, byDisplayName: 'Sara K.', byKind: 'member' },
      },
    });
    expect(other).toEqual({ ok: false, error: { code: 'other' } });
    expect(fine).toEqual({ ok: true, value: 1 });
  });

  it('pages the history newest first with changed field names only', async () => {
    const t = setUp();
    t.actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
    await t.save({ reason: 'secret-1', status: 'on' });
    await t.save({ reason: 'secret-2', status: 'on' }, { reason: 'secret-1', status: 'on' });
    await t.save({ reason: 'secret-2', status: 'off' }, { reason: 'secret-2', status: 'on' });

    const first = await t.trail.history(t.context, SCOPE, { limit: 2 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.items.map((i) => i.fields)).toEqual([['status'], ['reason']]);
    expect(first.value.next).not.toBeNull();

    const second = await t.trail.history(t.context, SCOPE, {
      limit: 2,
      after: first.value.next,
    });
    expect(second.ok && second.value.items).toHaveLength(1);
    expect(second.ok && second.value.next).toBeNull();
    expect(JSON.stringify([first, second])).not.toContain('secret');
    expect(JSON.stringify([first, second])).not.toContain(ADMIN);
  });

  it('gives no values on a scope that does not opt in, and the sides on one that does', async () => {
    const t = setUp();
    await t.save(
      { percent: 30, show: true, proof: 'p-2' },
      { percent: 20, show: true, proof: 'p-1' },
    );

    const names = await t.trail.history(t.context, { ...SCOPE, ignoreKeys: ['proof'] }, {});
    expect(names.ok && names.value.items[0]).not.toHaveProperty('changes');
    expect(names.ok && changeHistoryBody(names.value).items[0]).not.toHaveProperty('changes');

    const values = await t.trail.history(
      t.context,
      { ...SCOPE, ignoreKeys: ['proof'], values: { sides: ['percent', 'show'] } },
      {},
    );
    expect(values.ok && values.value.items[0]?.changes).toEqual([
      { field: 'percent', before: 20, after: 30 },
    ]);
    expect(values.ok && changeHistoryBody(values.value).items[0]?.changes).toEqual([
      { field: 'percent', before: 20, after: 30 },
    ]);
    expect(JSON.stringify(values)).not.toContain('p-2');
  });

  it('shows only the side keys on the allow-list, never a key added to a side later', async () => {
    const t = setUp();
    await t.save({ percent: 30, note: 'new secret' }, { percent: 20, note: 'old secret' });
    const result = await t.trail.history(
      t.context,
      { ...SCOPE, values: { sides: ['percent'] } },
      {},
    );
    expect(result.ok && result.value.items[0]?.fields).toEqual(['note', 'percent']);
    expect(result.ok && result.value.items[0]?.changes).toEqual([
      { field: 'percent', before: 20, after: 30 },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it("words the values with the scope's own function, dropping a bad name or a value that is not plain", async () => {
    const t = setUp();
    await t.save({ score: 9 }, { score: 7 });
    const result = await t.trail.history(
      t.context,
      {
        ...SCOPE,
        fixedFields: { 'x.settings.changed': ['reliability'] },
        values: () => [
          { field: 'reliability', before: 7, after: 9 },
          { field: 'bad key', before: 1, after: 2 },
          { field: 'shape', before: { a: 1 } as never, after: 2 },
        ],
      },
      {},
    );
    expect(result.ok && result.value.items[0]?.changes).toEqual([
      { field: 'reliability', before: 7, after: 9 },
    ]);
  });

  it.each([
    [{ limit: 0 }, 'limit'],
    [{ limit: 51 }, 'limit'],
    [{ limit: 'invalid' as never }, 'limit'],
    [{ after: 'not-an-id' }, 'after'],
    [{ after: '0199aaaa-0000-7000-8000-0000000000ee' }, 'after'],
  ])('refuses %j as validation.failed on %s', async (input, path) => {
    const t = setUp();
    await t.save({ reason: 'a' });
    const result = await t.trail.history(t.context, SCOPE, input);
    expect(result).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: expect.any(String) as string }] },
    });
  });

  it('does not show the rows of the other Market', async () => {
    const t = setUp();
    await t.save({ reason: 'a' });
    const other = MARKETS.find((m) => m !== code)!;
    const there = await t.trail.history(contextOf(other, ADMIN), SCOPE, {});
    expect(there.ok && there.value.items).toEqual([]);
  });

  it('is a ChangeTrail', () => {
    expect(setUp().trail).toBeInstanceOf(ChangeTrail);
  });
});

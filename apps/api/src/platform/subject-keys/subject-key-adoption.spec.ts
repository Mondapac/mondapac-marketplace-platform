import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { marketOf } from '../../../test/db/persistence-support';
import { TEST_MARKETS } from '../../../test/support/test-config';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { KeyBinding, KeyWrapper, WrappedKey } from './key-wrapper';
import { LOCAL_WRAPPING_KEY_ID, LocalKeyWrapper } from './local-key-wrapper';
import { ADOPTION_MAX_KEYS, SubjectKeyAdoption } from './subject-key-adoption';
import { SubjectKeyIntegrityError } from './subject-key-service';
import type { StoredSubjectKey, SubjectKeyRewrapStore } from './subject-key-store';

const NOW = Temporal.Instant.from('2026-12-31T04:00:00Z');
const SERVER = 'arn:aws:kms:ap-southeast-2:111122223333:key/server';
const idOf = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id;

/** A server key that keeps what it wrapped, bound to its row as KMS binds it. */
class ServerWrapper implements KeyWrapper {
  readonly wrapped = new Map<string, { binding: string; key: Buffer }>();
  spoil = false;
  wrap(binding: KeyBinding, dataKey: Uint8Array): Promise<WrappedKey> {
    const wrappedKey = `kms1.${this.wrapped.size}`;
    const key = Buffer.from(dataKey);
    if (this.spoil) key[0]! ^= 1;
    this.wrapped.set(wrappedKey, { binding: JSON.stringify(binding), key });
    return Promise.resolve({ wrappedKey, wrappingKeyId: SERVER });
  }
  unwrap(binding: KeyBinding, wrapped: WrappedKey): Promise<Uint8Array> {
    const entry = this.wrapped.get(wrapped.wrappedKey);
    return entry?.binding === JSON.stringify(binding)
      ? Promise.resolve(Buffer.from(entry.key))
      : Promise.reject(new SubjectKeyIntegrityError('unwrap'));
  }
}

class MemoryStore implements SubjectKeyRewrapStore {
  rows: StoredSubjectKey[] = [];
  at: Temporal.Instant | null = null;
  live(_market: MarketContext, limit: number) {
    return Promise.resolve(this.rows.filter((row) => row.destroyedAt === null).slice(0, limit));
  }
  rewrap(
    _market: MarketContext,
    from: StoredSubjectKey,
    to: { wrappedKey: string; wrappingKeyId: string },
    at: Temporal.Instant,
  ) {
    const index = this.rows.findIndex(
      (row) => row.subjectId === from.subjectId && row.wrappedKey === from.wrappedKey,
    );
    if (index === -1) return Promise.resolve(false);
    this.rows[index] = { ...this.rows[index]!, ...to };
    this.at = at;
    return Promise.resolve(true);
  }
}

describe.each(TEST_MARKETS)('taking a prepared database over, in market %s', (code) => {
  const market = marketOf(code);
  const local = new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true });
  let store: MemoryStore;
  let server: ServerWrapper;
  const dataKey = (n: number) => Buffer.alloc(32, n);

  const add = async (n: number, change: Partial<StoredSubjectKey> = {}) => {
    const binding = { marketId: market.marketId, subjectId: idOf(n), keyVersion: 1 };
    store.rows.push({
      subjectId: idOf(n),
      keyVersion: 1,
      ...(await local.wrap(binding, dataKey(n))),
      destroyedAt: null,
      ...change,
    });
  };

  /** A unit that puts the rows back when its work answers err, as a transaction does. */
  const unitOfWork = {
    run: async (_market: MarketContext, work: () => Promise<{ ok: boolean }>) => {
      const before = [...store.rows];
      const result = await work();
      if (!result.ok) store.rows = before;
      return result;
    },
  } as unknown as UnitOfWork;
  const adoption = (serverKeyId: string | null = SERVER) =>
    new SubjectKeyAdoption(store, server, unitOfWork, new FixedClock(NOW), serverKeyId);

  beforeEach(() => {
    store = new MemoryStore();
    server = new ServerWrapper();
  });

  it('wraps every live key again and keeps the data key', async () => {
    await add(1);
    await add(2);
    await add(3, { wrappedKey: null, destroyedAt: NOW });

    expect(await adoption().execute(market)).toEqual(ok({ adopted: 2, already: 0 }));
    for (const n of [1, 2]) {
      const row = store.rows.find((each) => each.subjectId === idOf(n))!;
      const binding = { marketId: market.marketId, subjectId: idOf(n), keyVersion: 1 };
      expect(row.wrappingKeyId).toBe(SERVER);
      expect(
        await server.unwrap(binding, {
          wrappedKey: row.wrappedKey!,
          wrappingKeyId: row.wrappingKeyId,
        }),
      ).toEqual(dataKey(n));
    }
    expect(store.at).toEqual(NOW);
    expect(store.rows[2]!.wrappedKey).toBeNull();
    expect(await adoption().execute(market)).toEqual(ok({ adopted: 0, already: 2 }));
  });

  it('refuses without a server key, and changes nothing', async () => {
    await add(1);
    expect(await adoption(null).execute(market)).toMatchObject({
      error: 'subject-keys.server-key-required',
    });
    expect(store.rows[0]!.wrappingKeyId).toBe(LOCAL_WRAPPING_KEY_ID);
  });

  it("refuses a database with a key of another server's, and one in real use", async () => {
    await add(1);
    await add(2, { wrappedKey: 'kms1.x', wrappingKeyId: `${SERVER}-other` });
    expect(await adoption().execute(market)).toMatchObject({
      error: 'subject-keys.wrapped-by-another-key',
    });
    expect(store.rows[0]!.wrappingKeyId).toBe(LOCAL_WRAPPING_KEY_ID);
    // Also when no local row is left to compare with: it is the configured key that counts.
    store.rows.shift();
    expect(await adoption().execute(market)).toMatchObject({
      error: 'subject-keys.wrapped-by-another-key',
    });

    await add(1);
    store.rows = Array.from({ length: ADOPTION_MAX_KEYS + 1 }, () => store.rows[0]!);
    expect(await adoption().execute(market)).toMatchObject({ error: 'subject-keys.too-many' });
  });

  it('refuses a database the server was used with before the takeover', async () => {
    await add(1);
    await add(2, { wrappedKey: 'kms1.x', wrappingKeyId: SERVER });
    expect(await adoption().execute(market)).toMatchObject({
      error: 'subject-keys.already-in-use',
    });
    expect(store.rows[0]!.wrappingKeyId).toBe(LOCAL_WRAPPING_KEY_ID);
  });

  it('writes no row when one of them cannot be opened, or opens to another key', async () => {
    await add(1);
    await add(2, { keyVersion: 2 });
    await expect(adoption().execute(market)).rejects.toBeInstanceOf(SubjectKeyIntegrityError);

    store.rows.pop();
    server.spoil = true;
    await expect(adoption().execute(market)).rejects.toThrow('opens to another key');
    expect(store.rows[0]!.wrappingKeyId).toBe(LOCAL_WRAPPING_KEY_ID);
  });

  it('writes no row when one changed meanwhile', async () => {
    await add(1);
    await add(2);
    const rewrap = store.rewrap.bind(store);
    store.rewrap = (...input) =>
      input[1].subjectId === idOf(2) ? Promise.resolve(false) : rewrap(...input);
    expect(await adoption().execute(market)).toMatchObject({
      error: 'subject-keys.changed-meanwhile',
    });
    expect(store.rows.map((row) => row.wrappingKeyId)).toEqual([
      LOCAL_WRAPPING_KEY_ID,
      LOCAL_WRAPPING_KEY_ID,
    ]);
  });
});

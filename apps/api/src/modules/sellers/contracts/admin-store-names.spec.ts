import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { readAdminStoreNames } from './admin-store-names';
import type { SellersFacade } from './sellers.facade';

// `readAdminStoreNames` (BUG-043 follow-up) on both Market fixtures: an admin gets the names of
// `adminSellerNames` (the file's name of a seller not approved yet); an admin without the key, a
// seller and the system actor get the public names of `sellerSummaries` only; calls of at most 100
// ids; any other refusal is `unavailable`.

const sellerId = (n: number): Id<'Seller'> => {
  const parsed = parseId<'Seller'>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const accountId = (n: number): Id<'Account'> =>
  `01990000-0000-7000-9000-${n.toString(16).padStart(12, '0')}` as Id<'Account'>;
const sessionId = (n: number): Id<'Session'> =>
  `01990000-0000-7000-a000-${n.toString(16).padStart(12, '0')}` as Id<'Session'>;

describe.each(['AU', 'ZZ'])('readAdminStoreNames in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: accountId(1),
      sessionId: sessionId(1),
      sellerId: null,
    }),
  );
  const seller: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: accountId(2),
      sessionId: sessionId(2),
      sellerId: sellerId(1),
    }),
  );
  const system: CallContext = testCallContext(market, 'system');

  let adminCalls: number[];
  let summaryCalls: number[];
  let adminAnswer: 'ok' | 'access.denied' | 'sellers.unavailable';
  let summariesFail: boolean;
  const facade: Pick<SellersFacade, 'adminSellerNames' | 'sellerSummaries'> = {
    adminSellerNames: (_context, ids) => {
      adminCalls.push(ids.length);
      if (adminAnswer !== 'ok') return Promise.resolve(err({ code: adminAnswer }) as never);
      return Promise.resolve(
        ok(ids.map((id) => ({ sellerId: id, storeName: `File ${id.slice(-3)}`, approved: false }))),
      );
    },
    sellerSummaries: (_context, ids) => {
      summaryCalls.push(ids.length);
      if (summariesFail) return Promise.resolve(err({ code: 'sellers.unavailable' }));
      return Promise.resolve(
        ok(ids.map((id) => ({ sellerId: id, exists: true, storeName: null }))),
      );
    },
  };

  beforeEach(() => {
    adminCalls = [];
    summaryCalls = [];
    adminAnswer = 'ok';
    summariesFail = false;
  });

  it("gives an admin the file's store name, in calls of at most 100 distinct ids", async () => {
    const ids = Array.from({ length: 250 }, (_, n) => sellerId(n + 1));
    const answer = await readAdminStoreNames(facade, admin, [...ids, sellerId(1)]);
    expect(adminCalls).toEqual([100, 100, 50]);
    expect(summaryCalls).toEqual([]);
    expect(answer !== 'unavailable' && answer.size).toBe(250);
    expect(answer !== 'unavailable' && answer.get(sellerId(250))).toBe('File 0fa');
  });

  it('falls back to the public names for an admin without the key, asking once', async () => {
    adminAnswer = 'access.denied';
    const ids = Array.from({ length: 150 }, (_, n) => sellerId(n + 1));
    const answer = await readAdminStoreNames(facade, admin, ids);
    expect(adminCalls).toEqual([100]);
    expect(summaryCalls).toEqual([100, 50]);
    expect(answer !== 'unavailable' && answer.get(sellerId(1))).toBeNull();
  });

  it('answers unavailable for an admin when sellers cannot be read', async () => {
    adminAnswer = 'sellers.unavailable';
    expect(await readAdminStoreNames(facade, admin, [sellerId(1)])).toBe('unavailable');
    expect(summaryCalls).toEqual([]);
  });

  it.each([
    ['a seller', () => seller],
    ['the system actor', () => system],
  ])('never asks adminSellerNames for %s', async (_name, contextOf) => {
    const answer = await readAdminStoreNames(facade, contextOf(), [sellerId(1)]);
    expect(adminCalls).toEqual([]);
    expect(summaryCalls).toEqual([1]);
    expect(answer).toEqual(new Map([[sellerId(1), null]]));
    summariesFail = true;
    expect(await readAdminStoreNames(facade, contextOf(), [sellerId(1)])).toBe('unavailable');
  });

  it('asks nobody for no ids', async () => {
    expect(await readAdminStoreNames(facade, admin, [])).toEqual(new Map());
    expect(adminCalls).toEqual([]);
    expect(summaryCalls).toEqual([]);
  });
});

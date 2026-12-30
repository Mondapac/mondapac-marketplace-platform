import { Temporal } from '@mondapac/shared-kernel';
import { SIGNED_LEDGER_AMOUNT } from '../../../platform/persistence/named-statements';
import { BLOCKED_REASONS } from './held-money';
import { isCredit, LEDGER_KINDS } from './ledger';
import {
  neededBefore,
  NOTHING_OWED,
  owedToSellers,
  signedBalance,
  totalOwed,
  type SellerBooks,
} from './owed-to-sellers';

// Accounting PR 2.1: the parts of the money owed to sellers. The database side has its own spec
// (test/db/commission-payouts-owed-to-sellers.db-spec.ts).

const NOW = Temporal.Instant.from('2026-11-10T00:00:00Z');
const seller = (over: Partial<SellerBooks> = {}): SellerBooks => ({
  blockReason: null,
  nextSlotAt: NOW,
  sellerHeld: false,
  heldOrders: 0n,
  dueNow: 0n,
  dueBySlot: 0n,
  later: 0n,
  balance: 0n,
  underpaid: 0n,
  underpaidHeld: 0n,
  liveNetted: 0n,
  givenBack: 0n,
  unsent: 0n,
  toSend: 0n,
  ...over,
});
const money = { heldOrders: 1n, dueNow: 100n, dueBySlot: 40n, later: 1000n, unsent: 7n };

describe('the money owed to sellers', () => {
  it('is nothing without sellers', () => {
    expect(owedToSellers([])).toEqual(NOTHING_OWED);
    expect(totalOwed(NOTHING_OWED)).toBe(0n);
  });

  it('takes what a seller owes from the money that goes out first', () => {
    const parts = (balance: bigint, over: Partial<SellerBooks> = {}) => {
      const { ready, waiting, held, blocked, sellersOwe } = owedToSellers([
        seller({ ...money, balance, ...over }),
      ]);
      return [ready, waiting, held, blocked, sellersOwe];
    };
    expect(parts(0n)).toEqual([140n, 1000n, 1n, 0n, 0n]);
    expect(parts(30n)).toEqual([110n, 1000n, 1n, 0n, 0n]);
    expect(parts(150n)).toEqual([0n, 990n, 1n, 0n, 0n]);
    // A held order stays at its full worth, as on the Held money page.
    expect(parts(1200n)).toEqual([0n, 0n, 1n, 0n, 60n]);
    expect(parts(150n, { liveNetted: 40n })).toEqual([30n, 1000n, 1n, 0n, 0n]);
    const blocked = { blockReason: 'zone-missing' };
    expect(parts(30n, blocked)).toEqual([0n, 1040n, 1n, 70n, 0n]);
    expect(parts(150n, blocked)).toEqual([0n, 990n, 1n, 0n, 0n]);
    expect(parts(30n, { sellerHeld: true, ...blocked })).toEqual([0n, 0n, 1111n, 0n, 0n]);
  });

  it('never takes one seller’s debt off another’s money', () => {
    const owed = owedToSellers([seller({ dueNow: 100n }), seller({ balance: 60n })]);
    expect(owed).toMatchObject({ ready: 100n, sellersOwe: 60n });
    expect(totalOwed(owed)).toBe(100n);
  });

  it('adds what the platform owes beside the orders to the next payout', () => {
    const back = { balance: -5n, underpaid: 3n, dueNow: 1n, unsent: 10n };
    const parts = (over: Partial<SellerBooks> = {}) =>
      owedToSellers([seller({ ...back, ...over })]);
    expect(parts()).toEqual({ ...NOTHING_OWED, ready: 9n, inPayouts: 10n });
    expect(parts({ sellerHeld: true })).toMatchObject({ ready: 0n, held: 9n });
    expect(parts({ blockReason: 'zone-missing' })).toMatchObject({ ready: 0n, blocked: 9n });
    // A payout that waits gives 6 of it back already.
    expect(parts({ liveNetted: -6n })).toMatchObject({ ready: 3n, inPayouts: 10n });
    // Set off against a debt first.
    expect(parts({ balance: 4n })).toMatchObject({ ready: 0n, sellersOwe: 0n });
    expect(neededBefore([seller(back)], NOW.add({ hours: 1 }))).toBe(9n);
  });

  it('tells apart, outside the total, what waits for a hold on a paid order', () => {
    const owed = owedToSellers([seller({ balance: -5n, underpaid: 3n, underpaidHeld: 2n })]);
    expect(owed).toEqual({ ...NOTHING_OWED, ready: 6n, notScheduled: 2n });
    expect(totalOwed(owed)).toBe(6n);
    // What waits for a hold pays no debt meanwhile: the seller still owes 60 of other orders.
    const both = seller({ balance: 60n, underpaid: 100n, underpaidHeld: 100n, dueNow: 500n });
    expect(owedToSellers([both])).toEqual({ ...NOTHING_OWED, ready: 440n, notScheduled: 100n });
  });

  it('takes nothing back that was given before the hold came, but still what is owed', () => {
    const balance = (owes: bigint, gains: bigint, heldGains: bigint, givenBack: bigint) =>
      signedBalance({ owes, gains, heldGains, givenBack });
    // 20 were given back for an order that is held now: settled, not a debt of 20.
    expect(balance(20n, 20n, 20n, 20n)).toBe(0n);
    // The same with 15 owed for another order; and with a new gain of 5 under the same hold.
    expect(balance(35n, 20n, 20n, 20n)).toBe(15n);
    expect(balance(20n, 25n, 25n, 20n)).toBe(0n);
    // An order without a hold that lost what was given back for it is a debt.
    expect(balance(20n, 0n, 0n, 20n)).toBe(20n);
    // What is free of the hold goes out; what is held never does.
    expect(balance(0n, 30n, 20n, 0n)).toBe(-10n);
    expect(balance(40n, 60n, 60n, 0n)).toBe(40n);
  });

  it('needs for a run what its sellers are due and the payouts that wait for no approval', () => {
    const before = NOW.add({ hours: 24 });
    const needed = (over: Partial<SellerBooks>) =>
      neededBefore([seller({ dueNow: 100n, dueBySlot: 20n, later: 9n, ...over })], before);
    expect(needed({})).toBe(120n);
    expect(needed({ balance: 50n, liveNetted: 10n })).toBe(80n);
    expect(needed({ balance: 500n, toSend: 7n })).toBe(7n);
    expect(needed({ nextSlotAt: before, toSend: 7n })).toBe(7n);
    expect(needed({ sellerHeld: true })).toBe(0n);
    for (const blockReason of BLOCKED_REASONS) {
      expect(needed({ blockReason })).toBe(blockReason === 'below-minimum' ? 120n : 0n);
    }
    expect(needed({ blockReason: 'awaiting-approval' })).toBe(120n);
  });

  it('adds the ledger up in the database with the debits of the domain', () => {
    const debits = [...SIGNED_LEDGER_AMOUNT.sql.matchAll(/'([a-z-]+)'/gu)].map((match) => match[1]);
    expect(debits.sort()).toEqual(LEDGER_KINDS.filter((kind) => !isCredit(kind)).sort());
  });
});

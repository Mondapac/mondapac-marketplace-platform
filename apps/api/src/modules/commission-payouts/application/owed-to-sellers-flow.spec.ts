import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import {
  AHEAD_NOW,
  aheadContext,
  aheadGate,
  aheadMarkets,
} from '../../../../test/support/admin-ahead-read';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import type { UnitOfWorkOptions } from '../../../platform/unit-of-work/unit-of-work';
import type { SellerBooks } from '../domain/owed-to-sellers';
import {
  OWED_SLOW_MS,
  OWED_TIMEOUT_MS,
  type OwedToSellersDependencies,
} from './owed-to-sellers-flow';
import type { SellerLooks } from './ports/money-to-sellers.reader';
import { ViewOwedToSellers } from './use-cases/view-owed-to-sellers.use-case';

// The money owed to sellers (accounting PR 2.1), on both Market fixtures.

describe.each(TEST_MARKETS)('the money owed to sellers in market %s', (code) => {
  const context = aheadContext(code);
  const { defaultCurrency: currency, timezone: timeZone } = aheadMarkets.get(
    context.market.marketId,
  );
  const books: SellerBooks = {
    blockReason: null,
    nextSlotAt: AHEAD_NOW,
    sellerHeld: false,
    heldOrders: 1n,
    dueNow: 100n,
    dueBySlot: 20n,
    later: 9n,
    balance: 0n,
    underpaid: 0n,
    underpaidHeld: 0n,
    liveNetted: 0n,
    givenBack: 0n,
    unsent: 7n,
    toSend: 5n,
  };

  function setUp(over: Partial<OwedToSellersDependencies> = {}) {
    const units: (UnitOfWorkOptions | undefined)[] = [];
    const asked: string[] = [];
    const time = { now: AHEAD_NOW };
    const looks: SellerLooks[] = [
      { at: AHEAD_NOW.add({ minutes: 30 }), evaluatedAt: null, sellers: 1 },
    ];
    const deps = {
      unitOfWork: {
        run: (
          _market: MarketContext,
          work: () => Promise<unknown>,
          options?: UnitOfWorkOptions,
        ) => {
          units.push(options);
          return work();
        },
      },
      reader: {
        books: (_market: MarketContext, money: string, now: Temporal.Instant) => {
          asked.push(`${money} ${now.toString()}`);
          return Promise.resolve([books]);
        },
      },
      looks: {
        looksBetween: () => Promise.resolve(looks),
        firstLookAfter: () => Promise.resolve(null),
        sellersLookedAt: () => Promise.resolve(0),
      },
      policy: { settings: () => ({ currency, timeZone, provisionalTaxRateBps: 0 }) },
      clock: { now: () => time.now },
      ...over,
    } as unknown as OwedToSellersDependencies;
    const declarations: AccessDeclaration[] = [];
    return {
      deps,
      units,
      asked,
      time,
      looks,
      declarations,
      useCase: new ViewOwedToSellers(aheadGate(declarations), deps),
    };
  }

  it('is for a platform admin with settlement.view, acting as themselves', async () => {
    const { useCase, declarations, asked } = setUp();
    expect(await useCase.execute(aheadContext(code, 'seller'))).toMatchObject({ ok: false });
    expect(asked).toEqual([]);
    await useCase.execute(context);
    expect(declarations.at(-1)?.rule).toEqual({
      kind: 'permissions',
      allOf: ['commission-payouts.settlement.view'],
    });
  });

  it('adds up the parts and what the run of the next payout day needs', async () => {
    const { useCase, units, asked } = setUp();
    const at = AHEAD_NOW.add({ minutes: 30 });
    expect(await useCase.execute(context)).toEqual(
      ok({
        countedAt: AHEAD_NOW,
        currency,
        total: 137n,
        ready: 120n,
        waiting: 9n,
        inPayouts: 7n,
        held: 1n,
        blocked: 0n,
        sellersOwe: 0n,
        notScheduled: 0n,
        nextRun: { at, day: at.toZonedDateTimeISO(timeZone).toPlainDate(), needed: 125n },
      }),
    );
    expect(asked).toEqual([`${currency} ${AHEAD_NOW.toString()}`]);
    expect(units).toEqual([{ readOnly: true }, { timeoutMs: OWED_TIMEOUT_MS }]);
  });

  it('has no next run while no seller has a slot ahead', async () => {
    const { useCase, looks } = setUp();
    looks.length = 0;
    expect(await useCase.execute(context)).toMatchObject({ value: { nextRun: null } });
  });

  it('shares one count for a minute, also between two who ask at once', async () => {
    const { useCase, asked, time } = setUp();
    await Promise.all([useCase.execute(context), useCase.execute(context)]);
    time.now = AHEAD_NOW.add({ seconds: 59 });
    expect(await useCase.execute(context)).toMatchObject({ value: { countedAt: AHEAD_NOW } });
    expect(asked).toHaveLength(1);
    time.now = AHEAD_NOW.add({ seconds: 60 });
    expect(await useCase.execute(context)).toMatchObject({ value: { countedAt: time.now } });
    expect(asked).toHaveLength(2);
  });

  it('logs how long each real count took, louder when a stored total is due', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const clock = jest.spyOn(performance, 'now');
    const { useCase, time } = setUp();
    const line = { msg: 'commission-payouts.owed-to-sellers-counted', sellers: 1 };
    try {
      clock.mockReturnValue(0);
      await useCase.execute(context);
      await useCase.execute(context);
      expect(log.mock.calls).toEqual([[expect.objectContaining({ ...line, durationMs: 0 })]]);
      expect(warn).not.toHaveBeenCalled();
      time.now = AHEAD_NOW.add({ seconds: 61 });
      let at = 0;
      clock.mockImplementation(() => (at += OWED_SLOW_MS + 1));
      await useCase.execute(context);
      expect(warn.mock.calls).toEqual([
        [expect.objectContaining({ ...line, durationMs: OWED_SLOW_MS + 1 })],
      ]);
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('never shares a count with another Market', async () => {
    const { useCase, asked } = setUp();
    await useCase.execute(context);
    await useCase.execute(aheadContext(code === 'AU' ? 'ZZ' : 'AU'));
    expect(asked).toHaveLength(2);
  });

  it('says so when it cannot count, and counts again when asked again', async () => {
    let down = true;
    const { useCase } = setUp({
      reader: {
        books: () => (down ? Promise.reject(new Error('timeout')) : Promise.resolve([books])),
      },
    });
    const failure = { ok: false, error: { code: 'commission-payouts.unavailable' } };
    expect(await useCase.execute(context)).toEqual(failure);
    down = false;
    expect((await useCase.execute(context)).ok).toBe(true);
    const unset = setUp({ policy: { settings: () => null } });
    expect(await unset.useCase.execute(context)).toEqual(failure);
  });
});

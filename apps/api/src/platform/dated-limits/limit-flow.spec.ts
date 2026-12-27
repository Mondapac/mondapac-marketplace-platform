import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryLimits } from '../../../test/support/dated-limits-fake';
import { FakeUnitOfWork } from '../../../test/support/pricing-fakes';
import {
  approveLimit,
  cancelLimit,
  changeLimit,
  changeSubject,
  DamagedLimitError,
  limitHistoryBody,
  limitsBody,
  parseLimitAmount,
  parseLimitReason,
  readLimits,
  viewLimitHistory,
  viewLimits,
  type LimitDecision,
  type LimitDependencies,
} from '.';

// The shared flow of dated limits on two Markets with different values: when a change starts, who may
// approve it, what a two-step code is good for, and that a damaged row is never read as a value.

type Setting = 'fee-cap' | 'quote-min' | 'quote-max' | 'staff-cap';

const T0 = Temporal.Instant.from('2026-12-26T10:00:00Z');
const REASON = 'Agreed with the finance team.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [SARA, OMAR, FRESH] = [id<'Account'>(1), id<'Account'>(2), id<'Account'>(3)];
const SESSION = id<'Session'>(9);
const FILE: Record<string, Record<Setting, bigint | null>> = {
  AU: { 'fee-cap': 1000n, 'quote-min': 500n, 'quote-max': 10_000n, 'staff-cap': 20_000n },
  ZZ: { 'fee-cap': 500n, 'quote-min': 300n, 'quote-max': 20_000n, 'staff-cap': null },
};

let clock: FixedClock;
let limits: MemoryLimits<Setting>;
let decisions: LimitDecision<Setting>[];
/** The codes given, each good once. */
let codes: string[];
let settled: readonly Id<'Account'>[] | null;
let deps: LimitDependencies<Setting>;

beforeEach(() => {
  clock = new FixedClock(T0);
  limits = new MemoryLimits();
  decisions = [];
  codes = [];
  settled = [SARA, OMAR];
  deps = {
    unitOfWork: new FakeUnitOfWork(),
    clock,
    ids: new SequenceIdGenerator(clock),
    stepUp: {
      consume: (_context, actionKey, subject) => {
        const at = codes.indexOf(`${actionKey} ${subject}`);
        if (at < 0) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
        codes.splice(at, 1);
        return Promise.resolve(ok({ sessionId: SESSION, verifiedAt: clock.now() }));
      },
    },
    repository: limits,
    definitions: [
      {
        setting: 'fee-cap',
        unit: 'money',
        min: 0n,
        max: 5000n,
        waits: 'raise',
        secondAdmin: false,
      },
      {
        setting: 'quote-min',
        unit: 'money',
        min: 0n,
        max: 50_000n,
        waits: 'lower',
        secondAdmin: false,
      },
      {
        setting: 'quote-max',
        unit: 'money',
        min: 1n,
        max: 50_000n,
        waits: 'raise',
        secondAdmin: false,
      },
      {
        setting: 'staff-cap',
        unit: 'money',
        min: 0n,
        max: 100_000n,
        waits: 'raise',
        secondAdmin: true,
      },
    ],
    fileAmount: ({ marketId }, setting) => FILE[marketId]![setting],
    currency: ({ marketId }) => (marketId === 'AU' ? 'AUD' : 'ZZD'),
    stepUpActions: { change: 'x.change', approve: 'x.approve', cancel: 'x.cancel' },
    record: (_context, decision) => {
      decisions.push(decision);
      return Promise.resolve();
    },
    namesOf: () => Promise.resolve(new Map([[SARA, 'Sara']])),
    settledAdmins: () => Promise.resolve(settled),
    conflictOf: (setting, amount, others) => {
      if (setting === 'quote-min' && others('quote-max').some((max) => amount >= max))
        return 'order';
      if (setting === 'quote-max' && others('quote-min').some((min) => amount <= min))
        return 'order';
      return null;
    },
  };
});

const as = (code: string, accountId = SARA, population: 'admin' | 'seller' = 'admin') => {
  const market = testMarketContext(code, 'default');
  return testCallContext(
    market,
    testAuthenticatedActor(market, {
      population,
      accountId,
      sessionId: SESSION,
      sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
    }),
    'limits-spec-abcd',
  );
};

/** Asks for the code of the change, then sends it. */
const change = (
  context: CallContext,
  setting: Setting,
  amount: bigint,
  followsId: Id<'LimitVersion'> | null = null,
) => {
  codes.push(`x.change ${changeSubject(setting, amount, followsId)}`);
  return changeLimit(deps, context, {
    setting,
    amount: amount.toString(),
    followsId,
    reason: REASON,
  });
};
const made = async (...args: Parameters<typeof change>) => {
  const result = await change(...args);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};
const inForce = async (context: CallContext, setting: Setting) =>
  (await readLimits(deps, context.market)).get(setting);
const issue = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] });

describe.each([['AU'], ['ZZ']] as const)('dated limits in market %s', (code) => {
  const file = FILE[code]!;
  const admin = as(code);

  it('uses the Market file until a change starts', async () => {
    expect(await inForce(admin, 'fee-cap')).toBe(file['fee-cap']);
    expect(await inForce(admin, 'staff-cap')).toBe(file['staff-cap'] ?? undefined);
  });

  it('starts a raise 72 hours after the decision, and a cut at once', async () => {
    const raise = await made(admin, 'fee-cap', 1500n);
    expect(raise.startsAt).toEqual(T0.add({ hours: 72 }));
    clock.set(T0.add({ hours: 72 }).subtract({ milliseconds: 1 }));
    expect(await inForce(admin, 'fee-cap')).toBe(file['fee-cap']);
    clock.set(T0.add({ hours: 72 }));
    expect(await inForce(admin, 'fee-cap')).toBe(1500n);

    const cut = await made(admin, 'fee-cap', 100n, raise.id);
    expect(cut.startsAt).toEqual(clock.now());
    expect(await inForce(admin, 'fee-cap')).toBe(100n);
    expect(decisions.map(({ kind, inForce: was }) => [kind, was])).toEqual([
      ['requested', file['fee-cap']],
      ['requested', 1500n],
    ]);
  });

  it('waits for the lower value where that is the risky one', async () => {
    expect((await made(admin, 'quote-min', 200n)).startsAt).toEqual(T0.add({ hours: 72 }));
    limits.rows.length = 0;
    expect((await made(admin, 'quote-min', 600n)).startsAt).toEqual(T0);
  });

  it('refuses an amount past the hard limits, unchanged, badly written or against another limit', async () => {
    expect(await change(admin, 'fee-cap', 5001n)).toEqual(issue('amount', 'range'));
    expect(await change(admin, 'fee-cap', file['fee-cap']!)).toEqual(issue('amount', 'unchanged'));
    expect(await change(admin, 'quote-min', file['quote-max']!)).toEqual(issue('amount', 'order'));
    for (const amount of [5, '-1', '01', '1.5', '', '1'.repeat(19), null]) {
      const input = { setting: 'fee-cap', amount, followsId: null, reason: REASON };
      expect(await changeLimit(deps, admin, input)).toEqual(issue('amount', 'format'));
    }
    expect(limits.rows).toEqual([]);
  });

  it('checks a rule between two limits against the value that waits too', async () => {
    await made(admin, 'quote-max', 40_000n);
    expect((await change(admin, 'quote-min', 30_000n)).ok).toBe(false);
  });

  it('keeps one waiting change, and a second one needs it to be cancelled first', async () => {
    const first = await made(admin, 'fee-cap', 1500n);
    expect(await change(admin, 'fee-cap', 10n)).toEqual(err({ code: 'limit.pending' }));
    codes = [`x.cancel ${first.id}`];
    expect((await cancelLimit(deps, admin, { id: first.id, reason: REASON })).ok).toBe(true);
    expect((await change(admin, 'fee-cap', 10n)).ok).toBe(true);
  });

  it('refuses a change that was made from an old page', async () => {
    const first = await made(admin, 'fee-cap', 10n);
    expect(await change(admin, 'fee-cap', 20n)).toEqual(err({ code: 'conflict.stale' }));
    expect((await change(admin, 'fee-cap', 5n, first.id)).ok).toBe(true);
  });

  it('spends a code only for the amount and the limit it was given for', async () => {
    codes = [`x.change ${changeSubject('fee-cap', 1500n, null)}`];
    const input = { setting: 'fee-cap', amount: '1600', followsId: null, reason: REASON };
    expect(await changeLimit(deps, admin, input)).toEqual(
      err({ code: 'second-factor.required', actionKey: 'x.change' }),
    );
    expect(codes).toHaveLength(1);
    expect(limits.rows).toEqual([]);
  });

  it('cancels until a minute before the start', async () => {
    const { id: rowId, startsAt } = await made(admin, 'fee-cap', 1500n);
    clock.set(startsAt!.subtract({ seconds: 60 }));
    codes = [`x.cancel ${rowId}`];
    expect(await cancelLimit(deps, admin, { id: rowId, reason: REASON })).toEqual(
      err({ code: 'limit.started' }),
    );
    clock.set(startsAt!.subtract({ seconds: 61 }));
    expect((await cancelLimit(deps, admin, { id: rowId, reason: REASON })).ok).toBe(true);
    clock.set(startsAt!);
    expect(await inForce(admin, 'fee-cap')).toBe(file['fee-cap']);
  });

  it('refuses a seller and an admin signed in as a seller, before anything is read', async () => {
    limits.failure = new Error('must not be read');
    const seller = as(code, SARA, 'seller');
    const acting = {
      ...admin,
      actor: { ...admin.actor, actingAs: { sellerId: id<'Seller'>(0x51) } },
    } as unknown as CallContext;
    const input = { setting: 'fee-cap', amount: '10', followsId: null, reason: REASON };
    for (const context of [seller, acting]) {
      expect(await changeLimit(deps, context, input)).toEqual(err({ code: 'access.denied' }));
      expect(await viewLimits(deps, context)).toEqual(err({ code: 'access.denied' }));
      expect(await viewLimitHistory(deps, context)).toEqual(err({ code: 'access.denied' }));
      expect(await approveLimit(deps, context, { id: SESSION })).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await cancelLimit(deps, context, { id: SESSION, reason: REASON })).toEqual(
        err({ code: 'access.denied' }),
      );
    }
  });

  it('throws on a stored amount past the hard limit and on a failed read, never guesses', async () => {
    const { id: rowId } = await made(admin, 'fee-cap', 10n);
    const row = limits.rows.find(({ version }) => version.id === rowId)!;
    row.version = { ...row.version, amount: 5001n };
    await expect(readLimits(deps, admin.market)).rejects.toThrow(DamagedLimitError);
    limits.failure = new Error('down');
    await expect(readLimits(deps, admin.market)).rejects.toThrow('down');
  });

  it('keeps the changes of one Market out of the other', async () => {
    const { id: rowId } = await made(admin, 'fee-cap', 10n);
    const other = as(code === 'AU' ? 'ZZ' : 'AU');
    expect(await inForce(other, 'fee-cap')).not.toBe(10n);
    codes = [`x.cancel ${rowId}`];
    expect(await cancelLimit(deps, other, { id: rowId, reason: REASON })).toEqual(
      err({ code: 'limit.not-found' }),
    );
  });

  it('shows what is in force, what waits and who asked for it', async () => {
    const pending = await made(admin, 'fee-cap', 1500n);
    const view = await viewLimits(deps, admin);
    if (!view.ok) throw new Error('refused');
    const body = limitsBody(view.value);
    expect(body.limits.map(({ setting }) => setting)).toEqual(
      deps.definitions.map(({ setting }) => setting).filter((setting) => file[setting] !== null),
    );
    expect(body.limits[0]).toEqual({
      setting: 'fee-cap',
      unit: 'money',
      amount: file['fee-cap']!.toString(),
      min: '0',
      max: '5000',
      waits: 'raise',
      secondAdmin: false,
      since: null,
      followsId: null,
      pending: {
        id: pending.id,
        amount: '1500',
        reason: REASON,
        requestedAt: '2026-12-26T10:00:00Z',
        requestedBy: 'Sara',
        approvedBy: null,
        startsAt: '2026-12-29T10:00:00Z',
        cancellable: true,
        blockedBy: null,
      },
    });
    const history = await viewLimitHistory(deps, admin);
    if (!history.ok) throw new Error('refused');
    expect(limitHistoryBody(history.value).changes).toMatchObject([
      {
        id: pending.id,
        before: file['fee-cap']!.toString(),
        amount: '1500',
        requestedBy: 'Sara',
        cancelledAt: null,
      },
    ]);
  });

  it('shows in the history what each change replaced', async () => {
    const first = await made(admin, 'fee-cap', 450n);
    clock.set(T0.add({ hours: 1 }));
    await made(admin, 'fee-cap', 400n, first.id);
    const history = await viewLimitHistory(deps, admin);
    if (!history.ok) throw new Error('refused');
    expect(history.value.map(({ version }) => [version.amountBefore, version.amount])).toEqual([
      [450n, 400n],
      [file['fee-cap'], 450n],
    ]);
  });
});

describe('a limit that needs a second admin', () => {
  const sara = as('AU');
  const omar = as('AU', OMAR);
  const approve = (context: CallContext, rowId: string) => {
    codes.push(`x.approve ${rowId}`);
    return approveLimit(deps, context, { id: rowId });
  };

  it('waits for the approval, and the 72 hours count from it', async () => {
    const request = await made(sara, 'staff-cap', 30_000n);
    expect(request.startsAt).toBeNull();
    clock.set(T0.add({ hours: 100 }));
    expect(await inForce(sara, 'staff-cap')).toBe(20_000n);
    expect(await approve(sara, request.id)).toEqual(err({ code: 'limit.second-admin-required' }));
    const approved = await approve(omar, request.id);
    expect(approved.ok && approved.value.startsAt).toEqual(T0.add({ hours: 172 }));
    expect(await approve(omar, request.id)).toEqual(err({ code: 'conflict.stale' }));
    clock.set(T0.add({ hours: 172 }));
    expect(await inForce(sara, 'staff-cap')).toBe(30_000n);
    expect(decisions.map(({ kind }) => kind)).toEqual(['requested', 'approved']);
  });

  it('lowers at once, with one admin', async () => {
    settled = null;
    expect((await made(sara, 'staff-cap', 1n)).startsAt).toEqual(T0);
  });

  it('refuses admins that are too new, too few or unreadable', async () => {
    settled = [SARA];
    expect(await change(sara, 'staff-cap', 30_000n)).toEqual(
      err({ code: 'limit.second-admin-missing' }),
    );
    settled = [SARA, OMAR];
    expect(await change(as('AU', FRESH), 'staff-cap', 30_000n)).toEqual(
      err({ code: 'limit.second-admin-waiting' }),
    );
    settled = null;
    expect(await change(sara, 'staff-cap', 30_000n)).toEqual(err({ code: 'access.unavailable' }));
    settled = [SARA, OMAR];
    codes = [];
    const request = await made(sara, 'staff-cap', 30_000n);
    expect(await approve(as('AU', FRESH), request.id)).toEqual(
      err({ code: 'limit.second-admin-waiting' }),
    );
    settled = null;
    expect(await approve(omar, request.id)).toEqual(err({ code: 'access.unavailable' }));
  });

  it('tells each reader what stops them from approving', async () => {
    await made(sara, 'staff-cap', 30_000n);
    const blockedFor = async (context: CallContext) => {
      const view = await viewLimits(deps, context);
      if (!view.ok) throw new Error(view.error.code);
      return view.value.limits.find(({ pending }) => pending !== null)!.pending!.blockedBy;
    };
    expect(await blockedFor(sara)).toBe('limit.second-admin-required');
    expect(await blockedFor(omar)).toBeNull();
    expect(await blockedFor(as('AU', FRESH))).toBe('limit.second-admin-waiting');
    settled = null;
    expect(await blockedFor(omar)).toBe('access.unavailable');
  });

  it('is withdrawn by one admin before the approval', async () => {
    const request = await made(sara, 'staff-cap', 30_000n);
    clock.set(T0.add({ hours: 500 }));
    codes = [`x.cancel ${request.id}`];
    expect((await cancelLimit(deps, omar, { id: request.id, reason: REASON })).ok).toBe(true);
    expect(await approve(omar, request.id)).toEqual(err({ code: 'conflict.stale' }));
  });
});

describe('a refusal of the database', () => {
  const refusal = (sqlState: string, constraint: string) =>
    Object.assign(new Error('refused'), {
      name: 'DriverAdapterError',
      cause: {
        originalCode: sqlState,
        originalMessage: `new row violates constraint "${constraint}"`,
      },
    });
  const answerTo = (error: Error) => {
    limits.insert = () => Promise.reject(error);
    return change(as('AU'), 'fee-cap', 10n);
  };

  it('by the guard or the chain means that the page is old', async () => {
    const stale = err({ code: 'conflict.stale' });
    expect(await answerTo(refusal('23001', 'x_guard'))).toEqual(stale);
    expect(await answerTo(refusal('23505', 'limit_versions_chain_key'))).toEqual(stale);
  });

  it('for any other reason is a fault and throws', async () => {
    for (const [state, constraint] of [
      ['23514', 'limit_versions_amount_check'],
      ['23505', 'limit_versions_pkey'],
    ] as const) {
      await expect(answerTo(refusal(state, constraint))).rejects.toThrow('refused');
    }
  });
});

it('answers a Market where the module is not set up as unavailable', async () => {
  deps = { ...deps, currency: () => null };
  expect(await viewLimits(deps, as('AU'))).toEqual(err({ code: 'access.unavailable' }));
});

it('reads amounts and reasons strictly', () => {
  expect(parseLimitAmount('0')).toBe(0n);
  expect(parseLimitAmount('999999999999999999')).toBe(999_999_999_999_999_999n);
  expect(parseLimitReason(`  ${REASON} `)).toBe(REASON);
  // Persian joins and separates letters with zero-width characters.
  expect(parseLimitReason('می\u200cخواهیم سقف را بالا ببریم')).not.toBeNull();
  expect(parseLimitReason('\u200c'.repeat(12))).toBeNull();
  expect(parseLimitReason('too short')).toBeNull();
  expect(parseLimitReason('x'.repeat(501))).toBeNull();
  expect(parseLimitReason(`${REASON}\u0000`)).toBeNull();
});

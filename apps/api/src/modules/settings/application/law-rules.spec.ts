import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingOutbox } from '../../../../test/support/catalog-tag-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { RetentionCounters } from '../../../platform/retention/retention-periods';
import {
  LAW_RULE_NAMES,
  LAW_RULES,
  lawRuleValues,
  LONG_NOTICE_HOURS,
  RETENTION_RULE_NAMES,
  startOfDay,
  type LawRule,
  type LawRuleHold,
  type LawRuleVersion,
} from '../domain/law-rules';
import { SettingsFacadeImplementation } from '../presentation/settings.facade';
import { lawRuleMarketOf } from '../infrastructure/law-rule-market';
import { SettingsRetentionPeriods } from '../infrastructure/settings-retention-periods';
import type { LawRuleChangeInput, LawRuleDependencies } from './law-rules';
import type { LawRuleRepository } from './ports/law-rule.repository';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import { CancelLawRuleChange } from './use-cases/cancel-law-rule-change.use-case';
import { DecideLawRuleHold } from './use-cases/decide-law-rule-hold.use-case';
import { PreviewLawRuleChange } from './use-cases/preview-law-rule-change.use-case';
import { ReadLawRuleSystem } from './use-cases/read-law-rule-system.use-case';
import { ReadLawRuleTimeline } from './use-cases/read-law-rule-timeline.use-case';
import { ReadLawRule } from './use-cases/read-law-rule.use-case';
import { ApproveLawRuleProposal } from './use-cases/approve-law-rule-proposal.use-case';
import { ProposeLawRuleChange } from './use-cases/propose-law-rule-change.use-case';
import { WithdrawLawRuleProposal } from './use-cases/withdraw-law-rule-proposal.use-case';
import type {
  LawRuleProposal,
  LawRuleProposalRepository,
} from './ports/law-rule-proposal.repository';
import type { LawRuleProposeInput } from './law-rules';
import { ReadRetentionRule } from './use-cases/read-retention-rule.use-case';
import { ScheduleLawRuleChange } from './use-cases/schedule-law-rule-change.use-case';
import { ViewLawRules } from './use-cases/view-law-rules.use-case';

// The law and tax rules (ADR-0076) on both Market fixtures: what applies before a first change, a
// change with the code of exactly what the admin saw, its notice, its cancellation, and what the
// modules that apply a rule are told, a fault included.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-27T00:00:00Z');
const REASON = 'The law changed on 1 July.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [SARA, OMAR, SESSION] = [id<'Account'>(1), id<'Account'>(2), id<'Session'>(0x61)];

class MemoryRules implements LawRuleRepository {
  rows: LawRuleVersion[] = [];
  holds: LawRuleHold[] = [];
  down = false;
  /** What the database answers to the next write. */
  refuses: string | null = null;
  #open = () => {
    if (this.down) throw new Error('store down');
    return this.rows.filter(({ cancelled }) => cancelled === null);
  };
  live() {
    return Promise.resolve(this.#open());
  }
  history(_market: MarketContext, limit: number) {
    return Promise.resolve([...this.rows].reverse().slice(0, limit));
  }
  inForce(_market: MarketContext, rule: LawRule, at: Temporal.Instant) {
    const started = this.#open()
      .filter((row) => row.rule === rule && Temporal.Instant.compare(row.startsAt, at) <= 0)
      .sort((a, b) => Temporal.Instant.compare(b.startsAt, a.startsAt));
    return Promise.resolve(started[0] ?? null);
  }
  find(_market: MarketContext, key: Id<'LawRuleVersion'>) {
    return Promise.resolve(this.rows.find((row) => row.id === key) ?? null);
  }
  add(_market: MarketContext, version: LawRuleVersion) {
    if (this.refuses !== null) {
      return Promise.reject(
        Object.assign(new Error('refused'), {
          name: 'DriverAdapterError',
          cause: { originalCode: this.refuses },
        }),
      );
    }
    this.rows.push(version);
    return Promise.resolve();
  }
  cancel(
    _market: MarketContext,
    key: Id<'LawRuleVersion'>,
    cancelled: NonNullable<LawRuleVersion['cancelled']>,
  ) {
    const found = this.#open().some((row) => row.id === key);
    this.rows = this.rows.map((row) => (row.id === key ? { ...row, cancelled } : row));
    return Promise.resolve(found);
  }
  lastHold(_market: MarketContext, rule: LawRule) {
    if (this.down) return Promise.reject(new Error('store down'));
    return Promise.resolve(this.holds.findLast((hold) => hold.rule === rule) ?? null);
  }
  lastHolds() {
    return Promise.resolve([...new Map(this.holds.map((hold) => [hold.rule, hold])).values()]);
  }
  holdHistory(_market: MarketContext, limit: number) {
    return Promise.resolve([...this.holds].reverse().slice(0, limit));
  }
  addHold(_market: MarketContext, hold: LawRuleHold) {
    this.holds.push(hold);
    return Promise.resolve();
  }
}

class MemoryProposals implements LawRuleProposalRepository {
  rows: (LawRuleProposal & { state: string })[] = [];
  open() {
    return Promise.resolve(this.rows.filter(({ state }) => state === 'open'));
  }
  add(_market: MarketContext, proposal: LawRuleProposal) {
    this.rows.push({ ...proposal, state: 'open' });
    return Promise.resolve();
  }
  close(_market: MarketContext, key: Id<'LawRuleProposal'>, { state }: { state: string }) {
    const found = this.rows.some((row) => row.id === key && row.state === 'open');
    this.rows = this.rows.map((row) => (row.id === key ? { ...row, state } : row));
    return Promise.resolve(found);
  }
}

describe.each(TEST_MARKETS)('the law and tax rules in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { starting, currency, timeZone } = lawRuleMarketOf(markets, market.marketId);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'seller', accountId = SARA) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        ...{ population, accountId, sessionId: SESSION },
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      'law-rules-abcd',
    );
  const ADMIN = actor('admin');
  const day = (days: number) =>
    T0.toZonedDateTimeISO(timeZone).toPlainDate().add({ days }).toString();

  let rules: MemoryRules;
  let proposals: MemoryProposals;
  /** The admins who count as one of two; null: they cannot be read. */
  let settled: Id<'Account'>[] | null;
  let clock: FixedClock;
  let entries: AuditEntry[];
  let codes: string[];
  let locked: string[];
  let secondAdmin: string | null;
  let outbox: RecordingOutbox;
  let deps: LawRuleDependencies;
  let counters: RetentionCounters;

  beforeEach(() => {
    rules = new MemoryRules();
    proposals = new MemoryProposals();
    settled = [SARA, OMAR];
    clock = new FixedClock(T0);
    [entries, codes, locked, secondAdmin] = [[], [], [], null];
    outbox = new RecordingOutbox();
    counters = new RetentionCounters();
    deps = {
      settings: {
        unitOfWork: new FakeUnitOfWork(),
        settings: {
          find: () => Promise.resolve(secondAdmin === null ? null : { value: secondAdmin }),
          lockPage: (_market: MarketContext, page: string) => {
            locked.push(page);
            return Promise.resolve();
          },
        } as unknown as MarketSettingRepository,
        audit: {
          record: (_context, entry) => {
            entries.push(entry);
            return Promise.resolve();
          },
        },
        review: new RecordingReview(),
        clock,
        stepUp: {
          consume: (_context, actionKey, subject) =>
            Promise.resolve(
              codes.includes(`${actionKey} ${subject}`)
                ? ok({ sessionId: SESSION, verifiedAt: T0 })
                : err({ code: 'second-factor.required', actionKey }),
            ),
        },
      },
      rules,
      proposals,
      secondAdmins: { settled: () => Promise.resolve(settled) },
      names: {
        namesOf: () =>
          Promise.resolve(
            new Map([
              [SARA, 'Sara'],
              [OMAR, 'Omar'],
            ]),
          ),
      },
      outbox,
      ids: new SequenceIdGenerator(clock),
      counters,
      marketOf: () => ({ starting, currency, timeZone }),
    };
  });

  const view = async () => {
    const read = await new ViewLawRules(gate, deps).execute(ADMIN, {});
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const ruleOf = async (rule: LawRule) => (await view()).rules.find((row) => row.rule === rule)!;
  const preview = (input: LawRuleChangeInput) =>
    new PreviewLawRuleChange(gate, deps).execute(ADMIN, input);
  const schedule = (input: LawRuleChangeInput, reason: unknown = REASON) =>
    new ScheduleLawRuleChange(gate, deps).execute(ADMIN, { ...input, reason });
  /** Looks at a change, gives the code for exactly that and schedules it. */
  const scheduled = async (input: LawRuleChangeInput) => {
    const shown = await preview(input);
    if (!shown.ok) throw new Error(JSON.stringify(shown.error));
    codes = [`settings.law-rule.schedule ${shown.value.subject}`];
    const made = await schedule(input);
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    return made.value.id;
  };
  const cancel = (versionId: string, reason: unknown = REASON) =>
    new CancelLawRuleChange(gate, deps).execute(ADMIN, { versionId, reason });
  const month = (startMonth: number, more: object = {}): LawRuleChangeInput => ({
    ...{ rule: 'tax-year', values: { startMonth }, followsId: null, startsNow: true },
    ...more,
  });
  const evidence = (retentionDays: number, startsOn: string): LawRuleChangeInput => ({
    ...{ rule: 'tax-status-evidence', values: { retentionDays }, followsId: null },
    ...{ startsNow: false, startsOn },
  });
  const otherMonth = starting['tax-year']?.startMonth === 4 ? 5 : 4;
  const facade = () =>
    Reflect.construct(SettingsFacadeImplementation, [
      ...Array<undefined>(SettingsFacadeImplementation.length - 1),
      {
        lawRule: new ReadLawRule(gate, deps),
        lawRuleSystem: new ReadLawRuleSystem(gate, deps),
        lawRuleTimeline: new ReadLawRuleTimeline(gate, deps),
      },
    ]) as SettingsFacadeImplementation;

  it('starts from the Market`s configuration, which fits every rule', async () => {
    const page = await view();
    expect(page).toMatchObject({ currency, timeZone, versions: [] });
    expect(page.rules.map(({ rule }) => rule)).toEqual(LAW_RULE_NAMES);
    for (const { rule, inForce, lastId } of page.rules) {
      expect(inForce).toEqual({
        ...{ values: starting[rule], unreadable: false, versionId: null, since: null },
      });
      expect(lastId).toBeNull();
      if (starting[rule] !== null) {
        expect(lawRuleValues(rule, starting[rule])).toEqual(starting[rule]);
      }
    }
  });

  it('changes a rule at once with the code of exactly what the admin saw', async () => {
    const shown = await preview(month(otherMonth));
    expect(shown).toMatchObject({
      value: {
        ...{ before: starting['tax-year'], after: { startMonth: otherMonth } },
        ...{ startsAt: null, noticeHours: 0, tooEarly: false, earliestDay: day(1) },
      },
    });
    const subject = shown.ok ? shown.value.subject : '';
    codes = [`settings.law-rule.schedule ${subject}`];
    // The code of one change opens no other: neither another value nor another start.
    for (const other of [
      month(otherMonth + 1),
      month(otherMonth, { startsNow: false, startsOn: day(1) }),
    ]) {
      expect(await schedule(other)).toMatchObject({ error: { code: 'second-factor.required' } });
      // The unit is rolled back by the real store; the fake is put back by hand.
      rules.rows = [];
    }
    expect(entries).toEqual([]);
    const made = await schedule(month(otherMonth));
    expect(made).toMatchObject({ ok: true });
    expect(locked.slice(-2)).toEqual(['law-rules', 'tax']);
    const [row] = rules.rows;
    expect(row).toMatchObject({ startsAt: T0, scheduledAt: T0, scheduledBy: SARA, reason: REASON });
    expect(await ruleOf('tax-year')).toMatchObject({
      inForce: { values: { startMonth: otherMonth }, versionId: row!.id, since: T0 },
      lastId: row!.id,
    });
    expect(entries).toMatchObject([
      {
        ...{ action: 'settings.law-rule.scheduled', targetId: row!.id },
        after: { rule: 'tax-year', values: [otherMonth], startsNow: true, noticeHours: 0 },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain(REASON);
    expect(outbox.appended).toEqual([]);
  });

  it('gives a change that takes something away its notice, and tells the admins', async () => {
    // A longer period deletes less: it may start at once, whatever applied.
    const long = await scheduled({
      ...{ rule: 'tax-status-evidence', values: { retentionDays: 7305 }, followsId: null },
      ...(starting['tax-status-evidence'] === null
        ? { startsNow: false, startsOn: day(32) }
        : { startsNow: true }),
    });
    outbox.appended.length = 0;
    clock.set(T0.add({ hours: 24 * 40 }));
    const change = (days: number) => ({ ...evidence(2000, day(days)), followsId: long });
    const early = await preview(change(69));
    expect(early).toMatchObject({
      value: { noticeHours: 720, tooEarly: true, earliestDay: day(71) },
    });
    codes = [`settings.law-rule.schedule ${early.ok ? early.value.subject : ''}`];
    expect(await schedule(change(69))).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'startsOn' }] },
    });
    const version = await scheduled(change(71));
    expect(outbox.appended).toMatchObject([
      {
        type: 'settings.law-rule-risk-decided.v1',
        payload: { rule: 'tax-status-evidence', decision: 'scheduled' },
      },
    ]);
    // Nothing is shorter before its start.
    expect((await ruleOf('tax-status-evidence')).inForce.values).toEqual({ retentionDays: 7305 });
    clock.set(rules.rows.at(-1)!.startsAt);
    expect((await ruleOf('tax-status-evidence')).inForce).toMatchObject({
      ...{ values: { retentionDays: 2000 }, versionId: version },
    });
    expect((await view()).versions.map(({ state }) => state)).toEqual(['in-force', 'ended']);
  });

  it('changes a choice after its notice, and names it in the audit by its option', async () => {
    const change = (taxableAmount: unknown, days: number): LawRuleChangeInput => ({
      ...{ rule: 'platform-discount-tax', values: { taxableAmount }, followsId: null },
      ...{ startsNow: false, startsOn: day(days) },
    });
    const system = testCallContext(market, 'system', 'law-rules-job-0002');
    const read = async () => {
      const answer = await facade().lawRule(system, 'platform-discount-tax');
      return answer.ok ? answer.value?.values.taxableAmount : answer.error.code;
    };
    // The adviser's answer applies from the first day, in every Market that has one.
    expect(await read()).toBe('does-not-reduce');
    expect(await preview(change('other', 10))).toMatchObject({
      error: { fields: [{ path: 'values.taxableAmount', code: 'value' }] },
    });
    expect(await preview(change('reduces', 1))).toMatchObject({
      value: { noticeHours: 72, tooEarly: true },
    });
    // A mistake is stopped until the last minute, however near: today's answer only goes on.
    const mistake = await scheduled(change('reduces', 4));
    clock.set(rules.rows.at(-1)!.startsAt.subtract({ minutes: 5 }));
    codes = [`settings.law-rule.cancel ${mistake}`];
    outbox.appended.length = 0;
    expect(await cancel(mistake)).toEqual(ok({ id: mistake }));
    // Whoever was told that it is coming is told that it is not.
    expect(outbox.appended).toMatchObject([
      { payload: { rule: 'platform-discount-tax', decision: 'cancelled' } },
    ]);
    clock.set(T0);
    outbox.appended.length = 0;
    await scheduled(change('reduces', 10));
    expect(entries.at(-1)).toMatchObject({
      before: { values: [], choices: ['does-not-reduce'] },
      after: { rule: 'platform-discount-tax', values: [], choices: ['reduces'] },
    });
    expect(outbox.appended).toMatchObject([{ payload: { rule: 'platform-discount-tax' } }]);
    expect(await read()).toBe('does-not-reduce');
    clock.set(rules.rows.at(-1)!.startsAt);
    expect(await read()).toBe('reduces');
  });

  it('tells the other admins of every change of the buying rule, also of one without notice', async () => {
    const change = (gate: string, startsOn: string | null, followsId: string | null) => ({
      ...{ rule: 'buying-gate', values: { gate, difference: 'warn' }, followsId },
      ...(startsOn === null ? { startsNow: true } : { startsNow: false, startsOn }),
    });
    const decided = (decision: string) => [{ payload: { rule: 'buying-gate', decision } }];
    const before = starting['buying-gate']?.gate;
    let last: string | null = null;
    if (before !== 'on') last = await scheduled(change('on', day(10), null));
    outbox.appended.length = 0;
    // Opening needs no notice. Cancelling it leaves stores closed, so it is told as well.
    const off = await scheduled(change('off', day(12), last));
    expect(outbox.appended).toMatchObject(decided('scheduled'));
    outbox.appended.length = 0;
    codes = [`settings.law-rule.cancel ${off}`];
    expect(await cancel(off)).toEqual(ok({ id: off }));
    expect(outbox.appended).toMatchObject(decided('cancelled'));
  });

  it('changes how the tax on the commission is worked out, from its day on', async () => {
    const system = testCallContext(market, 'system', 'law-rules-job-0003');
    const read = async () => {
      const answer = await facade().lawRule(system, 'commission-tax');
      return answer.ok ? answer.value?.values.commissionTax : answer.error.code;
    };
    // The adviser's answer: on top of the commission.
    expect(await read()).toBe('on-top');
    await scheduled({
      ...{ rule: 'commission-tax', values: { commissionTax: 'included' }, followsId: null },
      ...{ startsNow: false, startsOn: day(10) },
    });
    expect(entries.at(-1)).toMatchObject({
      before: { values: [], choices: ['on-top'] },
      after: { rule: 'commission-tax', values: [], choices: ['included'] },
    });
    expect(await read()).toBe('on-top');
    clock.set(rules.rows.at(-1)!.startsAt);
    expect(await read()).toBe('included');
  });

  it('starts with a document of its own for returned commission, and changes from its day on', async () => {
    const system = testCallContext(market, 'system', 'law-rules-job-0004');
    const read = async () => {
      const answer = await facade().lawRule(system, 'commission-returned');
      return answer.ok ? answer.value?.values : answer.error.code;
    };
    expect(await read()).toEqual({ returnedCommission: 'own-document', maxWaitDays: 28 });
    const values = { returnedCommission: 'next-invoice', maxWaitDays: 35 } as const;
    await scheduled({
      ...{ rule: 'commission-returned', values, followsId: null },
      ...{ startsNow: false, startsOn: day(10) },
    });
    expect(entries.at(-1)).toMatchObject({
      after: { rule: 'commission-returned', values: [35], choices: ['next-invoice'] },
    });
    clock.set(rules.rows.at(-1)!.startsAt);
    expect(await read()).toEqual(values);
  });

  it('refuses bad input, the value in force, and a change the admin did not see', async () => {
    for (const [input, path, issue] of [
      [month(otherMonth, { rule: 'gst-rate' }), 'rule', 'value'],
      [month(13), 'values.startMonth', 'range'],
      [month(otherMonth, { followsId: 'x' }), 'followsId', 'format'],
      [month(otherMonth, { followsId: undefined }), 'followsId', 'format'],
      [month(otherMonth, { startsOn: day(3) }), 'startsOn', 'not-with-now'],
      [month(otherMonth, { startsNow: false }), 'startsOn', 'format'],
      [month(otherMonth, { startsNow: 'true', startsOn: day(-1) }), 'startsOn', 'past'],
      [month(otherMonth, { startsNow: false, startsOn: '2040-01-01' }), 'startsOn', 'range'],
      ...(starting['tax-year'] === null
        ? []
        : [[month(starting['tax-year'].startMonth), 'values', 'unchanged'] as const]),
    ] as const) {
      expect(await preview(input)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path, code: issue }] },
      });
      expect(await schedule(input)).toMatchObject({ ok: false });
    }
    expect(await schedule(month(otherMonth), 'short')).toMatchObject({
      error: { code: 'validation.failed', fields: [{ path: 'reason' }] },
    });
    await scheduled(month(otherMonth));
    // Another admin was first: what this one saw is gone.
    expect(await schedule(month(otherMonth + 1))).toEqual(err({ code: 'settings.conflict' }));
    expect(rules.rows).toHaveLength(1);
  });

  it('cancels the last change before its start, each once and with its own code', async () => {
    const first = await scheduled(month(otherMonth, { startsNow: false, startsOn: day(10) }));
    const second = await scheduled(
      month(otherMonth + 1, { startsNow: false, startsOn: day(20), followsId: first }),
    );
    expect(await cancel(first)).toEqual(err({ code: 'settings.law-rule-followed' }));
    expect(await cancel('x')).toEqual(err({ code: 'settings.law-rule-not-found' }));
    expect(await cancel(second, '')).toMatchObject({ error: { code: 'validation.failed' } });
    codes = [`settings.law-rule.cancel ${first}`];
    expect(await cancel(second)).toMatchObject({ error: { code: 'second-factor.required' } });
    // The unit is rolled back by the real store; the fake is put back by hand.
    rules.rows = rules.rows.map((row) => ({ ...row, cancelled: null }));
    codes = [`settings.law-rule.cancel ${second}`];
    expect(await cancel(second)).toEqual(ok({ id: second }));
    expect(await cancel(second)).toEqual(err({ code: 'settings.conflict' }));
    expect(entries.at(-1)).toMatchObject({
      ...{ action: 'settings.law-rule.cancelled', targetId: second },
      before: { values: [otherMonth + 1] },
    });
    const [gone, kept] = (await view()).versions;
    expect(gone).toMatchObject({
      ...{ state: 'cancelled', cancellable: false },
      cancelled: { by: 'Sara', reason: REASON },
    });
    expect(kept).toMatchObject({ state: 'scheduled', cancellable: true, scheduledBy: 'Sara' });
    clock.set(rules.rows[0]!.startsAt);
    expect(await cancel(first)).toEqual(err({ code: 'settings.law-rule-started' }));
  });

  it('takes the same notice to cancel a longer retention as to shorten it', async () => {
    const short = await scheduled({ ...evidence(2000, day(32)), followsId: null });
    const long = await scheduled({ ...evidence(7305, day(72)), followsId: short });
    outbox.appended.length = 0;
    codes = [`settings.law-rule.cancel ${long}`];
    // Without a second admin nobody takes it back alone.
    secondAdmin = 'on';
    expect(await cancel(long)).toEqual(err({ code: 'tax.second-admin-no-step' }));
    secondAdmin = null;
    clock.set(rules.rows[1]!.startsAt.subtract({ hours: 719 }));
    expect(await cancel(long)).toEqual(err({ code: 'settings.law-rule-cancel-notice' }));
    expect((await view()).versions[0]).toMatchObject({ id: long, cancellable: false });
    expect(outbox.appended).toEqual([]);
    clock.set(rules.rows[1]!.startsAt.subtract({ hours: 721 }));
    expect(await cancel(long)).toEqual(ok({ id: long }));
    expect(outbox.appended).toMatchObject([
      { payload: { rule: 'tax-status-evidence', decision: 'cancelled' } },
    ]);
  });

  it('gives a change after a damaged one the longest notice of its rule', async () => {
    const at = T0.subtract({ hours: 1 });
    rules.rows.push({
      ...{ id: id(0x91), rule: 'invoice-limits', values: null, startsAt: at, followsId: null },
      ...{ reason: REASON, scheduledAt: at, scheduledBy: SARA, cancelled: null },
    });
    const values = { requiredMinor: 0, buyerDetailsMinor: 0 };
    const change = { rule: 'invoice-limits', values, startsNow: true, followsId: id(0x91) };
    expect(await preview(change)).toMatchObject({ value: { noticeHours: 72, tooEarly: true } });

    // Taking the repair back is possible at once, and the other admins hear of it.
    const starts = { startsNow: false, startsOn: day(5) };
    const repair = await scheduled({ ...change, ...starts });
    codes = [`settings.law-rule.cancel ${repair}`];
    secondAdmin = 'on';
    expect(await cancel(repair)).toEqual(err({ code: 'tax.second-admin-no-step' }));
    secondAdmin = null;
    outbox.appended.length = 0;
    expect(await cancel(repair)).toEqual(ok({ id: repair }));
    expect(outbox.appended).toMatchObject([
      { payload: { rule: 'invoice-limits', decision: 'cancelled' } },
    ]);
  });

  it('cancels a change that takes nothing away also while a second admin is required', async () => {
    const version = await scheduled(month(otherMonth, { startsNow: false, startsOn: day(3) }));
    secondAdmin = 'on';
    codes = [`settings.law-rule.cancel ${version}`];
    expect(await cancel(version)).toEqual(ok({ id: version }));
  });

  it('changes nothing while a second admin is required, or for anybody but an admin', async () => {
    secondAdmin = 'on';
    // What it would do is shown all the same: the change is proposed after that.
    expect(await preview(month(otherMonth))).toMatchObject({ ok: true });
    expect(await schedule(month(otherMonth))).toEqual(err({ code: 'tax.second-admin-no-step' }));
    secondAdmin = null;
    for (const useCase of [ViewLawRules, PreviewLawRuleChange, ScheduleLawRuleChange]) {
      expect(await new useCase(gate, deps).execute(actor('seller'), {})).toMatchObject({
        error: { code: 'access.denied' },
      });
    }
    expect(rules.rows).toEqual([]);
  });

  describe('while a second admin is required', () => {
    const SECOND = actor('admin', OMAR);
    const propose = (input: LawRuleProposeInput, by = ADMIN) =>
      new ProposeLawRuleChange(gate, deps).execute(by, { reason: REASON, ...input });
    const proposed = async (input: LawRuleProposeInput) => {
      const made = await propose(input);
      if (!made.ok) throw new Error(JSON.stringify(made.error));
      return made.value.id;
    };
    const approve = (proposalId: string, by = SECOND) =>
      new ApproveLawRuleProposal(gate, deps).execute(by, { proposalId });
    const withdraw = (proposalId: string, by = SECOND) =>
      new WithdrawLawRuleProposal(gate, deps).execute(by, { proposalId });
    const change = { ...month(otherMonth), kind: 'schedule' };

    beforeEach(() => {
      secondAdmin = 'on';
    });

    it('applies a change when another admin approves it with the code of that proposal', async () => {
      const waits = await proposed(change);
      expect(rules.rows).toEqual([]);
      expect(outbox.appended).toMatchObject([
        { payload: { rule: 'tax-year', decision: 'proposed' } },
      ]);
      const page = await view();
      expect(page.secondAdminRequired).toBe(true);
      // The proposer sees why they cannot approve it.
      expect(page.proposals).toMatchObject([
        {
          ...{ id: waits, rule: 'tax-year', proposedBy: 'Sara', stale: false },
          ...{ reason: REASON, blockedBy: 'tax.second-admin-required' },
          change: { kind: 'schedule', values: { startMonth: otherMonth }, startsOn: null },
        },
      ]);
      codes = [`settings.law-rule.approve ${waits}`];
      expect(await approve(waits, ADMIN)).toEqual(err({ code: 'tax.second-admin-required' }));
      codes = [`settings.law-rule.approve ${id(0x99)}`];
      expect(await approve(waits)).toMatchObject({ error: { code: 'second-factor.required' } });
      // The real store rolls the unit back; the fakes are put back by hand.
      rules.rows = [];
      proposals.rows = proposals.rows.map((row) => ({ ...row, state: 'open' }));
      entries.length = 0;
      clock.set(T0.add({ hours: 5 }));
      codes = [`settings.law-rule.approve ${waits}`];
      expect(await approve(waits)).toEqual(ok({ id: waits }));
      expect(rules.rows).toMatchObject([
        { startsAt: clock.now(), scheduledBy: OMAR, reason: REASON, followsId: null },
      ]);
      expect(entries).toMatchObject([
        {
          action: 'settings.law-rule.scheduled',
          after: {
            ...{ decision: 'second-admin', proposedBy: SARA, proposalId: waits },
            values: [otherMonth],
          },
        },
      ]);
      expect((await view()).proposals).toEqual([]);
      expect(await approve(waits)).toEqual(err({ code: 'settings.proposal-not-found' }));
    });

    it('counts two admins who have held the role long enough, and nobody when they are unknown', async () => {
      const waits = await proposed(change);
      codes = [`settings.law-rule.approve ${waits}`];
      for (const admins of [[OMAR], [SARA], []]) {
        settled = admins;
        expect(await approve(waits)).toEqual(err({ code: 'tax.second-admin-waiting' }));
      }
      settled = null;
      expect(await approve(waits)).toEqual(err({ code: 'access.unavailable' }));
      expect(rules.rows).toEqual([]);
      // Switched off meanwhile: one admin decides again.
      [settled, secondAdmin] = [[], null];
      expect(await approve(waits, ADMIN)).toEqual(ok({ id: waits }));
      expect(entries.at(-1)).toMatchObject({ after: { decision: 'single-admin' } });
    });

    it('keeps one proposal of a rule, which any admin withdraws', async () => {
      const waits = await proposed(change);
      const other = { ...month(otherMonth + 1), kind: 'schedule' };
      expect(await propose(other)).toEqual(err({ code: 'settings.law-rule-proposal-open' }));
      expect(await withdraw('x')).toEqual(err({ code: 'settings.proposal-not-found' }));
      expect(await withdraw(waits)).toEqual(ok({ id: waits }));
      expect(await withdraw(waits)).toEqual(err({ code: 'settings.proposal-not-found' }));
      expect(entries.map(({ action }) => action)).toEqual([
        'settings.law-rule-proposal.made',
        'settings.law-rule-proposal.withdrawn',
      ]);
      expect(JSON.stringify(entries)).not.toContain(REASON);
      expect((await propose(other)).ok).toBe(true);
      // One that cannot be read is shown, never approved, and does not block its rule for good.
      proposals.rows = proposals.rows.map((row) => ({ ...row, change: null as never }));
      const damaged = (await view()).proposals[0]!;
      expect(damaged).toMatchObject({ change: null, stale: true });
      codes = [`settings.law-rule.approve ${damaged.id}`];
      expect(await approve(damaged.id)).toEqual(err({ code: 'settings.conflict' }));
      expect((await withdraw(damaged.id)).ok).toBe(true);
    });

    it('counts the notice of a change from its approval', async () => {
      secondAdmin = null;
      const long = await scheduled(evidence(7305, day(32)));
      clock.set(T0.add({ hours: 24 * 40 }));
      secondAdmin = 'on';
      const shorter = { ...evidence(2000, day(72)), followsId: long, kind: 'schedule' };
      expect(await propose({ ...shorter, startsOn: day(60) })).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'startsOn', code: 'notice' }] },
      });
      const waits = await proposed(shorter);
      expect((await view()).proposals[0]).toMatchObject({ stale: false });
      clock.set(T0.add({ hours: 24 * 45 }));
      expect((await view()).proposals[0]).toMatchObject({ stale: true });
      codes = [`settings.law-rule.approve ${waits}`];
      expect(await approve(waits)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'startsOn', code: 'notice' }] },
      });
      expect(rules.rows).toHaveLength(1);
    });

    it('approves the cancellation of a change that gives something, and no other', async () => {
      secondAdmin = null;
      const short = await scheduled(evidence(2000, day(32)));
      const long = await scheduled({ ...evidence(7305, day(90)), followsId: short });
      const harmless = await scheduled(month(otherMonth, { startsNow: false, startsOn: day(3) }));
      secondAdmin = 'on';
      expect(await propose({ kind: 'cancel', versionId: harmless })).toEqual(
        err({ code: 'settings.conflict' }),
      );
      const needsSecond = new Map(
        (await view()).versions.map(({ id: version, cancelNeedsSecond }) => [
          version,
          cancelNeedsSecond,
        ]),
      );
      expect([needsSecond.get(harmless), needsSecond.get(long)]).toEqual([false, true]);
      const waits = await proposed({ kind: 'cancel', versionId: long });
      codes = [`settings.law-rule.approve ${waits}`];
      expect(await approve(waits)).toEqual(ok({ id: waits }));
      expect(rules.rows[1]).toMatchObject({ cancelled: { by: OMAR, reason: REASON } });
    });

    it('ends a legal hold with two admins, unless it was placed again meanwhile', async () => {
      const decide = (held: boolean, seq: number) => {
        codes = [`settings.law-rule.hold behaviour:${seq}:${held ? 'hold' : 'release'}`];
        return new DecideLawRuleHold(gate, deps).execute(ADMIN, {
          ...{ rule: 'behaviour', held, seq, reason: REASON },
        });
      };
      expect((await decide(true, 0)).ok).toBe(true);
      expect(await decide(false, 1)).toEqual(err({ code: 'tax.second-admin-no-step' }));
      const release = { kind: 'release', rule: 'behaviour', seq: 1 };
      expect(await propose({ ...release, seq: 0 })).toEqual(err({ code: 'settings.conflict' }));
      const waits = await proposed(release);
      codes = [`settings.law-rule.approve ${waits}`];
      expect(await approve(waits)).toEqual(ok({ id: waits }));
      expect(rules.holds.at(-1)).toMatchObject({ held: false, seq: 2, decidedBy: OMAR });

      // The end was put back by one admin: what was proposed before that is out of date.
      const again = await propose(release);
      expect(again).toEqual(err({ code: 'settings.conflict' }));
      expect((await decide(true, 2)).ok).toBe(true);
      const late = await proposed({ ...release, seq: 3 });
      secondAdmin = null;
      expect((await decide(false, 3)).ok).toBe(true);
      expect((await view()).proposals).toMatchObject([{ id: late, stale: true }]);
      codes = [`settings.law-rule.approve ${late}`];
      expect(await approve(late)).toEqual(err({ code: 'settings.conflict' }));
    });

    it('refuses bad input, a proposal nobody asks for, and anybody but an admin', async () => {
      for (const [input, path] of [
        [{ kind: 'delete' }, 'kind'],
        [{ ...change, reason: 'short' }, 'reason'],
        [{ ...change, values: { startMonth: 13 } }, 'values.startMonth'],
        [{ kind: 'release', rule: 'tax-year', seq: 1 }, 'rule'],
      ] as const) {
        expect(await propose(input)).toMatchObject({
          error: { code: 'validation.failed', fields: [{ path }] },
        });
      }
      expect(await propose({ kind: 'cancel', versionId: 'x' })).toEqual(
        err({ code: 'settings.law-rule-not-found' }),
      );
      for (const useCase of [
        ProposeLawRuleChange,
        ApproveLawRuleProposal,
        WithdrawLawRuleProposal,
      ]) {
        expect(await new useCase(gate, deps).execute(actor('seller'), {})).toMatchObject({
          error: { code: 'access.denied' },
        });
      }
      secondAdmin = null;
      expect(await propose(change)).toEqual(err({ code: 'settings.conflict' }));
      expect(proposals.rows).toEqual([]);
    });
  });

  it('answers a refusal of the database as a conflict, and any other fault as unavailable', async () => {
    for (const [state, answer] of [
      ['23001', 'settings.conflict'],
      ['23505', 'settings.conflict'],
      ['57014', 'access.unavailable'],
    ] as const) {
      rules.refuses = state;
      expect(await schedule(month(otherMonth))).toEqual(err({ code: answer }));
    }
  });

  it('tells the modules the rule in force, and never guesses one', async () => {
    const system = testCallContext(market, 'system', 'law-rules-job-0001');
    const read = async (context: CallContext) => facade().lawRule(context, 'tax-year');
    const first = starting['tax-year'];
    for (const context of [ADMIN, actor('seller'), system]) {
      expect(await read(context)).toEqual(
        ok(first === null ? null : { values: first, versionId: null }),
      );
    }
    const version = await scheduled(month(otherMonth));
    expect(await read(system)).toEqual(
      ok({ values: { startMonth: otherMonth }, versionId: version }),
    );
    rules.rows = rules.rows.map((row) => ({ ...row, values: null }));
    expect(await read(system)).toEqual(err({ code: 'access.unavailable' }));
    expect((await ruleOf('tax-year')).inForce).toMatchObject({ values: null, unreadable: true });
    rules.down = true;
    expect(await read(system)).toEqual(err({ code: 'access.unavailable' }));
  });

  it('tells an admin`s report what a rule said since the beginning, and no change to come', async () => {
    const read = (context: CallContext = ADMIN) =>
      facade().lawRuleTimeline(context, 'own-tax-costs');
    const first = { values: starting['own-tax-costs'], since: null };
    expect(await read()).toEqual(ok([first]));
    const values = { courierInvoices: 'not-claimed', cardFees: 'claimed' };
    const change = { rule: 'own-tax-costs', values, startsNow: true, followsId: null };
    const made = await scheduled(change);
    const back = { ...change, values: { ...values, cardFees: 'not-claimed' }, followsId: made };
    await scheduled({ ...back, startsNow: false, startsOn: day(5) });
    // Another rule's change is not this one's.
    await scheduled(month(otherMonth));
    const answer = await read();
    expect(answer).toEqual(ok([first, { values, since: T0 }]));
    expect(JSON.stringify(answer)).not.toContain(REASON);
    for (const other of [
      actor('seller'),
      testCallContext(market, 'system', 'law-rules-job-0002'),
    ]) {
      expect(await read(other)).toEqual(err({ code: 'access.unavailable' }));
    }
    // One damaged version of the past: no part of it is told.
    rules.rows = rules.rows.map((row) => (row.id === made ? { ...row, values: null } : row));
    expect(await read()).toEqual(err({ code: 'access.unavailable' }));
  });

  describe('retention periods', () => {
    const system = testCallContext(market, 'system', 'law-rules-job-0001');
    const periods = () =>
      new SettingsRetentionPeriods({
        toDelete: new ReadRetentionRule(gate, deps),
        inForce: new ReadLawRule(gate, deps),
        inForceSystem: new ReadLawRuleSystem(gate, deps),
      });
    const signIns = (days: number, startsOn: string | null): LawRuleChangeInput => ({
      ...{ rule: 'sign-in-records', values: { days }, followsId: null },
      ...(startsOn === null ? { startsNow: true } : { startsNow: false, startsOn }),
    });
    const kept = starting['sign-in-records']!.days;
    const decide = (held: boolean, seq: number, more: object = {}) =>
      new DecideLawRuleHold(gate, deps).execute(ADMIN, {
        ...{ rule: 'sign-in-records', held, seq, reason: REASON, ...more },
      });
    const coded = (way: 'hold' | 'release', seq: number) => {
      codes = [`settings.law-rule.hold sign-in-records:${seq}:${way}`];
      return decide(way === 'hold', seq);
    };

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('gives every shorter period 30 days, and a longer one none', () => {
      for (const rule of RETENTION_RULE_NAMES) {
        const { noticeHours } = LAW_RULES[rule];
        const fields = LAW_RULES[rule].fields.filter((field) => 'min' in field);
        expect(fields).toHaveLength(LAW_RULES[rule].fields.length);
        const at = (pick: 'min' | 'max') =>
          Object.fromEntries(fields.map((field) => [field.name, field[pick]]));
        expect(noticeHours(at('min'), at('max'))).toBe(0);
        expect(noticeHours(null, at('max'))).toBe(LONG_NOTICE_HOURS);
        for (const { name, min } of fields) {
          expect(noticeHours(at('max'), { ...at('max'), [name]: min })).toBe(LONG_NOTICE_HOURS);
        }
      }
    });

    it('counts what a shorter period deletes on its first day, and says when it cannot', async () => {
      const asked: unknown[] = [];
      let answer: () => Promise<number | null> = () => Promise.resolve(12);
      counters.register('sign-in-records', (_context, change, limit) => {
        asked.push({ ...change, at: change.at.toString(), limit });
        return answer();
      });
      const deletes = async (input: LawRuleChangeInput) => {
        const shown = await preview(input);
        return shown.ok ? shown.value.deletes : shown.error;
      };
      const shorter = signIns(kept - 1, day(40));
      expect(await deletes(shorter)).toEqual({ count: 12, more: false });
      const at = startOfDay(day(40), timeZone)!.toString();
      const change = { before: { days: kept }, after: { days: kept - 1 }, at, limit: 10_001 };
      expect(asked).toEqual([change]);
      answer = () => Promise.resolve(10_001);
      expect(await deletes(shorter)).toEqual({ count: 10_000, more: true });
      answer = () => Promise.reject(new Error('store down'));
      expect(await deletes(shorter)).toEqual({ count: null, more: false });
      answer = () => new Promise(() => undefined);
      jest.useFakeTimers();
      const late = deletes(shorter);
      await jest.advanceTimersByTimeAsync(3_000);
      expect(await late).toEqual({ count: null, more: false });
      jest.useRealTimers();
      // Longer deletes nothing; a mark keeps its own end; no counter is "not known".
      expect(await deletes(signIns(kept + 1, null))).toBeNull();
      expect(await deletes({ ...shorter, rule: 'email-mark', values: { days: 100 } })).toBeNull();
      expect(
        await deletes({ ...shorter, rule: 'unverified-accounts', values: { days: 1 } }),
      ).toEqual({ count: null, more: false });
      // On hold nothing was deleted meanwhile: everything older counts.
      expect((await coded('hold', 0)).ok).toBe(true);
      answer = () => Promise.resolve(3);
      // The slow count of before is still under way: a second one is not started beside it.
      expect(await deletes(shorter)).toEqual({ count: null, more: false });
      counters.running.clear();
      await deletes(shorter);
      expect(asked.at(-1)).toEqual({ ...change, before: null });
      // A hold that ends before the start: the clean-up has caught up by then.
      expect((await coded('release', 1)).ok).toBe(true);
      await deletes(shorter);
      expect(asked.at(-1)).toEqual(change);
    });

    it('stops deleting at once, and starts again 30 days after the end is decided', async () => {
      const deleteBy = () => periods().toDeleteBy(system, 'sign-in-records');
      expect(await deleteBy()).toEqual({ days: kept });
      const none = await ruleOf('sign-in-records');
      expect(none.hold).toEqual({ held: false, until: null, seq: 0 });
      expect((await ruleOf('tax-year')).hold).toBeNull();

      expect(await coded('hold', 0)).toMatchObject({ value: { effectiveAt: T0 } });
      expect(await deleteBy()).toBeNull();
      expect(await periods().mustKeep(system, 'sign-in-records')).toBe(true);
      expect(await periods().mustKeep(system, 'behaviour')).toBe(false);
      // Reads and stored ends go on with the period.
      expect(await periods().inForce(system, 'sign-in-records')).toEqual(ok({ days: kept }));
      expect((await ruleOf('sign-in-records')).hold).toEqual({ held: true, until: null, seq: 1 });
      const told = [{ payload: { rule: 'sign-in-records', decision: 'hold-placed' } }];
      expect(outbox.appended).toMatchObject(told);

      const until = T0.add({ hours: LONG_NOTICE_HOURS });
      expect(await coded('release', 1)).toMatchObject({ value: { effectiveAt: until } });
      expect((await ruleOf('sign-in-records')).hold).toEqual({ held: true, until, seq: 2 });
      expect(outbox.appended).toMatchObject([
        ...told,
        { payload: { rule: 'sign-in-records', decision: 'hold-ended' } },
      ]);
      clock.set(until.subtract({ seconds: 1 }));
      expect(await deleteBy()).toBeNull();
      clock.set(until);
      expect(await deleteBy()).toEqual({ days: kept });
      expect(await periods().mustKeep(system, 'sign-in-records')).toBe(false);
      expect((await ruleOf('sign-in-records')).hold).toEqual({ held: false, until: null, seq: 2 });
      expect((await view()).holds).toMatchObject([
        { held: false, decidedBy: 'Sara', reason: REASON },
        { held: true, effectiveAt: T0 },
      ]);
      expect(entries).toMatchObject([
        {
          action: 'settings.law-rule-hold.decided',
          before: { held: false },
          after: { held: true },
        },
        {
          action: 'settings.law-rule-hold.decided',
          before: { held: true },
          after: { held: false },
        },
      ]);
      expect(JSON.stringify(entries)).not.toContain(REASON);
    });

    it('holds a rule the Market has no period for, which a clean-up alone cannot tell', async () => {
      const none = { ...starting, 'tax-status-evidence': null };
      deps = { ...deps, marketOf: () => ({ starting: none, currency, timeZone }) };
      const asked = async () => [
        await periods().toDeleteBy(system, 'tax-status-evidence'),
        await periods().mustKeep(system, 'tax-status-evidence'),
      ];
      expect(await asked()).toEqual([null, false]);
      codes = ['settings.law-rule.hold tax-status-evidence:0:hold'];
      expect((await decide(true, 0, { rule: 'tax-status-evidence' })).ok).toBe(true);
      expect(await asked()).toEqual([null, true]);
    });

    it('takes a hold decision only with its own code, and only on what the admin saw', async () => {
      for (const [more, path] of [
        [{ rule: 'tax-year' }, 'rule'],
        [{ held: 'true' }, 'held'],
        [{ seq: -1 }, 'seq'],
        [{ seq: undefined }, 'seq'],
        [{ reason: 'short' }, 'reason'],
        [{ held: false }, 'held'],
      ] as const) {
        expect(await decide(true, 0, more)).toMatchObject({
          error: { code: 'validation.failed', fields: [{ path }] },
        });
      }
      codes = ['settings.law-rule.hold sign-in-records:0:release'];
      expect(await decide(true, 0)).toMatchObject({ error: { code: 'second-factor.required' } });
      // The unit is rolled back by the real store; the fake is put back by hand.
      rules.holds = [];
      expect((await coded('hold', 0)).ok).toBe(true);
      expect(await coded('hold', 0)).toEqual(err({ code: 'settings.conflict' }));
      expect(await decide(true, 1)).toMatchObject({ error: { code: 'validation.failed' } });
      // While a second admin is required, a hold may be placed and not ended.
      secondAdmin = 'on';
      expect(await coded('release', 1)).toEqual(err({ code: 'tax.second-admin-no-step' }));
      expect((await new DecideLawRuleHold(gate, deps).execute(actor('seller'), {})).ok).toBe(false);
      codes = ['settings.law-rule.hold behaviour:0:hold'];
      expect((await decide(true, 0, { rule: 'behaviour' })).ok).toBe(true);
    });

    it('deletes nothing by a rule or a hold that cannot be read', async () => {
      const both = async () => [
        await periods().toDeleteBy(system, 'sign-in-records'),
        await periods().inForce(system, 'sign-in-records'),
        await periods().mustKeep(system, 'sign-in-records'),
      ];
      const refused = err({ code: 'access.unavailable' });
      await scheduled(signIns(kept + 1, null));
      expect(await both()).toEqual([{ days: kept + 1 }, ok({ days: kept + 1 }), false]);
      rules.rows = rules.rows.map((row) => ({ ...row, values: null }));
      expect(await both()).toEqual([null, refused, true]);
      rules.down = true;
      expect(await both()).toEqual([null, refused, true]);
      // What to delete is for jobs only.
      expect(await periods().toDeleteBy(ADMIN, 'sign-in-records')).toBeNull();
    });
  });
});

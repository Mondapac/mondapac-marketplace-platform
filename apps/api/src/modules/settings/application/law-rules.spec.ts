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
import {
  LAW_RULE_NAMES,
  lawRuleValues,
  type LawRule,
  type LawRuleVersion,
} from '../domain/law-rules';
import { SettingsFacadeImplementation } from '../presentation/settings.facade';
import { lawRuleMarketOf } from '../infrastructure/law-rule-market';
import type { LawRuleChangeInput, LawRuleDependencies } from './law-rules';
import type { LawRuleRepository } from './ports/law-rule.repository';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import { CancelLawRuleChange } from './use-cases/cancel-law-rule-change.use-case';
import { PreviewLawRuleChange } from './use-cases/preview-law-rule-change.use-case';
import { ReadLawRuleSystem } from './use-cases/read-law-rule-system.use-case';
import { ReadLawRule } from './use-cases/read-law-rule.use-case';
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
const [SARA, SESSION] = [id<'Account'>(1), id<'Session'>(0x61)];

class MemoryRules implements LawRuleRepository {
  rows: LawRuleVersion[] = [];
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
}

describe.each(TEST_MARKETS)('the law and tax rules in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { starting, currency, timeZone } = lawRuleMarketOf(markets, market.marketId);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        ...{ population, accountId: SARA, sessionId: SESSION },
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      'law-rules-abcd',
    );
  const ADMIN = actor('admin');
  const day = (days: number) =>
    T0.toZonedDateTimeISO(timeZone).toPlainDate().add({ days }).toString();

  let rules: MemoryRules;
  let clock: FixedClock;
  let entries: AuditEntry[];
  let codes: string[];
  let locked: string[];
  let secondAdmin: string | null;
  let outbox: RecordingOutbox;
  let deps: LawRuleDependencies;

  beforeEach(() => {
    rules = new MemoryRules();
    clock = new FixedClock(T0);
    [entries, codes, locked, secondAdmin] = [[], [], [], null];
    outbox = new RecordingOutbox();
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
      names: { namesOf: () => Promise.resolve(new Map([[SARA, 'Sara']])) },
      outbox,
      ids: new SequenceIdGenerator(clock),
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
    expect(await preview(month(otherMonth))).toEqual(err({ code: 'tax.second-admin-no-step' }));
    expect(await schedule(month(otherMonth))).toEqual(err({ code: 'tax.second-admin-no-step' }));
    secondAdmin = null;
    for (const useCase of [ViewLawRules, PreviewLawRuleChange, ScheduleLawRuleChange]) {
      expect(await new useCase(gate, deps).execute(actor('seller'), {})).toMatchObject({
        error: { code: 'access.denied' },
      });
    }
    expect(rules.rows).toEqual([]);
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
});

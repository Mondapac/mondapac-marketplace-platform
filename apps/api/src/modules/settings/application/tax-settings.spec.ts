import { inspect } from 'node:util';
import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { LawRuleVersion } from '../domain/law-rules';
import type { LawRuleRepository } from './ports/law-rule.repository';
import type {
  AuditActionDefinition,
  AuditEntry,
  CallContext,
  Id,
  MarketContext,
} from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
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
import { SETTINGS_AUDIT_ACTIONS } from '../domain/audit';
import { SettingsFacadeImplementation } from '../presentation/settings.facade';
import type {
  MarketSettingChange,
  MarketSettingRepository,
} from './ports/market-setting.repository';
import type {
  TaxSettingProposal,
  TaxSettingProposalRepository,
} from './ports/tax-setting-proposal.repository';
import type { TaxSettingsDependencies } from './tax-settings';
import { ApproveTaxProposal } from './use-cases/approve-tax-proposal.use-case';
import { ChangeTaxSettings } from './use-cases/change-tax-settings.use-case';
import { ProposeTaxSetting } from './use-cases/propose-tax-setting.use-case';
import { ReadTaxDifferenceDays } from './use-cases/read-tax-difference-days.use-case';
import { ReadTaxDifferenceDaysSystem } from './use-cases/read-tax-difference-days-system.use-case';
import { ReadTaxSecondAdmin } from './use-cases/read-tax-second-admin.use-case';
import { ViewTaxSettings } from './use-cases/view-tax-settings.use-case';
import { WithdrawTaxProposal } from './use-cases/withdraw-tax-proposal.use-case';

// The Tax settings page (ADR-0073 decisions 6.2 and 10; tax section PR 1.1) on both Market fixtures:
// the plain settings, a control's proposal and its approval with the code of exactly that proposal,
// the second admin in both directions, and what the other modules read.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-26T09:00:00Z');
const REASON = 'Agreed with the tax adviser.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [SARA, TOM, NEW] = [id<'Account'>(1), id<'Account'>(2), id<'Account'>(3)];
const SESSION = id<'Session'>(0x61);

/** The settings and their history in memory; only what the page uses. */
class MemorySettings {
  readonly rows = new Map<string, MarketSettingChange>();
  readonly history: MarketSettingChange[] = [];
  readonly locked: string[] = [];
  down = false;
  #record = (change: MarketSettingChange) => ({
    ...{ code: change.code, value: change.value, version: change.version },
    ...{ updatedAt: change.changedAt, updatedBy: change.changedBy },
  });
  list() {
    if (this.down) return Promise.reject(new Error('store down'));
    return Promise.resolve([...this.rows.values()].map(this.#record));
  }
  find(_market: MarketContext, code: string) {
    if (this.down) return Promise.reject(new Error('store down'));
    const row = this.rows.get(code);
    return Promise.resolve(row === undefined ? null : this.#record(row));
  }
  apply(_market: MarketContext, change: MarketSettingChange) {
    if ((this.rows.get(change.code)?.version ?? 0) !== change.version - 1) {
      return Promise.resolve(false);
    }
    this.rows.set(change.code, change);
    this.history.push(change);
    return Promise.resolve(true);
  }
  lockPage(_market: MarketContext, page: string) {
    this.locked.push(page);
    return Promise.resolve();
  }
}

class MemoryProposals implements TaxSettingProposalRepository {
  readonly rows = new Map<string, TaxSettingProposal & { state: string }>();
  open() {
    return Promise.resolve([...this.rows.values()].filter(({ state }) => state === 'open'));
  }
  add(_market: MarketContext, proposal: TaxSettingProposal) {
    this.rows.set(proposal.id, { ...proposal, state: 'open' });
    return Promise.resolve();
  }
  close(_market: MarketContext, key: Id<'TaxSettingProposal'>, end: { readonly state: string }) {
    const row = this.rows.get(key);
    if (row?.state !== 'open') return Promise.resolve(false);
    row.state = end.state;
    return Promise.resolve(true);
  }
}

describe.each(TEST_MARKETS)('the Tax settings page in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const currency = config.defaultCurrency;
  const configured = `${currency}:${config.tax!.sellerThresholdMinor}`;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const by = (accountId: Id<'Account'>, population: 'admin' | 'seller' = 'admin') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: SESSION,
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      'tax-settings-abcd',
    );

  let store: MemorySettings;
  let proposals: MemoryProposals;
  let entries: AuditEntry[];
  let codes: string[];
  let admins: readonly Id<'Account'>[] | null;
  let deps: TaxSettingsDependencies;
  let taxYear: LawRuleVersion | null;

  beforeEach(() => {
    store = new MemorySettings();
    proposals = new MemoryProposals();
    entries = [];
    codes = [];
    admins = [SARA, TOM];
    taxYear = null;
    const clock = new FixedClock(T0);
    const unitOfWork = new FakeUnitOfWork();
    deps = {
      settings: {
        unitOfWork,
        settings: store as unknown as MarketSettingRepository,
        audit: {
          record: (_context, entry) => {
            entries.push(entry);
            return Promise.resolve();
          },
        },
        review: new RecordingReview(),
        clock,
        stepUp: {
          consume: (_context, actionKey, subject) => {
            const at = codes.indexOf(`${actionKey} ${subject}`);
            if (at < 0) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
            codes.splice(at, 1);
            return Promise.resolve(ok({ sessionId: SESSION, verifiedAt: T0 }));
          },
        },
      },
      proposals,
      secondAdmins: {
        settled: () => {
          // identity opens a unit of its own, and units do not nest.
          if (unitOfWork.open > 0) throw new Error('asked inside a unit');
          return Promise.resolve(admins);
        },
      },
      names: { namesOf: () => Promise.resolve(new Map([[SARA, 'Sara']])) },
      ids: new SequenceIdGenerator(clock),
      factsOf: () => ({
        currency,
        yearStartMonth: config.tax!.yearStartMonth!,
        sellerThresholdMinor: config.tax!.sellerThresholdMinor!,
      }),
      rules: { inForce: () => Promise.resolve(taxYear) } as unknown as LawRuleRepository,
    };
  });

  const view = async (context = by(SARA)) => {
    const read = await new ViewTaxSettings(gate, deps).execute(context, {});
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  const valueOf = async (setting: string) =>
    (await view()).settings.find((row) => row.code === setting)?.value;
  const change = (changes: readonly object[], context = by(SARA)) =>
    new ChangeTaxSettings(gate, deps).execute(context, { changes, note: REASON });
  const propose = (input: object, context: CallContext = by(SARA)) =>
    new ProposeTaxSetting(gate, deps).execute(context, {
      expectedVersion: 0,
      reason: REASON,
      ...input,
    });
  const proposed = async (input: object, context?: CallContext) => {
    const made = await propose(input, context);
    if (!made.ok) throw new Error(made.error.code);
    return made.value;
  };
  /** Approves with a fresh code for `subject`. */
  const approve = (
    proposal: { readonly id: string; readonly subject: string },
    context: CallContext = by(SARA),
  ) => {
    codes.push(`settings.tax-control.change ${proposal.subject}`);
    return new ApproveTaxProposal(gate, deps).execute(context, { proposalId: proposal.id });
  };
  const turnOn = async () => {
    expect(await approve(await proposed({ code: 'tax-second-admin', value: 'on' }))).toMatchObject({
      ok: true,
    });
  };
  const facade = () =>
    Reflect.construct(SettingsFacadeImplementation, [
      ...Array<undefined>(SettingsFacadeImplementation.length - 1),
      {
        days: new ReadTaxDifferenceDays(gate, deps),
        daysSystem: new ReadTaxDifferenceDaysSystem(gate, deps),
        secondAdmin: new ReadTaxSecondAdmin(gate, deps),
      },
    ]) as SettingsFacadeImplementation;

  it('starts from the Market`s configuration, one admin and 14 days', async () => {
    const page = await view();
    expect(Object.fromEntries(page.settings.map((row) => [row.code, row.value]))).toEqual({
      'tax-seller-threshold': configured,
      'tax-seller-warning-percent': '80',
      'tax-report-period': 'quarter',
      'tax-difference-days': '14',
      'tax-second-admin': 'off',
    });
    expect(page).toMatchObject({
      proposals: [],
      secondAdmins: 2,
      facts: {
        currency,
        yearStartMonth: config.tax!.yearStartMonth,
      },
    });
  });

  it('shows the tax year of the rule in force, and none for a damaged one', async () => {
    taxYear = { values: { startMonth: 4 } } as unknown as LawRuleVersion;
    expect((await view()).facts.yearStartMonth).toBe(4);
    taxYear = { values: null } as unknown as LawRuleVersion;
    expect((await view()).facts.yearStartMonth).toBeNull();
  });

  it('saves the plain settings together, and only in the Market`s currency', async () => {
    expect(
      await change([
        { code: 'tax-seller-threshold', value: `${currency}:9000000`, expectedVersion: 0 },
        { code: 'tax-seller-warning-percent', value: '75', expectedVersion: 0 },
        { code: 'tax-report-period', value: 'month', expectedVersion: 0 },
      ]),
    ).toMatchObject({ ok: true });
    expect(store.locked).toEqual(['tax']);
    expect(await valueOf('tax-seller-threshold')).toBe(`${currency}:9000000`);
    expect(await valueOf('tax-report-period')).toBe('month');
    for (const [setting, value] of [
      ['tax-seller-threshold', 'EUR:1'],
      ['tax-seller-warning-percent', '49'],
      ['tax-report-period', 'year'],
      // The controls are not saved here: they need a proposal and a code.
      ['tax-second-admin', 'on'],
      ['tax-difference-days', '7'],
    ]) {
      const refused = await change([{ code: setting, value, expectedVersion: 1 }]);
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
    }
    expect(store.rows.has('tax-second-admin')).toBe(false);
  });

  it('changes a control only with the code of exactly its proposal', async () => {
    const proposal = await proposed({ code: 'tax-difference-days', value: '21' });
    expect(proposal.subject).toBe(`${proposal.id}:0`);
    expect(await valueOf('tax-difference-days')).toBe('14');
    expect((await view()).proposals).toMatchObject([
      { id: proposal.id, value: '21', reason: REASON, proposedBy: 'Sara', blockedBy: null },
    ]);
    const other = await approve({ id: proposal.id, subject: `${proposal.id}:1` });
    expect(other).toMatchObject({ error: { code: 'second-factor.required' } });
    // The unit is rolled back by the real store; the fakes are put back by hand.
    store.rows.clear();
    store.history.length = 0;
    proposals.rows.get(proposal.id)!.state = 'open';

    expect(await approve(proposal)).toEqual(ok({ id: proposal.id }));
    expect(await valueOf('tax-difference-days')).toBe('21');
    expect(store.history).toMatchObject([{ previousValue: null, value: '21', note: REASON }]);
    expect(await approve(proposal)).toEqual(err({ code: 'settings.proposal-not-found' }));
    expect(entries.at(-1)).toMatchObject({
      action: 'settings.tax-setting.applied',
      targetId: proposal.id,
      before: { differenceDays: 14, settingVersion: 0 },
      after: {
        differenceDays: 21,
        settingVersion: 1,
        proposedBy: SARA,
        decision: 'single-admin',
        reasonGiven: true,
        stepUpSessionId: SESSION,
      },
    });
  });

  it('refuses bad input, a passed version and the value in force', async () => {
    for (const [input, path] of [
      [{ code: 'tax-difference-days', value: '31' }, 'value'],
      [{ code: 'tax-difference-days', value: '14' }, 'value'],
      [{ code: 'tax-report-period', value: 'month' }, 'code'],
      [{ code: 'tax-second-admin', value: 'on', reason: '  ' }, 'reason'],
      [{ code: 'tax-second-admin', value: 'on', reason: 'x'.repeat(501) }, 'reason'],
      [{ code: 'tax-second-admin', value: 'on', expectedVersion: '0' }, 'expectedVersion'],
    ] as const) {
      expect(await propose(input)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path }] },
      });
    }
    expect(await propose({ code: 'tax-second-admin', value: 'on', expectedVersion: 3 })).toEqual(
      err({ code: 'settings.conflict' }),
    );
    expect(proposals.rows.size).toBe(0);
  });

  it('keeps one open proposal of a control, and one admin withdraws it', async () => {
    const first = await proposed({ code: 'tax-difference-days', value: '7' });
    const second = await proposed({ code: 'tax-difference-days', value: '10' }, by(TOM));
    expect(await approve(first)).toEqual(err({ code: 'settings.proposal-not-found' }));
    const withdraw = (proposalId: unknown) =>
      new WithdrawTaxProposal(gate, deps).execute(by(SARA), { proposalId });
    expect(await withdraw(second.id)).toEqual(ok({ id: second.id }));
    expect(await withdraw(second.id)).toEqual(err({ code: 'settings.proposal-not-found' }));
    expect(await withdraw('nothing')).toEqual(err({ code: 'settings.proposal-not-found' }));
    expect((await view()).proposals).toEqual([]);
  });

  it('cannot be turned on before two admins count', async () => {
    const proposal = await proposed({ code: 'tax-second-admin', value: 'on' });
    admins = [SARA];
    expect((await view()).proposals).toMatchObject([{ blockedBy: 'tax.second-admin-missing' }]);
    expect(await approve(proposal)).toEqual(err({ code: 'tax.second-admin-missing' }));
    admins = null;
    expect(await approve(proposal)).toEqual(err({ code: 'access.unavailable' }));
    expect(await valueOf('tax-second-admin')).toBe('off');
  });

  it('needs the second admin to turn it off, and for every other control while it is on', async () => {
    await turnOn();
    const off = await proposed({ code: 'tax-second-admin', value: 'off', expectedVersion: 1 });
    expect((await view()).proposals).toMatchObject([{ blockedBy: 'tax.second-admin-required' }]);
    expect(await approve(off)).toEqual(err({ code: 'tax.second-admin-required' }));
    // An admin made a moment ago does not count yet.
    expect(await approve(off, by(NEW))).toEqual(err({ code: 'tax.second-admin-waiting' }));
    const days = await proposed({ code: 'tax-difference-days', value: '3' });
    expect(await approve(days)).toEqual(err({ code: 'tax.second-admin-required' }));
    expect(await approve(days, by(TOM))).toMatchObject({ ok: true });
    expect(await approve(off, by(TOM))).toMatchObject({ ok: true });
    expect(entries.at(-1)?.after).toMatchObject({ decision: 'second-admin', proposedBy: SARA });
    expect(await valueOf('tax-second-admin')).toBe('off');
  });

  it('refuses the approval when the setting changed after the proposal', async () => {
    const stale = await proposed({ code: 'tax-difference-days', value: '3' });
    store.rows.set('tax-difference-days', {
      ...{ code: 'tax-difference-days', value: '20', previousValue: null, version: 1 },
      ...{ changedAt: T0, changedBy: TOM, note: REASON },
    });
    expect((await view()).proposals).toMatchObject([{ stale: true }]);
    expect(await approve(stale)).toEqual(err({ code: 'settings.conflict' }));
  });

  it('tells the other modules the rule, and the safe values when it cannot be read', async () => {
    const tax = facade();
    const system = testCallContext(market, 'system', 'tax-settings-job');
    expect(await tax.taxDifferenceDays(by(SARA))).toBe(14);
    expect(await tax.taxDifferenceDays(system)).toBe(14);
    expect(await tax.taxSecondAdmin(by(SARA))).toEqual({ required: false, admins: [] });
    await turnOn();
    expect(await tax.taxSecondAdmin(by(SARA))).toEqual({ required: true, admins: [SARA, TOM] });
    admins = null;
    expect(await tax.taxSecondAdmin(by(SARA))).toEqual({ required: true, admins: [] });
    // Nobody but an admin asks.
    expect(await tax.taxSecondAdmin(by(SARA, 'seller'))).toEqual({ required: true, admins: [] });
    store.down = true;
    expect(await tax.taxDifferenceDays(by(SARA))).toBe(0);
    expect(await tax.taxDifferenceDays(system)).toBe(0);
    expect(await tax.taxSecondAdmin(by(SARA))).toEqual({ required: true, admins: [] });
  });

  it('is for an admin, and audits only what the catalogue takes', async () => {
    const seller = by(SARA, 'seller');
    expect((await new ViewTaxSettings(gate, deps).execute(seller, {})).ok).toBe(false);
    expect((await propose({ code: 'tax-second-admin', value: 'on' }, seller)).ok).toBe(false);
    await turnOn();
    const again = await proposed({ code: 'tax-difference-days', value: '3' });
    await new WithdrawTaxProposal(gate, deps).execute(by(SARA), { proposalId: again.id });
    await change([{ code: 'tax-seller-threshold', value: 'none', expectedVersion: 0 }]);
    expect(entries.length).toBe(5);
    for (const entry of entries) {
      const action = (SETTINGS_AUDIT_ACTIONS as readonly AuditActionDefinition[]).find(
        (candidate) => candidate.action === entry.action,
      )!;
      for (const side of ['before', 'after'] as const) {
        const fields = action[side];
        if (fields === null) continue;
        const encoded = encodeAuditFields(fields, entry[side], {
          isKnownPermissionKey: () => false,
        });
        expect(encoded).toMatchObject({ ok: true });
      }
      expect(inspect(entry, { depth: null })).not.toContain(REASON);
    }
  });
});

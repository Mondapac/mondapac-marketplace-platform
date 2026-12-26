import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import { TaxSettingApplied, TaxSettingProposed, TaxSettingWithdrawn } from '../domain/audit';
import {
  acceptedValue,
  findDefinition,
  TAX_CONTROL_CODES,
  TAX_DIFFERENCE_DAYS_CODE,
  TAX_PAGE_CODES,
  TAX_SECOND_ADMIN_CODE,
  TAX_SELLER_THRESHOLD_CODE,
  targetOf,
  targetValue,
} from '../domain/definitions';
import {
  secondAdminIssue,
  secondAdminRequired,
  taxProposalSubject,
  valueInForce,
  type TaxSecondAdminIssue,
  type TaxSecondAdminRule,
} from '../domain/tax-control';
import { SETTINGS_TAX_CONTROL_STEP_UP } from '../contracts/step-up';
import type { AdminNames } from './ports/admin-names';
import type { LawRuleRepository } from './ports/law-rule.repository';
import type { MarketSettingRecord } from './ports/market-setting.repository';
import type { SecondAdmins } from './ports/second-admins';
import type {
  TaxSettingProposal,
  TaxSettingProposalRepository,
} from './ports/tax-setting-proposal.repository';
import type { SettingsDependencies } from './settings-dependencies';
import {
  adminAccountId,
  stepUpFailure,
  viewSettings,
  type DefaultOf,
  type SettingsFailure,
  type SettingView,
} from './settings-flow';

// The Tax settings page (ADR-0073 decisions 6.2 and 10; tax section PR 1.1). The threshold, the
// percentage and the report period save like any setting. The two tax controls change in steps: a
// stored proposal with a reason, then its approval with a two-step code given for that proposal. While
// "second admin required" is on, somebody else than the proposer approves.

/** What the page shows from the Market's configuration; null where the Market has none. */
export interface TaxMarketFacts {
  readonly currency: string;
  /** Where the law and tax rule `tax-year` starts from. */
  readonly yearStartMonth: number | null;
  readonly sellerThresholdMinor: number | null;
}

export interface TaxSettingsDependencies {
  readonly settings: SettingsDependencies;
  readonly proposals: TaxSettingProposalRepository;
  readonly secondAdmins: SecondAdmins;
  readonly names: AdminNames;
  readonly ids: IdGenerator;
  /** The law and tax rules: the page shows the tax year in force. */
  readonly rules: LawRuleRepository;
  readonly factsOf: (context: CallContext) => TaxMarketFacts;
}

export type TaxSettingFailure =
  | SettingsFailure
  | { readonly code: TaxSecondAdminIssue }
  /** Fewer than two admins count, so the second one could not approve anything. */
  | { readonly code: 'tax.second-admin-missing' }
  | { readonly code: 'settings.proposal-not-found' };

/** The admins it takes before a second one can be required. */
export const SECOND_ADMIN_MINIMUM = 2;
export const MAX_TAX_REASON = 500;

/** The value in force without a row: the threshold starts from the Market's own configuration. */
export const taxDefaultOf =
  (facts: TaxMarketFacts): DefaultOf =>
  (code) =>
    code === TAX_SELLER_THRESHOLD_CODE && facts.sellerThresholdMinor !== null
      ? targetValue({ amount: BigInt(facts.sellerThresholdMinor), currency: facts.currency })
      : undefined;

/** A threshold is always in the Market's own currency. */
export const thresholdIssues = (values: ReadonlyMap<string, string>, currency: string) => {
  const threshold = targetOf(values.get(TAX_SELLER_THRESHOLD_CODE) ?? '');
  return threshold !== null && threshold.currency !== currency
    ? [{ path: TAX_SELLER_THRESHOLD_CODE, code: 'currency' }]
    : [];
};

export interface TaxProposalView {
  readonly id: Id<'TaxSettingProposal'>;
  readonly code: string;
  readonly value: string;
  readonly reason: string;
  readonly proposedAt: Temporal.Instant;
  /** Null when the admin cannot be named. */
  readonly proposedBy: string | null;
  /** The setting changed since: it can only be withdrawn. */
  readonly stale: boolean;
  /** What stops the admin who reads the page from approving it; null: nothing. */
  readonly blockedBy: TaxSecondAdminIssue | 'tax.second-admin-missing' | null;
  /** What the two-step code is asked for (`settings.tax-control.change`). */
  readonly subject: string;
}

export interface TaxSettingsView {
  readonly settings: readonly SettingView[];
  readonly facts: TaxMarketFacts;
  readonly proposals: readonly TaxProposalView[];
  /** How many admins count as one of two; null when it cannot be read. */
  readonly secondAdmins: number | null;
}

/** An admin reads the Tax settings page. */
export async function viewTaxSettings(
  deps: TaxSettingsDependencies,
  context: CallContext,
): Promise<Result<TaxSettingsView, SettingsFailure>> {
  const { market } = context;
  const reader = adminAccountId(context);
  if (reader === null) return err({ code: 'access.denied' });
  const inConfig = deps.factsOf(context);
  const codes = [...TAX_PAGE_CODES, ...TAX_CONTROL_CODES];
  const view = await viewSettings(deps.settings, context, codes, taxDefaultOf(inConfig));
  if (!view.ok) return view;
  // A stored value that is not allowed is shown as what it is enforced as, so an admin can change it.
  const settings = view.value.map((row) =>
    row.version === 0 ? row : { ...row, value: valueInForce(row.code, row.value) },
  );
  const read = await deps.settings.unitOfWork.run(
    market,
    async () =>
      ok({
        proposals: await deps.proposals.open(market),
        taxYear: await deps.rules.inForce(market, 'tax-year', deps.settings.clock.now()),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { proposals, taxYear } = read.value;
  const month = taxYear?.values?.startMonth;
  const facts: TaxMarketFacts =
    taxYear === null
      ? inConfig
      : { ...inConfig, yearStartMonth: typeof month === 'number' ? month : null };
  const admins = await deps.secondAdmins.settled(context);
  const names = await deps.names.namesOf(
    context,
    proposals.map(({ proposedBy }) => proposedBy),
  );
  const byCode = new Map(settings.map((row) => [row.code, row]));
  const rule: TaxSecondAdminRule = {
    required: byCode.get(TAX_SECOND_ADMIN_CODE)?.value !== 'off',
    admins: admins ?? [],
  };
  return ok({
    settings,
    facts,
    secondAdmins: admins?.length ?? null,
    proposals: proposals.map((proposal) => ({
      id: proposal.id,
      code: proposal.code,
      value: proposal.value,
      reason: proposal.reason,
      proposedAt: proposal.proposedAt,
      proposedBy: names.get(proposal.proposedBy) ?? null,
      stale: byCode.get(proposal.code)?.version !== proposal.seenVersion,
      blockedBy: approvalIssue(proposal, rule, reader),
      subject: taxProposalSubject(proposal),
    })),
  });
}

/** What stops this admin from approving this proposal now; the page and the approval both ask here. */
function approvalIssue(
  proposal: TaxSettingProposal,
  rule: TaxSecondAdminRule,
  approver: Id<'Account'>,
): TaxSecondAdminIssue | 'tax.second-admin-missing' | null {
  const turnsOn = proposal.code === TAX_SECOND_ADMIN_CODE && proposal.value === 'on';
  if (turnsOn && rule.admins.length < SECOND_ADMIN_MINIMUM) return 'tax.second-admin-missing';
  return secondAdminIssue(rule, approver, proposal.proposedBy);
}

const auditValue = (code: string, value: string, settingVersion: number) => ({
  differenceDays: code === TAX_DIFFERENCE_DAYS_CODE ? Number(value) : null,
  secondAdminRequired: code === TAX_SECOND_ADMIN_CODE ? value === 'on' : null,
  settingVersion,
});

const versionOf = (row: MarketSettingRecord | null): number => row?.version ?? 0;

export interface ProposeInput {
  readonly code?: unknown;
  readonly value?: unknown;
  readonly expectedVersion?: unknown;
  readonly reason?: unknown;
}

export interface ProposedTaxSetting {
  readonly id: Id<'TaxSettingProposal'>;
  readonly subject: string;
}

/** An admin proposes another value for a tax control; an open proposal for it is replaced. */
export async function proposeTaxSetting(
  deps: TaxSettingsDependencies,
  context: CallContext,
  input: ProposeInput,
): Promise<Result<ProposedTaxSetting, TaxSettingFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const definition =
    typeof input.code === 'string' && TAX_CONTROL_CODES.includes(input.code)
      ? findDefinition(input.code)
      : null;
  if (definition === null) return invalid('code', 'value');
  const value = acceptedValue(definition, input.value);
  if (value === null) return invalid('value', 'value');
  const seen = input.expectedVersion;
  if (!Number.isSafeInteger(seen) || (seen as number) < 0)
    return invalid('expectedVersion', 'type');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason === '') return invalid('reason', 'required');
  if (reason.length > MAX_TAX_REASON) return invalid('reason', 'too-long');
  const { code } = definition;
  return deps.settings.unitOfWork.run<ProposedTaxSetting, TaxSettingFailure>(market, async () => {
    await deps.settings.settings.lockPage(market, 'tax');
    const row = await deps.settings.settings.find(market, code);
    if (versionOf(row) !== seen) return err({ code: 'settings.conflict' });
    const current = valueInForce(code, row?.value ?? null);
    // A stored value that is not allowed may be written over with the value it counts as.
    if (current === value && (row === null || row.value === current)) {
      return invalid('value', 'unchanged');
    }
    const now = deps.settings.clock.now();
    const replaced =
      (await deps.proposals.open(market)).find((proposal) => proposal.code === code) ?? null;
    if (replaced !== null) {
      await deps.proposals.close(market, replaced.id, { state: 'replaced', at: now, by });
    }
    const proposal: TaxSettingProposal = {
      id: deps.ids.next<'TaxSettingProposal'>(),
      code,
      value,
      seenVersion: versionOf(row),
      reason,
      proposedAt: now,
      proposedBy: by,
    };
    await deps.proposals.add(market, proposal);
    await deps.settings.audit.record(
      context,
      TaxSettingProposed.entry(proposal.id, {
        before: auditValue(code, current, proposal.seenVersion),
        after: {
          ...auditValue(code, value, proposal.seenVersion),
          reasonGiven: true,
          replacedProposalId: replaced?.id ?? null,
        },
      }),
    );
    return ok({ id: proposal.id, subject: taxProposalSubject(proposal) });
  });
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed' as const, fields: [{ path, code }] });

function proposalIdOf(raw: unknown): Id<'TaxSettingProposal'> | null {
  const parsed = typeof raw === 'string' ? parseId<'TaxSettingProposal'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** One admin is enough to withdraw a proposal: the control stays as it is. */
export async function withdrawTaxProposal(
  deps: TaxSettingsDependencies,
  context: CallContext,
  input: { readonly proposalId?: unknown },
): Promise<Result<{ readonly id: Id<'TaxSettingProposal'> }, TaxSettingFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const id = proposalIdOf(input.proposalId);
  if (id === null) return err({ code: 'settings.proposal-not-found' });
  return deps.settings.unitOfWork.run<{ readonly id: typeof id }, TaxSettingFailure>(
    market,
    async () => {
      await deps.settings.settings.lockPage(market, 'tax');
      const at = deps.settings.clock.now();
      if (!(await deps.proposals.close(market, id, { state: 'withdrawn', at, by }))) {
        return err({ code: 'settings.proposal-not-found' });
      }
      await deps.settings.audit.record(context, TaxSettingWithdrawn.entry(id, {}));
      return ok({ id });
    },
  );
}

/**
 * An admin approves a proposal: its value is in force at once. In one unit, under the page's lock: the
 * proposal is still open and the setting is at the version it was made on; "second admin required", as
 * it stands before this change, lets this admin approve; turning it on finds enough admins; the value,
 * its history row with the reason and the end of the proposal are written; and the code given for this
 * proposal is spent. It opens no review of System requests: a second approval of its own is what this
 * page has, and a revert there would pass it by.
 */
export async function approveTaxProposal(
  deps: TaxSettingsDependencies,
  context: CallContext,
  input: { readonly proposalId?: unknown },
): Promise<Result<{ readonly id: Id<'TaxSettingProposal'> }, TaxSettingFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  const id = proposalIdOf(input.proposalId);
  if (id === null) return err({ code: 'settings.proposal-not-found' });
  // identity's own read-only unit, before this one (units do not nest).
  const admins = await deps.secondAdmins.settled(context);
  if (admins === null) return err({ code: 'access.unavailable' });
  const { settings, audit, clock, stepUp, unitOfWork } = deps.settings;
  return unitOfWork.run<{ readonly id: typeof id }, TaxSettingFailure>(market, async () => {
    await settings.lockPage(market, 'tax');
    const proposal = (await deps.proposals.open(market)).find((row) => row.id === id);
    if (proposal === undefined) return err({ code: 'settings.proposal-not-found' });
    const { code, value, reason, proposedBy, seenVersion } = proposal;
    const row = await settings.find(market, code);
    if (versionOf(row) !== seenVersion) return err({ code: 'settings.conflict' });
    const second =
      code === TAX_SECOND_ADMIN_CODE ? row : await settings.find(market, TAX_SECOND_ADMIN_CODE);
    const rule = { required: secondAdminRequired(second?.value ?? null), admins };
    const issue = approvalIssue(proposal, rule, by);
    if (issue !== null) return err({ code: issue });

    const now = clock.now();
    const version = seenVersion + 1;
    const applied = await settings.apply(market, {
      code,
      value,
      previousValue: row?.value ?? null,
      version,
      changedAt: now,
      changedBy: by,
      note: reason,
    });
    if (!applied) return err({ code: 'settings.conflict' });
    if (!(await deps.proposals.close(market, id, { state: 'applied', at: now, by }))) {
      return err({ code: 'settings.proposal-not-found' });
    }
    const spent = await stepUp.consume(
      context,
      SETTINGS_TAX_CONTROL_STEP_UP,
      taxProposalSubject(proposal),
    );
    if (!spent.ok) return err(stepUpFailure(spent.error));
    await audit.record(
      context,
      TaxSettingApplied.entry(id, {
        before: auditValue(code, valueInForce(code, row?.value ?? null), seenVersion),
        after: {
          ...auditValue(code, value, version),
          proposedBy,
          decision: proposedBy === by ? 'single-admin' : 'second-admin',
          reasonGiven: true,
          stepUpSessionId: spent.value.sessionId,
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok({ id });
  });
}

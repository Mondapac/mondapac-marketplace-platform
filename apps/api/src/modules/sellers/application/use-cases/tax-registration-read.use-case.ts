import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { TaxEvidenceType, TaxChangeKind } from '../../domain/tax-registration-change';
import { SELLERS_TAX_REGISTRATION_VIEW } from '../../contracts/permissions';
import type { TaxReport } from '../../domain/tax-report';
import type { RegisterOutcome } from '../../domain/register-check';
import type { TaxRecorderKind, TaxRegistrationPeriod } from '../../domain/tax-registration';
import {
  standingFor,
  standingStateOf,
  type TaxCheckResult,
  type TaxSettler,
  type TaxStandingState,
} from '../../domain/tax-registration-standing';
import {
  buyingClosedReason,
  type BuyingClosedReason,
  type BuyingGateFacts,
  type BuyingGateRules,
} from '../../domain/buying-gate';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import { buyingGateRulesOf } from '../buying-gate/read-buying-gate';
import type { BuyingGatePolicy, UnregisteredSellersTopic } from '../ports/buying-gate';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { RegisterLookupPolicy } from '../ports/register-lookup-policy';
import type { TaxEvidenceRepository } from '../ports/tax-evidence';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxReasonCipher, TaxRegistrationStore } from '../ports/tax-registration.store';
import {
  adminOnSeller,
  logOutcome,
  taxSubjectOf,
  taxUnavailable,
  type TaxChangeFailure,
} from '../tax-registration/tax-change-flow';
import { earlierStartOf } from '../tax-registration/tax-report-flow';
import { firstPeriodIdOf, taxHoldOf } from '../tax-registration/tax-standing';

export interface TaxRegistrationReadInput {
  readonly sellerId?: unknown;
}

/** The changes, corrected periods and register answers shown: far more than a seller ever has. */
export const TAX_HISTORY_LIMIT = 50;
export const TAX_CHECKS_LIMIT = 10;

export interface TaxPeriodView {
  readonly id: Id<'TaxRegistrationPeriod'>;
  readonly registered: boolean;
  /** The local date it starts on, in `zone`. */
  readonly from: Temporal.PlainDate;
  readonly zone: string;
  readonly validFrom: Temporal.Instant;
  readonly validTo: Temporal.Instant | null;
  readonly recordedBy: TaxRecorderKind;
  readonly recordedAt: Temporal.Instant;
  /** Set on a period an admin has corrected: it no longer counts. */
  readonly replacedAt: Temporal.Instant | null;
}

/** The answer in force, or the one of the application under review, and where it stands. */
export interface TaxAnswerView {
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly registered: boolean;
  /** An application's date as the seller gave it; the start of a period otherwise. */
  readonly from: Temporal.PlainDate | null;
  readonly state: TaxStandingState;
  readonly settledBy: TaxSettler | null;
  readonly settledAt: Temporal.Instant | null;
  readonly differsSince: Temporal.Instant | null;
  readonly deadline: Temporal.Instant | null;
  readonly lastCheck: { readonly result: TaxCheckResult; readonly at: Temporal.Instant } | null;
  /** An application only: a difference holds its approval (ADR-0073 decision 3.3). */
  readonly holdsApproval: boolean;
}

export interface TaxCheckView {
  readonly outcome: RegisterOutcome;
  /** Null: the register did not say, which is never a match. */
  readonly registered: boolean | null;
  readonly registeredFrom: Temporal.PlainDate | null;
  readonly at: Temporal.Instant;
}

export interface TaxChangeView {
  readonly id: Id<'TaxRegistrationChange'>;
  readonly kind: TaxChangeKind;
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly replacedPeriodId: Id<'TaxRegistrationPeriod'> | null;
  readonly registered: boolean;
  readonly ordersAffected: number;
  /** Null when the seller's key is destroyed. */
  readonly reason: string | null;
  /** The admin's name; null when it cannot be read now. */
  readonly changedBy: string | null;
  readonly at: Temporal.Instant;
  readonly evidence: readonly {
    readonly id: Id<'TaxEvidenceFile'>;
    readonly mediaType: TaxEvidenceType;
    readonly byteSize: number;
    /** Past its retention period: the row stays, the content is gone. */
    readonly removed: boolean;
  }[];
}

/** Whether the answer closes the seller for buying (ADR-0073 decision 3; tax section PR 0.6). */
export interface TaxBuyingView {
  /** False: the Market does not enforce the gate, and `reason` is what would close the seller. */
  readonly enforced: boolean;
  readonly reason: BuyingClosedReason | null;
  /** A difference closes this seller at its deadline; false: it only warns (decision 3.8). */
  readonly differenceCloses: boolean;
}

export interface TaxRegistrationView {
  readonly sellerId: Id<'Seller'>;
  /** `application`: a submission is under review; `none`: nothing sent in, or rejected. */
  readonly stage: 'approved' | 'application' | 'none';
  /** The seller's zone, in which a date is read; null before anything was sent in. */
  readonly zone: string | null;
  readonly answer: TaxAnswerView | null;
  /**
   * What the seller reported and nobody has settled, or a report the register agreed with whose day is
   * before the period it started; null when nothing waits.
   */
  readonly report: Pick<
    TaxReport,
    'id' | 'registered' | 'effectiveFromLocal' | 'createdAt' | 'version' | 'status'
  > | null;
  /** Null for a seller that is not approved. */
  readonly buying: TaxBuyingView | null;
  /** Newest first, corrected ones included. */
  readonly periods: readonly TaxPeriodView[];
  /** `none`: this Market has no register to ask. */
  readonly lookup: 'configured' | 'none';
  /** Newest first, for the number the seller has now. */
  readonly checks: readonly TaxCheckView[];
  /** Newest first. */
  readonly changes: readonly TaxChangeView[];
}

export interface TaxRegistrationReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly revisions: BusinessFileRevisionRepository;
  readonly taxProfiles: TaxProfileRepository;
  readonly taxRecords: TaxRegistrationStore;
  readonly taxEvidence: TaxEvidenceRepository;
  readonly taxReasons: TaxReasonCipher;
  readonly registerChecks: RegisterCheckRepository;
  readonly registerPolicy: RegisterLookupPolicy;
  readonly actors: ChangeActorSource;
  readonly buyingGatePolicy: BuyingGatePolicy;
  readonly unregisteredTopic: UnregisteredSellersTopic;
  readonly clock: Clock;
}

const periodView = (
  period: TaxRegistrationPeriod,
  replacedAt: Temporal.Instant | null = null,
): TaxPeriodView => ({
  id: period.id,
  registered: period.registeredForIndirectTax,
  from: period.effectiveFromLocal,
  zone: period.effectiveZone,
  validFrom: period.validFrom,
  validTo: period.validTo,
  recordedBy: period.recordedBy.kind,
  recordedAt: period.recordedAt,
  replacedAt,
});

/**
 * `sellers.tax-registration-read`: the GST card of the admin seller page (tax section PR 0.5). Rule
 * `permissions [sellers.tax-registration.view]`, an admin session, never acting as a seller. The
 * periods with the corrected ones, where the answer stands against the register, the register's last
 * answers and the admins' changes with their reasons and files. Never the business number.
 */
export class TaxRegistrationRead extends UseCase<
  TaxRegistrationReadInput,
  TaxRegistrationView,
  TaxChangeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-registration-read',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_VIEW.key] },
  };

  readonly #logger = new Logger(TaxRegistrationRead.name);

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxRegistrationReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TaxRegistrationReadInput,
  ): Promise<Result<TaxRegistrationView, TaxChangeFailure>> {
    const result = await this.read(context, input ?? {});
    logOutcome(context, 'sellers.tax-registration-read', result);
    return result;
  }

  private async read(
    context: CallContext,
    input: TaxRegistrationReadInput,
  ): Promise<Result<TaxRegistrationView, TaxChangeFailure>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    const { sellerId } = who.value;
    const { market } = context;
    try {
      const rule = await this.deps.buyingGatePolicy.read(context);
      const gate = {
        enforced: rule.enforced,
        rules: await buyingGateRulesOf(this.deps, context, rule),
      };
      const loaded = await this.deps.unitOfWork.run(
        market,
        () => this.load(context, sellerId, gate),
        { readOnly: true },
      );
      if (!loaded.ok) return loaded;
      const { sealed, ...view } = loaded.value;
      const names = await this.namesOf(
        context,
        sealed.map((change) => change.accountId),
      );
      const changes: TaxChangeView[] = [];
      for (const { reason, accountId, ...change } of sealed) {
        const opened = await this.deps.taxReasons.open(market, sellerId, reason);
        changes.push({
          ...change,
          reason: opened.ok ? opened.value : null,
          changedBy: names.get(accountId)?.displayName ?? null,
        });
      }
      return ok({ ...view, changes });
    } catch (error) {
      return taxUnavailable(context, 'read-failed', error);
    }
  }

  /** The changes still show, without names, when `identity` cannot say them. */
  private async namesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, { readonly displayName: string | null }>> {
    try {
      return await this.deps.actors.labelsOf(context, [...new Set(accountIds)]);
    } catch (error) {
      this.#logger.warn({
        msg: 'sellers.tax-registration-read names unavailable',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return new Map();
    }
  }

  private async load(
    context: CallContext,
    sellerId: Id<'Seller'>,
    gate: { readonly enforced: boolean; readonly rules: BuyingGateRules },
  ) {
    const { market } = context;
    const { taxRecords, taxEvidence, registerChecks, registerPolicy, clock } = this.deps;
    const subject = await taxSubjectOf(this.deps, market, sellerId);
    if (subject === null) return err({ code: 'file.not-found' as const });
    const { profile, approved, pending } = subject;
    const revision = approved ?? pending;
    const index = revision?.identifierIndex ?? null;

    const replaced = await taxRecords.replacedPeriods(market, sellerId, TAX_HISTORY_LIMIT);
    const periods = [
      ...profile.periods.map((period) => periodView(period)),
      ...replaced.map((period) => periodView(period, period.replacedAt)),
    ].sort((a, b) => b.validFrom.epochMilliseconds - a.validFrom.epochMilliseconds);

    const now = clock.now();
    const period = approved === null ? null : profile.asOf(now);
    const asked = pending?.taxRegistration ?? null;
    const current =
      period !== null
        ? {
            periodId: period.id,
            registered: period.registeredForIndirectTax,
            from: period.effectiveFromLocal,
          }
        : pending !== null && asked !== null
          ? {
              periodId: firstPeriodIdOf(pending),
              registered: asked.registered,
              from: asked.effectiveFrom,
            }
          : null;
    let answer: TaxAnswerView | null = null;
    let facts: BuyingGateFacts | null = null;
    if (current !== null) {
      const stored = await taxRecords.standing(market, sellerId, current.periodId);
      const standing = index === null ? null : standingFor(stored, current.periodId, index);
      facts = { registered: current.registered, standing };
      const holds =
        pending !== null &&
        taxHoldOf(
          pending,
          stored,
          index === null ? null : await registerChecks.find(market, sellerId, index),
        );
      answer = {
        ...current,
        state: holds ? 'differs' : standing === null ? 'not-checked' : standingStateOf(standing),
        settledBy: standing?.settled?.by ?? null,
        settledAt: standing?.settled?.at ?? null,
        differsSince: standing?.difference?.since ?? null,
        deadline: standing?.difference?.deadline ?? null,
        lastCheck: standing?.lastCheck ?? null,
        holdsApproval: holds,
      };
    }

    const checks =
      index === null
        ? []
        : await registerChecks.latestLog(market, sellerId, index, TAX_CHECKS_LIMIT);
    const changes = await taxRecords.changes(market, sellerId, TAX_HISTORY_LIMIT);
    const files = await taxEvidence.ofChanges(
      market,
      sellerId,
      changes.map((change) => change.id),
    );
    const latest = await taxRecords.latestReport(market, sellerId);
    return ok({
      sellerId,
      stage: approved !== null ? 'approved' : pending !== null ? 'application' : 'none',
      zone: revision?.operatingTimezone ?? null,
      answer,
      report:
        latest?.status === 'open'
          ? latest
          : earlierStartOf(await taxRecords.latestMatchedReport(market, sellerId), period),
      buying:
        approved === null
          ? null
          : {
              enforced: gate.enforced,
              reason: buyingClosedReason(facts, now, gate.rules),
              differenceCloses: gate.enforced && gate.rules.differenceCloses,
            },
      periods,
      lookup: registerPolicy.settingsOf(market).kind,
      checks: checks.map((entry) => ({
        outcome: entry.outcome,
        registered: entry.tax.registered,
        registeredFrom: entry.tax.registeredFrom,
        at: entry.checkedAt,
      })),
      sealed: changes.map(({ createdAt, id, ...change }) => ({
        id,
        kind: change.kind,
        periodId: change.periodId,
        replacedPeriodId: change.replacedPeriodId,
        registered: change.registered,
        ordersAffected: change.ordersAffected,
        reason: change.reason,
        accountId: change.accountId,
        at: createdAt,
        evidence: files
          .filter((file) => file.changeId === id)
          .map((file) => ({
            id: file.id,
            mediaType: file.mediaType,
            byteSize: file.byteSize,
            removed: file.purgedAt !== null,
          })),
      })),
    } as const);
  }
}

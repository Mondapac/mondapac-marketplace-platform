import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpProofConsumer,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_TAX_REGISTRATION_MANAGE } from '../../contracts/permissions';
import { SELLERS_TAX_REGISTRATION_STEP_UP } from '../../contracts/step-up';
import { TaxRegistrationChanged } from '../../domain/audit';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import type { TaxRegistrationPeriod } from '../../domain/tax-registration';
import { standingAfterConfirmation, standingFor } from '../../domain/tax-registration-standing';
import { taxProfileAggregateId } from '../tax-registration/tax-profile-events';
import type { AdminFlagRepository } from '../ports/admin-flag.repository';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type { TaxEvidenceRepository } from '../ports/tax-evidence';
import type { TaxControls } from '../ports/tax-controls';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxRegistrationDraft, TaxRegistrationStore } from '../ports/tax-registration.store';
import { lockedFile } from '../register/register-relookup';
import { stepUpFailure } from '../service-areas/area-editor';
import {
  adminOnSeller,
  confirmableAnswer,
  logOutcome,
  secondAdminMissing,
  registerSideOf,
  sameBasis,
  TAX_DRAFT_MINUTES,
  taxDraftSubject,
  taxSubjectOf,
  taxUnavailable,
  type RegisterSide,
  type TaxChangeFailure,
  type TaxSubject,
} from '../tax-registration/tax-change-flow';
import { endReport, openReportOf } from '../tax-registration/tax-report-flow';
import { sameIndex } from '../tax-registration/tax-standing';

export interface TaxRegistrationApplyInput {
  readonly sellerId?: unknown;
  readonly draftId?: unknown;
}

export interface AppliedTaxChange {
  readonly changeId: Id<'TaxRegistrationChange'>;
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly ordersAffected: number;
}

export type TaxRegistrationApplyFailure =
  | TaxChangeFailure
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    };

export interface TaxRegistrationApplyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly taxProfiles: TaxProfileRepository;
  readonly taxRecords: TaxRegistrationStore;
  readonly taxControls: TaxControls;
  readonly taxEvidence: TaxEvidenceRepository;
  readonly registerChecks: RegisterCheckRepository;
  readonly flags: AdminFlagRepository;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** What the change did to the periods. */
interface Outcome {
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  /** The period corrected, closed or confirmed. */
  readonly before: TaxRegistrationPeriod | null;
  readonly validFrom: Temporal.Instant | null;
  readonly profileVersion: number;
}

/**
 * `sellers.tax-registration-apply`: the prepared change takes effect (ADR-0073 decisions 2.6, 2.7,
 * 3.1, 3.3 and 10.1). Rule `permissions [sellers.tax-registration.manage]`, an admin session, never
 * acting as a seller. The request names the draft and nothing else. In one unit: the admin's own
 * draft, not older than 30 minutes, for the profile version, business number and register check it was
 * prepared on (`conflict.stale` otherwise), under the seller file's lock, which every other check and
 * change waits for; the two-step code given for exactly this draft is spent; the periods
 * are written (a corrected one stays, marked as replaced); the answer in force is settled as
 * confirmed by an admin, which also ends the seller's open report about it; the change keeps the encrypted reason and its files; the draft goes; and the
 * audit row is written. Any refusal commits nothing. Placed orders are never touched.
 */
export class TaxRegistrationApply extends UseCase<
  TaxRegistrationApplyInput,
  AppliedTaxChange,
  TaxRegistrationApplyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-registration-apply',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxRegistrationApplyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TaxRegistrationApplyInput,
  ): Promise<Result<AppliedTaxChange, TaxRegistrationApplyFailure>> {
    const result = await this.apply(context, input ?? {});
    logOutcome(context, 'sellers.tax-registration-apply', result);
    return result;
  }

  private async apply(
    context: CallContext,
    input: TaxRegistrationApplyInput,
  ): Promise<Result<AppliedTaxChange, TaxRegistrationApplyFailure>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    const id =
      typeof input.draftId === 'string' ? parseId<'TaxRegistrationChange'>(input.draftId) : null;
    if (id === null || !id.ok) return err({ code: 'tax.draft-not-found' });
    const { accountId, sellerId } = who.value;
    if (await secondAdminMissing(this.deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    try {
      return await this.deps.unitOfWork.run<AppliedTaxChange, TaxRegistrationApplyFailure>(
        context.market,
        () => this.inUnit(context, sellerId, accountId, id.value),
      );
    } catch (error) {
      return taxUnavailable(context, 'apply-failed', error);
    }
  }

  private async inUnit(
    context: CallContext,
    sellerId: Id<'Seller'>,
    accountId: Id<'Account'>,
    draftId: Id<'TaxRegistrationChange'>,
  ): Promise<Result<AppliedTaxChange, TaxRegistrationApplyFailure>> {
    const { market } = context;
    const { taxRecords, taxEvidence, stepUp, audit, clock } = this.deps;
    const now = clock.now();
    const draft = await taxRecords.draft(market, sellerId, draftId, accountId);
    const oldest = now.subtract({ minutes: TAX_DRAFT_MINUTES });
    if (draft === null || draft.createdAt.epochMilliseconds < oldest.epochMilliseconds) {
      return err({ code: 'tax.draft-not-found' });
    }
    // The delete takes the draft's row: a second request for it stops here.
    if (!(await taxRecords.deleteDraft(market, draft.id))) {
      return err({ code: 'tax.draft-not-found' });
    }
    const spent = await stepUp.consume(
      context,
      SELLERS_TAX_REGISTRATION_STEP_UP,
      taxDraftSubject(draft),
    );
    if (!spent.ok) return err(stepUpFailure(spent.error) as TaxRegistrationApplyFailure);

    // From here no admin's check, decision or other change of this seller runs beside this one.
    if ((await lockedFile(this.deps, market, sellerId)) === null) {
      return err({ code: 'conflict.stale' });
    }
    const subject = await taxSubjectOf(this.deps, market, sellerId);
    if (subject === null) return err({ code: 'file.not-found' });
    const index = (subject.approved ?? subject.pending)?.identifierIndex ?? null;
    if (
      subject.profile.version !== draft.profileVersion ||
      !(draft.identifierIndex === null ? index === null : sameIndex(index, draft.identifierIndex))
    ) {
      return err({ code: 'conflict.stale' });
    }
    const side = await registerSideOf(this.deps, market, sellerId, subject, now);
    const seen = { standingVersion: draft.standingVersion, checkedAt: draft.registerCheckedAt };
    if (!sameBasis(side, seen)) return err({ code: 'conflict.stale' });
    const answeredBefore = side.answered;
    const versionBefore = subject.profile.version;
    const written =
      draft.kind === 'confirm'
        ? await this.confirm(context, subject, side, draft, now)
        : await this.amend(context, subject, draft, now);
    if (!written.ok) return written;
    const { periodId, before, validFrom, profileVersion } = written.value;

    // Only the answer in force is what the register is asked about.
    const inForce = draft.kind === 'confirm' ? periodId : subject.profile.asOf(now)?.id;
    if (index !== null && inForce === periodId) {
      if (!(await this.settle(context, sellerId, periodId, index, side.register, now))) {
        return err({ code: 'conflict.stale' });
      }
    }

    // The answer in force is what an open report is about, so the change is the admin's answer to it. One
    // sent after the draft was made stays open: the admin has not seen it.
    const report = inForce === periodId ? await openReportOf(taxRecords, market, sellerId) : null;
    const seenReport =
      report !== null && report.createdAt.epochMilliseconds <= draft.createdAt.epochMilliseconds;
    if (seenReport) {
      const closing =
        report.registered === draft.registered
          ? ({ status: 'recorded', refusal: null } as const)
          : ({ status: 'turned-down', refusal: 'other-status' } as const);
      if (!(await endReport(this.deps, context, report, closing, now, periodId))) {
        return err({ code: 'conflict.stale' });
      }
    }

    await taxRecords.addChange(market, {
      id: draft.id,
      sellerId,
      kind: draft.kind,
      periodId,
      replacedPeriodId: draft.kind === 'correct' ? draft.targetPeriodId : null,
      registered: draft.registered,
      ordersAffected: draft.ordersAffected,
      reason: draft.reason,
      accountId,
      createdAt: now,
    });
    const { evidenceIds } = draft;
    const attached = await taxEvidence.attach(market, sellerId, evidenceIds, accountId, draft.id);
    if (attached !== evidenceIds.length) return err({ code: 'tax.evidence-not-found' });

    await audit.record(
      context,
      TaxRegistrationChanged.entry(sellerId, {
        before: {
          periodId: before?.id ?? (draft.kind === 'confirm' ? periodId : null),
          registered: before?.registeredForIndirectTax ?? answeredBefore,
          validFrom: before?.validFrom ?? null,
          profileVersion: versionBefore,
        },
        after: {
          kind: draft.kind,
          changeId: draft.id,
          periodId,
          registered: draft.registered,
          validFrom,
          profileVersion,
          ordersAffected: draft.ordersAffected,
          evidenceFiles: evidenceIds.length,
          reasonGiven: true,
          decisionMode: 'single',
          stepUpSessionId: spent.value.sessionId,
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok({ changeId: draft.id, periodId, ordersAffected: draft.ordersAffected });
  }

  private async confirm(
    context: CallContext,
    subject: TaxSubject,
    side: RegisterSide,
    draft: TaxRegistrationDraft,
    now: Temporal.Instant,
  ): Promise<Result<Outcome, TaxRegistrationApplyFailure>> {
    const answer = await confirmableAnswer(
      this.deps.taxRecords,
      context.market,
      draft.sellerId,
      subject,
      draft.targetPeriodId!,
      side.check,
      now,
    );
    if (!answer.ok) return answer;
    const { periodId, registered } = answer.value;
    if (registered !== draft.registered) return err({ code: 'conflict.stale' });
    const before = subject.profile.periods.find((period) => period.id === periodId) ?? null;
    return ok({
      periodId,
      before,
      validFrom: before?.validFrom ?? null,
      profileVersion: subject.profile.version,
    });
  }

  private async amend(
    context: CallContext,
    subject: TaxSubject,
    draft: TaxRegistrationDraft,
    now: Temporal.Instant,
  ): Promise<Result<Outcome, TaxRegistrationApplyFailure>> {
    const { market } = context;
    const { profile, approved } = subject;
    const { kind, sellerId, accountId } = draft;
    if (approved === null || kind === 'confirm') return err({ code: 'seller-access.wrong-state' });
    const before =
      kind === 'correct'
        ? (profile.periods.find((period) => period.id === draft.targetPeriodId) ?? null)
        : (profile.periods.at(-1) ?? null);
    const amended = profile.amend({
      kind,
      periodId: this.deps.ids.next<'TaxRegistrationPeriod'>(),
      targetPeriodId: draft.targetPeriodId,
      registeredForIndirectTax: draft.registered,
      effectiveFromLocal: draft.effectiveFromLocal,
      // The zone the orders were counted in, not one the seller may have moved to since.
      zone: draft.zone,
      accountId,
      now,
    });
    if (!amended.ok) return amended;
    if (!(await this.deps.taxProfiles.save(market, profile)))
      return err({ code: 'conflict.stale' });
    await this.deps.outbox.append(
      context,
      profile.pendingEventsOf(taxProfileAggregateId(sellerId)),
    );
    if (kind === 'first') {
      await this.deps.flags.clear(market, {
        sellerId,
        code: 'tax-registration-missing',
        accountId,
        now,
      });
    }
    return ok({
      periodId: amended.value.id,
      before,
      validFrom: amended.value.validFrom,
      profileVersion: profile.version,
    });
  }

  /** The admin's evidence settles the answer for the number the seller has now (decision 3.1). */
  private async settle(
    context: CallContext,
    sellerId: Id<'Seller'>,
    periodId: Id<'TaxRegistrationPeriod'>,
    index: IdentifierIndexKey,
    register: boolean | null,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { market } = context;
    const { taxRecords } = this.deps;
    const stored = await taxRecords.standing(market, sellerId, periodId);
    const standing = standingFor(stored, periodId, index);
    return taxRecords.saveStanding(
      market,
      sellerId,
      standingAfterConfirmation(standing, register, now),
    );
  }
}

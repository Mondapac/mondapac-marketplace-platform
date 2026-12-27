import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { err } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import {
  standingFor,
  standingStateOf,
  type TaxStandingState,
} from '../../domain/tax-registration-standing';
import type { TaxReport } from '../../domain/tax-report';
import { sellerActorOf } from '../draft/draft-support';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import { logOutcome, taxSubjectOf, taxUnavailable } from '../tax-registration/tax-change-flow';
import type { TaxReportFailure } from '../tax-registration/tax-report-flow';

export type OwnTaxReportView = Pick<
  TaxReport,
  | 'id'
  | 'registered'
  | 'effectiveFromLocal'
  | 'createdAt'
  | 'status'
  | 'refusal'
  | 'closedAt'
  | 'version'
>;

export interface OwnTaxRegistrationView {
  /** The zone a date is read in. */
  readonly zone: string;
  /** The answer in force; null when the seller has none. */
  readonly answer: {
    readonly registered: boolean;
    readonly from: Temporal.PlainDate;
    readonly state: TaxStandingState;
    /** The day the difference with the register is to be settled by; set when it differs. */
    readonly settleBy: Temporal.Instant | null;
  } | null;
  /** The newest report, open or ended; null when the seller never made one. */
  readonly report: OwnTaxReportView | null;
}

export interface OwnTaxRegistrationReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly revisions: BusinessFileRevisionRepository;
  readonly taxProfiles: TaxProfileRepository;
  readonly taxRecords: TaxRegistrationStore;
  readonly clock: Clock;
}

export const ownReportView = (report: TaxReport): OwnTaxReportView => {
  const { id, registered, effectiveFromLocal, createdAt, status, refusal, closedAt, version } =
    report;
  return { id, registered, effectiveFromLocal, createdAt, status, refusal, closedAt, version };
};

/**
 * `sellers.own-tax-registration-read` (tax section PR 4.1): the acting seller's own registration and
 * its newest report, for the page in its panel. Rule `permissions [sellers.business-identity.edit]`,
 * approved sellers only. Never who recorded an answer, an admin's reason or the business number.
 */
export class OwnTaxRegistrationRead extends UseCase<
  Record<string, never>,
  OwnTaxRegistrationView,
  TaxReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-tax-registration-read',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnTaxRegistrationReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OwnTaxRegistrationView, TaxReportFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    try {
      const result = await this.deps.unitOfWork.run<OwnTaxRegistrationView, TaxReportFailure>(
        context.market,
        () => this.load(context, owner.sellerId),
        { readOnly: true },
      );
      logOutcome(context, 'sellers.own-tax-registration-read', result);
      return result;
    } catch (error) {
      return taxUnavailable(context, 'own-read-failed', error);
    }
  }

  private async load(
    { market }: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<OwnTaxRegistrationView, TaxReportFailure>> {
    const subject = await taxSubjectOf(this.deps, market, sellerId);
    if (subject === null || subject.approved === null) return err({ code: 'file.not-found' });
    const { approved, profile } = subject;
    const period = profile.asOf(this.deps.clock.now());
    const index = approved.identifierIndex;
    const standing =
      period === null || index === null
        ? null
        : standingFor(
            await this.deps.taxRecords.standing(market, sellerId, period.id),
            period.id,
            index,
          );
    const report = await this.deps.taxRecords.latestReport(market, sellerId);
    return ok({
      zone: approved.operatingTimezone,
      answer:
        period === null
          ? null
          : {
              registered: period.registeredForIndirectTax,
              from: period.effectiveFromLocal,
              state: standing === null ? 'not-checked' : standingStateOf(standing),
              settleBy: standing?.difference?.deadline ?? null,
            },
      report: report === null ? null : ownReportView(report),
    });
  }
}

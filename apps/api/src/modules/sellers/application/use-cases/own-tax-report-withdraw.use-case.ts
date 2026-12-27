import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { reserveRateLimits, sellerActorOf } from '../draft/draft-support';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import { isActingAs } from '../service-areas/area-editor';
import { logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';
import {
  closedBody,
  endReport,
  namedReport,
  openReportOf,
  type TaxReportFailure,
} from '../tax-registration/tax-report-flow';

export interface OwnTaxReportWithdrawDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxRecords: TaxRegistrationStore;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `sellers.own-tax-report-withdraw` (tax section PR 4.1): the Seller Owner takes back its open report, at
 * the version its page read. Rule `permissions [sellers.business-identity.edit]`, approved sellers only.
 * A report of another seller is `tax-report.not-open`, as one that never was.
 */
export class OwnTaxReportWithdraw extends UseCase<
  { readonly body?: unknown },
  void,
  TaxReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-tax-report-withdraw',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnTaxReportWithdrawDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<void, TaxReportFailure>> {
    const result = await this.withdraw(context, input?.body);
    logOutcome(context, 'sellers.own-tax-report-withdraw', result);
    return result;
  }

  private async withdraw(
    context: CallContext,
    body: unknown,
  ): Promise<Result<void, TaxReportFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null || isActingAs(context.actor)) return err({ code: 'access.denied' });
    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;
    const raw = closedBody(body, ['reportId', 'version']);
    const named = raw.ok ? namedReport(raw.value) : raw;
    if (!named.ok) return err({ code: 'validation.failed', fields: named.error });
    const { reportId, version } = named.value;
    const { market } = context;
    try {
      return await this.deps.unitOfWork.run<void, TaxReportFailure>(market, async () => {
        const open = await openReportOf(this.deps.taxRecords, market, owner.sellerId);
        if (open === null || open.id !== reportId) return err({ code: 'tax-report.not-open' });
        const closing = { status: 'withdrawn', refusal: null } as const;
        return open.version === version &&
          (await endReport(this.deps, context, open, closing, this.deps.clock.now()))
          ? ok(undefined)
          : err({ code: 'conflict.stale' });
      });
    } catch (error) {
      return taxUnavailable(context, 'withdraw-failed', error);
    }
  }
}

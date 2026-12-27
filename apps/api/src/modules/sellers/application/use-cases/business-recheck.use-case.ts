import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { businessRecheckOf, type BusinessRecheck } from '../../domain/business-recheck';
import type { ApprovedNumberCheckReader } from '../ports/approved-number-check.reader';
import type { BusinessRegisterLookups } from '../ports/business-register-lookup';
import type { RegisterLookupPolicy } from '../ports/register-lookup-policy';
import { lookupPlanOf } from '../register/register-lookup';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface BusinessRecheckInput {
  readonly sellerIds: readonly string[];
}

export interface BusinessRecheckDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly approvedNumbers: ApprovedNumberCheckReader;
  readonly registerLookups: BusinessRegisterLookups;
  readonly registerPolicy: RegisterLookupPolicy;
  readonly clock: Clock;
}

/**
 * `sellers.business-recheck` (commission-payouts design 4.6 condition 6, request S-e): whether the
 * register confirms the approved number of each seller, for the payout run only. It reads the answers
 * that sign-up, an admin's check and the monthly check have stored, and asks the register nothing. Rule
 * `system`. A read that fails, or a stored row that breaks the rules, throws: the run then pays nothing
 * to the seller and raises its alert.
 */
export class BusinessRecheckQuery extends UseCase<
  BusinessRecheckInput,
  ReadonlyMap<Id<'Seller'>, BusinessRecheck>,
  SellerIdsRefused
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.business-recheck',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BusinessRecheckDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BusinessRecheckInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, BusinessRecheck>, SellerIdsRefused>> {
    const { deps } = this;
    const parsed = parseSellerIds(input.sellerIds);
    if (!parsed.ok) return parsed;
    const ids = [...parsed.value];
    if (ids.length === 0) return ok(new Map());
    const { market } = context;
    const maxAge = lookupPlanOf(deps, market)?.settings.maxResultAgeDays ?? null;
    const now = deps.clock.now();
    return deps.unitOfWork.run<ReadonlyMap<Id<'Seller'>, BusinessRecheck>, never>(
      market,
      async () => {
        const checks = await deps.approvedNumbers.latestChecks(market, ids);
        return ok(
          new Map(
            ids.map((id): [Id<'Seller'>, BusinessRecheck] => {
              const check = checks.get(id);
              return [id, check === undefined ? 'not-done' : businessRecheckOf(check, now, maxAge)];
            }),
          ),
        );
      },
      { readOnly: true },
    );
  }
}

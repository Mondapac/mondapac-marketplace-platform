import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  BusinessMatch,
  BusinessMatchFailure,
} from '../../contracts/sellers-business-match.facade';
import type { BusinessMatchReader } from '../ports/business-match.reader';

export interface SameBusinessInput {
  readonly first: Id<'Seller'>;
  readonly second: Id<'Seller'>;
}

export interface SameBusinessDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly businessMatch: BusinessMatchReader;
}

/**
 * `sellers.same-business`: whether two shops carry the same business identifier, for the shop
 * referral of marketing (R16). Rule `system`; the identifiers never leave the module.
 */
export class SameBusiness extends UseCase<SameBusinessInput, BusinessMatch, BusinessMatchFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.same-business',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SameBusinessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { first, second }: SameBusinessInput,
  ): Promise<Result<BusinessMatch, BusinessMatchFailure>> {
    if (![first, second].every((id) => typeof id === 'string' && parseId(id).ok)) {
      return err({ code: 'validation.failed' });
    }
    if (first === second) return ok('same');
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.businessMatch.compare(market, first, second)),
      { readOnly: true },
    );
    return read.ok ? read : err({ code: 'sellers.unavailable' });
  }
}

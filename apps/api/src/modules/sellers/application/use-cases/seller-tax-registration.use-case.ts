import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  SellerTaxRegistration as Registration,
  SellerTaxRegistrationMap,
} from '../../contracts/seller-tax-registration.contract';
import type { TaxRegistrationReader } from '../ports/tax-registration.reader';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface SellerTaxRegistrationInput {
  readonly sellerIds: readonly string[];
  readonly at: Temporal.Instant;
}

export type SellerTaxRegistrationFailure =
  SellerIdsRefused | { readonly code: 'sellers.unavailable' };

export interface SellerTaxRegistrationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxRegistrations: TaxRegistrationReader;
}

const NO_PERIOD: Registration = Object.freeze({ registered: null, periodId: null });

/**
 * `sellers.seller-tax-registration`: whether each seller is registered for the Market's indirect
 * tax at an instant, for `tax` only (ADR-0073 decision 2.1). Rule `anonymous`, because a guest's
 * cart shows its included tax: the answer is a yes, a no or "no period" with an opaque id, the same
 * for every caller. No `system` twin: no job works out a new tax. A read that fails is
 * `sellers.unavailable`, never "no period".
 */
export class SellerTaxRegistration extends UseCase<
  SellerTaxRegistrationInput,
  SellerTaxRegistrationMap,
  SellerTaxRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-tax-registration',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerTaxRegistrationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerTaxRegistrationInput,
  ): Promise<Result<SellerTaxRegistrationMap, SellerTaxRegistrationFailure>> {
    const parsed = parseSellerIds(input.sellerIds);
    if (!parsed.ok) return parsed;
    const ids = [...parsed.value];
    if (ids.length === 0) return ok(new Map());
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.taxRegistrations.inForceAt(market, ids, input.at)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'sellers.unavailable' });
      return ok(
        new Map(
          ids.map((id): [Id<'Seller'>, Registration] => [id, read.value.get(id) ?? NO_PERIOD]),
        ),
      );
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }
}

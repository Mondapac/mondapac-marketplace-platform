import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_SETUP_PROGRESS_IDS,
  type SellerSetupProgress,
} from '../../contracts/seller-setup-progress.contract';
import type { SetupProgressReader } from '../ports/setup-progress.reader';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface SellerSetupProgressInput {
  readonly sellerIds: readonly string[];
}

export type SellerSetupProgressFailure =
  SellerIdsRefused | { readonly code: 'sellers.unavailable' };

export interface SellerSetupProgressDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly setupProgress: SetupProgressReader;
}

/**
 * `sellers.seller-setup-progress` (seller sign-up 4.2): when each seller finished the steps of the
 * setup, first sent the details and was approved, for reporting's funnel. Rule `system`. Times only.
 */
export class SellerSetupProgressQuery extends UseCase<
  SellerSetupProgressInput,
  ReadonlyMap<Id<'Seller'>, SellerSetupProgress>,
  SellerSetupProgressFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-setup-progress',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerSetupProgressDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    input: SellerSetupProgressInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerSetupProgress>, SellerSetupProgressFailure>> {
    const parsed = parseSellerIds(input.sellerIds, MAX_SETUP_PROGRESS_IDS);
    if (!parsed.ok) return parsed;
    const ids = [...parsed.value];
    if (ids.length === 0) return ok(new Map());
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.setupProgress.of(market, ids)),
        { readOnly: true },
      );
      return read.ok ? read : err({ code: 'sellers.unavailable' });
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }
}

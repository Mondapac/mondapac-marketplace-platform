import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerListEraser } from '../../../lists';
import type {
  AbandonedApplicationStore,
  SellerAccessEraser,
} from '../ports/abandoned-applications';

export interface ErasePurgedSellerInput {
  readonly sellerId: Id<'Seller'>;
}

/** `not-purged`: no mark, so nothing is erased. `not-erasable`: `identity` refuses for good. */
export type ErasePurgedSellerOutput = {
  readonly code: 'erased' | 'not-purged' | 'not-erasable';
};

export interface ErasePurgedSellerAccessDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly abandoned: AbandonedApplicationStore;
  readonly accessEraser: SellerAccessEraser;
  readonly listEraser: SellerListEraser;
  readonly clock: Clock;
}

/**
 * The handler `sellers.erase-purged-access` (sellers design 8.4, R-9; seller sign-up PR 0.6b). Rule
 * `system`, from the subscription on `sellers.seller-file-purged.v1`: `identity` deletes the accounts,
 * the memberships and the keys of a purged seller, in its own unit. The saved filters and column choices
 * of its people go first: some name only the account, which nothing finds afterwards. Only for a seller
 * that carries the lasting mark. Safe to repeat. A refusal of `identity` because an approval exists is never tried
 * again: it is logged as an error for a person, and the mark stays open.
 */
export class ErasePurgedSellerAccess extends UseCase<
  ErasePurgedSellerInput,
  ErasePurgedSellerOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.erase-purged-seller-access',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('ErasePurgedSellerAccess');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ErasePurgedSellerAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId }: ErasePurgedSellerInput,
  ): Promise<Result<ErasePurgedSellerOutput, never>> {
    const { market, correlationId } = context;
    const { deps } = this;
    const code = await this.#erase(context, sellerId);
    if (code === 'erased') {
      await deps.unitOfWork.run<void, never>(market, async () =>
        ok(await deps.abandoned.markAccessErased(market, sellerId, deps.clock.now())),
      );
    }
    this.#logger[code === 'erased' ? 'log' : 'error']({
      msg: `sellers.purged-access.${code}`,
      sellerId,
      marketId: market.marketId,
      correlationId,
    });
    return ok({ code });
  }

  async #erase(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<ErasePurgedSellerOutput['code']> {
    const { deps } = this;
    if (!(await isPurged(deps, context, sellerId))) return 'not-purged';
    const accountIds = await deps.accessEraser.accountsOf(context, sellerId);
    const eraseLists = () =>
      deps.unitOfWork.run<number, never>(context.market, async () =>
        ok(await deps.listEraser.eraseSeller(context.market, sellerId, accountIds)),
      );
    await eraseLists();
    if ((await deps.accessEraser.erase(context, sellerId)) !== 'done') return 'not-erasable';
    // Again, for a filter that was saved before the sessions ended.
    await eraseLists();
    return 'erased';
  }
}

/** Whether the seller carries the mark, in a read-only unit of its own. */
export async function isPurged(
  deps: { readonly unitOfWork: UnitOfWork; readonly abandoned: AbandonedApplicationStore },
  { market }: CallContext,
  sellerId: Id<'Seller'>,
): Promise<boolean> {
  const read = await deps.unitOfWork.run<boolean, never>(
    market,
    async () => ok(await deps.abandoned.isPurged(market, sellerId)),
    { readOnly: true },
  );
  return read.ok && read.value;
}

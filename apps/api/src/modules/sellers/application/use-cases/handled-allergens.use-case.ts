import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { err, ok } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoreProfileRepository } from '../ports/store-profile.repository';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface HandledAllergensInput {
  readonly sellerIds: readonly string[];
}

export type HandledAllergensFailure = SellerIdsRefused | { readonly code: 'sellers.unavailable' };

export interface HandledAllergensDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly storeProfiles: StoreProfileRepository;
}

/**
 * `handledAllergensOf` (diet and allergen plan, decision P2), the one query function behind both
 * use cases of the pair: the allergens each approved seller handles on site, in one read-only
 * unit. A seller without an approved revision, an unknown id and an id of another Market are not
 * in the answer (byte-identical). Public safety data, codes only. More than 100 ids or a
 * malformed one refuses the call; a read error is `sellers.unavailable`, and the caller must not
 * read it as "nothing handled" (it fails closed: the product shows "allergen data unavailable").
 */
export async function handledAllergensFor(
  deps: HandledAllergensDependencies,
  context: CallContext,
  sellerIds: readonly string[],
): Promise<Result<ReadonlyMap<Id<'Seller'>, readonly string[]>, HandledAllergensFailure>> {
  const ids = parseSellerIds(sellerIds);
  if (!ids.ok) return ids;
  if (ids.value.size === 0) return ok(new Map());
  const { market } = context;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.storeProfiles.approvedHandledAllergens(market, [...ids.value])),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'sellers.unavailable' });
    return ok(read.value);
  } catch {
    return err({ code: 'sellers.unavailable' });
  }
}

/** `handledAllergensOf` for request actors: rule `anonymous`; its pair is the `system` case. */
export class HandledAllergens extends UseCase<
  HandledAllergensInput,
  ReadonlyMap<Id<'Seller'>, readonly string[]>,
  HandledAllergensFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.handled-allergens',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: HandledAllergensDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: HandledAllergensInput,
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, readonly string[]>, HandledAllergensFailure>> {
    return handledAllergensFor(this.deps, context, input.sellerIds);
  }
}

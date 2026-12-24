import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  moveBrandReferences,
  type BrandMergeNews,
  type BrandReferenceFailure,
  type BrandReferenceMoveReport,
} from '../brand-references/brand-references-flow';
import type { BrandReferenceDependencies } from '../storefront-dependencies';

/**
 * `storefront.move-brand-references` (rule `system`): the sliders, showcases and brand page menus
 * that name a merged brand name its target from then on, and the source again after an Undo
 * (brands upgrade PR 2.2). One unit; a repeated or late event changes nothing twice.
 */
export class MoveStorefrontBrandReferences extends UseCase<
  BrandMergeNews,
  BrandReferenceMoveReport,
  BrandReferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.move-brand-references',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('MoveStorefrontBrandReferences');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandReferenceDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: BrandMergeNews) {
    const result = await moveBrandReferences(this.deps, context, input);
    const line = {
      msg: 'storefront.move-brand-references',
      code: result.ok ? 'done' : result.error.code,
      runId: input.runId,
      undone: input.undone,
      ...(result.ok ? result.value : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    };
    // A slider or showcase with no version left keeps the merged brand until an admin copies it.
    if (result.ok && result.value.skipped > 0) this.#logger.warn(line);
    else this.#logger.log(line);
    return result;
  }
}

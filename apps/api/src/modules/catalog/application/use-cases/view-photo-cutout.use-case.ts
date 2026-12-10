import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewPhotoCutout,
  type PhotoCutoutDependencies,
  type PhotoCutoutFailure,
  type PhotoCutoutView,
} from '../photo-cutout/photo-cutout-switch';

export type { PhotoCutoutView };

/**
 * `catalog.view-photo-cutout` (photo studio phase 2c-1): any admin of the Market reads whether the
 * photo cutout engine is on, its daily cap and the cutouts of the last 24 hours, for the Cutout
 * engine section and the red banner on every admin page while it is on. Rule `own-resources`
 * limited to the admin population (checked in the flow); a seller or a customer is refused.
 */
export class ViewPhotoCutout extends UseCase<
  Record<string, never>,
  PhotoCutoutView,
  PhotoCutoutFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.view-photo-cutout',
    rule: { kind: 'own-resources' },
    // Admins only (checked in the flow); a seller is refused whatever its state.
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ViewPhotoCutout');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PhotoCutoutDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PhotoCutoutView, PhotoCutoutFailure>> {
    const result = await viewPhotoCutout(this.deps, context);
    this.#logger.log({
      msg: 'catalog.view-photo-cutout',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
